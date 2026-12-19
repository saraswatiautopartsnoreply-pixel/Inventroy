import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const worker = fileURLToPath(new URL('../services/spareto_single.py', import.meta.url));
const previewLifetime = 10 * 60_000;
const previews = new Map();
let running = false;
let nextLookupAt = 0;

export const oeKey = (value) => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export function cleanOeNumbers(values) {
  const seen = new Set();
  return (Array.isArray(values) ? values : []).slice(0, 500).flatMap((value) => {
    const number = String(value || '').trim().replace(/\s+/g, ' ').toUpperCase();
    const key = oeKey(number);
    if (!key || !/\d/.test(key) || number.length > 80 || seen.has(key)) return [];
    seen.add(key);
    return [number];
  });
}

function runLookup(sku, brand, visible = false, signal) {
  return new Promise((resolve, reject) => {
    const executable = process.env.SPARETO_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
    const child = spawn(executable, [worker], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let output = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(Object.assign(new Error('Spareto lookup timed out. No product data was changed.'), { status: 504 }));
    }, visible ? 360_000 : 150_000);
    const cancel = () => {
      clearTimeout(timer);
      child.kill();
      reject(Object.assign(new Error('Spareto lookup was cancelled.'), { status: 499 }));
    };
    if (signal?.aborted) cancel();
    else signal?.addEventListener('abort', cancel, { once: true });
    child.stdout.on('data', (chunk) => {
      output += chunk.toString();
      if (output.length > 500_000) child.kill();
    });
    child.stderr.resume();
    child.stdin.on('error', () => {});
    child.on('error', () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      reject(Object.assign(new Error('Spareto lookup requires Python, Playwright and Beautiful Soup on the server.'), { status: 503 }));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      if (code !== 0) return reject(Object.assign(new Error('Spareto lookup stopped. Check the server browser installation.'), { status: 503 }));
      try { resolve(JSON.parse(output)); }
      catch { reject(Object.assign(new Error('Spareto returned an invalid lookup response.'), { status: 502 })); }
    });
    child.stdin.end(JSON.stringify({ sku, brand, visible }));
  });
}

function canOpenLocalBrowser(request) {
  const address = request.socket?.remoteAddress || '';
  const loopback = address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
  const desktop = ['win32', 'darwin'].includes(process.platform) || Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
  return process.env.NODE_ENV !== 'production' && loopback && desktop;
}

function validSource(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && ['spareto.com', 'www.spareto.com'].includes(url.hostname) && url.pathname.startsWith('/products/');
  } catch { return false; }
}

function createPreview(product, actor, numbers, url, method = 'catalogue') {
  const token = randomBytes(24).toString('hex');
  for (const [key, value] of previews) if (value.expires <= Date.now()) previews.delete(key);
  if (previews.size >= 1000) previews.delete(previews.keys().next().value);
  previews.set(token, { id: String(product._id), actor, sku: product.sku, brand: product.brand, numbers, url, method, expires: Date.now() + previewLifetime });
  const existing = new Set((product.oe || []).map(oeKey));
  return { token, url, numbers: numbers.map((number) => ({ number, exists: existing.has(oeKey(number)) })) };
}

export function registerOeLookupRoutes(context, { lookup = runLookup } = {}) {
  const { app, Product, mongoose, requireAuth, requireManager, normalizeProduct, productSearchTerms, invalidateSearchCache } = context;
  const loadProduct = async (id) => mongoose.isValidObjectId(id) ? Product.findById(id).lean() : null;

  app.post('/api/products/:id/oe-lookup', requireAuth, requireManager, async (request, response, next) => {
    try {
      if (context.dataSource !== 'mongodb') return response.status(503).json({ error: 'MongoDB is required for OE updates.' });
      const product = await loadProduct(request.params.id);
      if (!product || product.active === false) return response.status(404).json({ error: 'Product not found.' });
      const visible = request.body?.visible === true;
      if (process.env.NODE_ENV === 'production' && process.env.SPARETO_SERVER_LOOKUP !== '1') {
        return response.json({ mode: 'browser', message: 'Use your browser to open Spareto and copy the matching OE numbers.' });
      }
      if (visible && !canOpenLocalBrowser(request)) return response.status(403).json({ error: 'Visible browser lookup is available only on the local desktop server.' });
      if (running || (!visible && Date.now() < nextLookupAt)) return response.status(429).json({ error: 'Another Spareto lookup is running or cooling down. Please try again shortly.' });
      running = true;
      let result;
      const controller = new AbortController();
      const cancel = () => { if (!response.writableEnded) controller.abort(); };
      response.once('close', cancel);
      try {
        if (visible && Date.now() < nextLookupAt) await new Promise((resolve) => setTimeout(resolve, nextLookupAt - Date.now()));
        if (controller.signal.aborted) return;
        result = await lookup(product.sku, product.brand, visible, controller.signal);
      }
      finally { response.removeListener('close', cancel); running = false; nextLookupAt = Date.now() + 10_000; }
      if (result.status === 'unavailable') return response.status(503).json({
        error: result.verificationRequired && !canOpenLocalBrowser(request)
          ? 'Spareto requires browser verification. A hosted server cannot open a browser on your device.'
          : result.message || 'Spareto is unavailable.',
        ...(result.verificationRequired ? { code: canOpenLocalBrowser(request) ? 'SPARETO_LOCAL_VERIFICATION' : 'SPARETO_VERIFICATION_REQUIRED' } : {}),
      });
      if (result.status !== 'matched' || !validSource(result.url)) return response.json({ numbers: [], message: result.message || 'No exact SKU and brand match found.' });
      const numbers = cleanOeNumbers(result.oe);
      return response.json({ ...createPreview(product, request.user.id, numbers, result.url), title: result.title });
    } catch (error) { return next(error); }
  });

  app.post(['/api/products/:id/oe-lookup/manual-preview', '/api/products/:id/oe-lookup/browser-preview'], requireAuth, requireManager, async (request, response, next) => {
    try {
      if (context.dataSource !== 'mongodb') return response.status(503).json({ error: 'MongoDB is required for OE updates.' });
      const product = await loadProduct(request.params.id);
      if (!product || product.active === false) return response.status(404).json({ error: 'Product not found.' });
      const { url, numbers: input, confirmed, title } = request.body || {};
      const browser = request.path.endsWith('/browser-preview');
      let article = '';
      try { article = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).at(-1)); } catch { /* Invalid source. */ }
      if ((!browser && confirmed !== true) || (browser && (!oeKey(product.brand) || !oeKey(String(title || '') + ' ' + String(url || '')).includes(oeKey(product.brand))))
        || !validSource(url) || oeKey(article) !== oeKey(product.sku)) {
        return response.status(400).json({ error: 'Enter the matching Spareto product page URL and confirm the SKU and brand.' });
      }
      const numbers = cleanOeNumbers(input);
      if (!numbers.length) return response.status(400).json({ error: 'Enter at least one OE number.' });
      return response.json({ ...createPreview(product, request.user.id, numbers, url, browser ? 'browser' : 'manual'), title: browser ? String(title || 'Spareto product').slice(0, 160) : 'Manually verified on Spareto' });
    } catch (error) { return next(error); }
  });

  app.post('/api/products/:id/oe-lookup/approve', requireAuth, requireManager, async (request, response, next) => {
    try {
      if (context.dataSource !== 'mongodb') return response.status(503).json({ error: 'MongoDB is required for OE updates.' });
      const preview = previews.get(String(request.body?.token || ''));
      if (!preview || preview.expires <= Date.now() || preview.id !== request.params.id || preview.actor !== request.user.id) {
        return response.status(409).json({ error: 'This preview expired or belongs to another user. Run the lookup again.' });
      }
      const requested = new Set(cleanOeNumbers(request.body?.numbers).map(oeKey));
      const selected = preview.numbers.filter((number) => requested.has(oeKey(number)));
      if (!selected.length) return response.status(400).json({ error: 'Select at least one OE number from the preview.' });
      const product = await loadProduct(preview.id);
      if (!product || product.active === false) return response.status(404).json({ error: 'Product not found.' });
      if (product.sku !== preview.sku || product.brand !== preview.brand) return response.status(409).json({ error: 'The product SKU or brand changed. Run the lookup again.' });
      const existing = new Set((product.oe || []).map(oeKey));
      const added = selected.filter((number) => !existing.has(oeKey(number)));
      const merged = [...(product.oe || []), ...added];
      const update = { $addToSet: { oe: { $each: added }, searchTerms: { $each: productSearchTerms({ ...product, oe: merged }) } } };
      if (added.length) update.$push = { oeSources: { numbers: added, url: preview.url, method: preview.method, approvedBy: request.user.id, approvedAt: new Date() } };
      const saved = await Product.findOneAndUpdate({ _id: product._id, sku: preview.sku, brand: preview.brand, active: { $ne: false } }, update, { new: true, runValidators: true });
      if (!saved) return response.status(409).json({ error: 'The product changed. Run the lookup again.' });
      previews.delete(String(request.body.token));
      await invalidateSearchCache();
      return response.json({ product: normalizeProduct(saved), added: added.length });
    } catch (error) { return next(error); }
  });
}

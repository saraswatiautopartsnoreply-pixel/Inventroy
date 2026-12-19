const inventoryOrigins = new Set(['https://inventroy-d06m.onrender.com', 'http://localhost:5173', 'http://127.0.0.1:5173']);
const key = (value) => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const busy = new Set();
const jobKey = (tabId) => 'job:' + tabId;
const getJob = async (tabId) => (await chrome.storage.session.get(jobKey(tabId)))[jobKey(tabId)];
const saveJob = (job) => chrome.storage.session.set({ [jobKey(job.tabId)]: job });
const allowedOrigin = (url) => { try { return inventoryOrigins.has(new URL(url).origin); } catch { return false; } };
const sparetoUrl = (url) => {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && ['spareto.com', 'www.spareto.com'].includes(parsed.hostname)
      && !parsed.username && !parsed.password && !parsed.port && parsed.pathname.startsWith('/products/');
  } catch { return false; }
};

async function finish(job, result, closeTab = true) {
  await chrome.storage.session.remove(jobKey(job.tabId));
  await chrome.alarms.clear(jobKey(job.tabId));
  let wasActive = false;
  try { wasActive = (await chrome.tabs.get(job.tabId)).active; } catch { /* Tab already closed. */ }
  if (result) {
    try { await chrome.tabs.sendMessage(job.originTabId, { ...result, requestId: job.requestId }); } catch { /* Inventory tab closed. */ }
  }
  if (closeTab) { try { await chrome.tabs.remove(job.tabId); } catch { /* Tab already closed. */ } }
  if (wasActive) { try { await chrome.tabs.update(job.originTabId, { active: true }); } catch { /* Inventory tab closed. */ } }
}

async function start(message, sender) {
  if (!allowedOrigin(sender.url) || !Number.isInteger(sender.tab?.id)
    || typeof message.requestId !== 'string' || message.requestId.length > 100
    || typeof message.sku !== 'string' || !key(message.sku) || message.sku.length > 80
    || typeof message.brand !== 'string' || !key(message.brand) || message.brand.length > 100) return;
  const stored = await chrome.storage.session.get(null);
  if (Object.values(stored).some((value) => value?.tabId !== undefined)) {
    await chrome.tabs.sendMessage(sender.tab.id, { type: 'error', requestId: message.requestId, message: 'Another Spareto lookup is already open. Finish or close it first.' });
    return;
  }
  const tab = await chrome.tabs.create({ url: 'about:blank', active: true });
  const job = { tabId: tab.id, originTabId: sender.tab.id, requestId: message.requestId, sku: message.sku,
    brand: message.brand, stage: 'search', createdAt: Date.now(), lastNavigation: Date.now() };
  await saveJob(job);
  await chrome.alarms.create(jobKey(tab.id), { when: Date.now() + 180_000 });
  await chrome.tabs.update(tab.id, { url: 'https://spareto.com/products?keywords=' + encodeURIComponent(message.sku) });
  // The page may have loaded before the job was stored.
  try { await chrome.tabs.sendMessage(tab.id, { type: 'inspect', sku: job.sku, brand: job.brand }); await inspect(tab.id); } catch { /* Wait for page_ready. */ }
}

async function inspect(tabId) {
  const job = await getJob(tabId);
  if (!job) return { wait: false };
  if (busy.has(tabId)) return { wait: true };
  busy.add(tabId);
  try {
    const result = await chrome.tabs.sendMessage(tabId, { type: 'inspect', sku: job.sku, brand: job.brand });
    if (result?.kind === 'verification') return { wait: true };
    if (result?.kind === 'navigate' && job.stage === 'search' && sparetoUrl(result.url)) {
      const article = decodeURIComponent(new URL(result.url).pathname.split('/').filter(Boolean).at(-1));
      if (key(article) !== key(job.sku)) throw new Error('The result does not match the requested SKU.');
      // Space catalogue navigation requests. No requests are made while verification is pending.
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, 10_000 - (Date.now() - job.lastNavigation))));
      if (!(await getJob(tabId))) return { wait: false };
      job.stage = 'product'; job.lastNavigation = Date.now();
      await saveJob(job);
      await chrome.tabs.update(tabId, { url: result.url });
      return { wait: true };
    }
    if (result?.kind === 'result' && sparetoUrl(result.url) && Array.isArray(result.numbers)) {
      await finish(job, { type: 'result', url: result.url, title: result.title, numbers: result.numbers });
    } else {
      const message = result?.kind === 'denied' ? 'Spareto denied access. Lookup stopped.'
        : 'No exact SKU and brand match with OE numbers was found on Spareto.';
      await finish(job, { type: 'error', message });
    }
    return { wait: false };
  } catch {
    await finish(job, { type: 'error', message: 'The Spareto tab could not be read. Try again or enter numbers manually.' });
    return { wait: false };
  } finally { busy.delete(tabId); }
}

async function handle(message, sender) {
  if (message?.type === 'start') return start(message, sender);
  if (message?.type === 'cancel' && allowedOrigin(sender.url) && Number.isInteger(sender.tab?.id)) {
    const stored = await chrome.storage.session.get(null);
    const job = Object.values(stored).find((item) => item?.originTabId === sender.tab.id && item.requestId === message.requestId);
    if (job) await finish(job, null);
  }
  if (message?.type === 'page_ready' && Number.isInteger(sender.tab?.id) && sparetoUrl(sender.url)) return inspect(sender.tab.id);
  // Search pages use /products?keywords=, so accept that exact path too.
  if (message?.type === 'page_ready' && Number.isInteger(sender.tab?.id)) {
    try {
      const url = new URL(sender.url);
      if (url.protocol === 'https:' && ['spareto.com', 'www.spareto.com'].includes(url.hostname) && url.pathname === '/products') return inspect(sender.tab.id);
    } catch { /* Ignore unrelated pages. */ }
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  handle(message, sender).then((result) => respond(result || {})).catch(() => {
    if (message?.type === 'start' && sender.tab?.id) {
      chrome.tabs.sendMessage(sender.tab.id, { type: 'error', requestId: message.requestId, message: 'Could not open Spareto.' }).catch(() => {});
    }
    respond({});
  });
  return true;
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (!alarm.name.startsWith('job:')) return;
  getJob(Number(alarm.name.slice(4))).then((job) => job && finish(job, { type: 'error', message: 'Spareto lookup timed out.' })).catch(() => {});
});
chrome.tabs.onRemoved.addListener((tabId) => {
  getJob(tabId).then((job) => job && finish(job, { type: 'error', message: 'The Spareto tab was closed.' }, false)).catch(() => {});
  chrome.storage.session.get(null).then((stored) => {
    for (const job of Object.values(stored)) if (job?.originTabId === tabId) finish(job, null).catch(() => {});
  }).catch(() => {});
});

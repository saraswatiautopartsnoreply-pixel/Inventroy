(() => {
  if (window.top !== window) return;
  const key = (value) => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const brandMatch = (brand, text) => {
    const pattern = key(brand).split('').join('[^A-Z0-9]*');
    return Boolean(pattern && new RegExp('(^|[^A-Z0-9])' + pattern + '([^A-Z0-9]|$)', 'i').test(text || ''));
  };
  const article = (url) => {
    try { return decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).at(-1)); }
    catch { return ''; }
  };
  const text = (node) => node?.innerText || node?.textContent || '';
  const issue = () => {
    const headline = [document.title, ...Array.from(document.querySelectorAll('h1, [role="alert"]'), text)].join(' ');
    if (document.querySelector('#challenge-form, #cf-challenge-running, iframe[src*="challenges.cloudflare.com"]')
      || /just a moment|checking your browser|verify (?:that )?you(?:'re| are) (?:a )?human|security verification/i.test(headline)) return 'verification';
    if (/access denied|request blocked|too many requests|you have been blocked/i.test(headline)) return 'denied';
    return '';
  };
  const split = (value) => String(value || '').split(/[\n\r,;|]+/).map((part) => part.trim().replace(/\s+/g, ' ')).filter((part) => /\d/.test(part));
  const numbers = () => {
    const heading = [...document.querySelectorAll('h2,h3,h4')].find((node) => /^\s*OE numbers\s*:?\s*$/i.test(text(node)));
    if (!heading) return [];
    const values = [];
    for (let node = heading.nextElementSibling; node && !/^H[234]$/.test(node.tagName); node = node.nextElementSibling) {
      const rows = [...(node.matches('.row,tr') ? [node] : []), ...node.querySelectorAll('.row,tr')];
      for (const row of rows) {
        const cells = [...row.children].filter((cell) => ['DIV', 'TD', 'TH'].includes(cell.tagName));
        if (cells.length >= 2) values.push(...split(text(cells[1])));
      }
    }
    return [...new Map(values.filter((value) => value.length <= 80).map((value) => [key(value), value])).values()].slice(0, 500);
  };
  const inspect = (sku, brand) => {
    const problem = issue();
    if (problem) return { kind: problem };
    const url = location.href;
    if (location.pathname.startsWith('/products/')) {
      const title = text(document.querySelector('h1')).trim();
      let path = '';
      try { path = decodeURIComponent(location.pathname).replaceAll('/', ' '); } catch { /* Invalid URL. */ }
      if (key(article(url)) !== key(sku) || !brandMatch(brand, title + ' ' + path)) return { kind: 'mismatch' };
      const oe = numbers();
      return oe.length ? { kind: 'result', url, title, numbers: oe } : { kind: 'empty' };
    }
    if (location.pathname.replace(/\/$/, '') !== '/products') return { kind: 'mismatch' };
    const links = [...document.querySelectorAll('a[href*="/products/"]')];
    const candidates = links.flatMap((link) => {
      try {
        const target = new URL(link.href, url);
        if (!['spareto.com', 'www.spareto.com'].includes(target.hostname) || target.protocol !== 'https:'
          || key(article(target.href)) !== key(sku)) return [];
        const card = link.closest('article,li,.product-card,.product,.card,.row') || link;
        return [{ url: target.href, brand: brandMatch(brand, text(card) + ' ' + target.pathname.replaceAll('/', ' ')) }];
      } catch { return []; }
    });
    const candidate = candidates.find((item) => item.brand) || candidates[0];
    return candidate ? { kind: 'navigate', url: candidate.url } : { kind: 'not_found' };
  };
  chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    if (message?.type === 'inspect') respond(inspect(message.sku, message.brand));
  });
  const ready = () => chrome.runtime.sendMessage({ type: 'page_ready' }).then((reply) => {
    if (reply?.wait) setTimeout(ready, 2000);
  }).catch(() => {});
  ready();
})();

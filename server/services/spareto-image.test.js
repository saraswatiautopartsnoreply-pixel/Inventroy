import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSparetoImage, findSparetoImage, sparetoListingUrl, sparetoListingsForSku, sparetoProductUrl } from './spareto-image.js';

const product = { brand: 'MEYLE', sku: '012-094-0040/S', category: 'AIR FILTER' };
const html = `<title>012 094 0040/S MEYLE Air filter | Spareto</title><meta content='https://cdn.spareto.com/images/part.webp' property='og:image'>`;

test('uses the catalog slug for slash-containing SKUs and validates the photo host', async () => {
  assert.equal(sparetoProductUrl(product), 'https://spareto.com/products/meyle-air-filter/012-094-0040-s');
  const image = await findSparetoImage(product, async url => {
    assert.equal(url, sparetoProductUrl(product));
    return new Response(html, { headers: { 'Content-Type': 'text/html' } });
  });
  assert.equal(image.src, 'https://cdn.spareto.com/images/part.webp');
  assert.equal(extractSparetoImage(html, { ...product, sku: '012-094-9999' }, image.productUrl), null);
  assert.equal(extractSparetoImage(html.replace('cdn.spareto.com', 'spareto.com.evil.example'), product, image.productUrl), null);
});

test('uses Spareto brand names and rejects mismatched listings', async () => {
  const trucktec = { brand: 'TRUCKTEC', sku: '02.14.141', category: 'AIR FILTER' };
  const url = sparetoProductUrl(trucktec);
  assert.equal(url, 'https://spareto.com/products/trucktec-automotive-air-filter/02-14-141');
  const page = `<title>02.14.141 TRUCKTEC AUTOMOTIVE Air filter | Spareto</title><meta property="og:image" content="https://cdn.spareto.com/image.jpg">`;
  assert.equal((await findSparetoImage(trucktec, async () => new Response(page, { headers: { 'Content-Type': 'text/html' } }))).source, 'Spareto');
  assert.equal(extractSparetoImage(page, { ...trucktec, brand: 'BOSCH' }, url), null);
  assert.equal(extractSparetoImage(page, { ...trucktec, sku: '02.14.142' }, url), null);
});

test('skips incomplete products and handles catalog failures', async () => {
  let calls = 0;
  const fetcher = async () => { calls++; throw new Error('Unavailable'); };
  assert.equal(await findSparetoImage({ ...product, category: 'General' }, fetcher, ''), null);
  assert.equal(calls, 0);
  assert.equal(await findSparetoImage(product, fetcher, ''), null);
});

test('maps FEBI to the catalog brand and finds the exact SKU', async () => {
  const febi = { brand: 'FEBI', sku: '1000490', category: 'AIR FILTER' };
  const url = 'https://spareto.com/products/febi-bilstein-air-filter/1000490';
  assert.equal(sparetoProductUrl(febi), url);
  const page = `<title>1000490 FEBI BILSTEIN Air filter | Spareto</title><meta property="og:image" content="https://cdn.spareto.com/febi.jpg">`;
  const image = await findSparetoImage(febi, async requested => {
    assert.equal(requested, url);
    return new Response(page, { headers: { 'Content-Type': 'text/html' } });
  }, '');
  assert.equal(image.src, 'https://cdn.spareto.com/febi.jpg');
  assert.equal(extractSparetoImage(page.replace('1000490', '10004901'), febi, url), null);
});

test('tries the alternate catalog category slug when the first listing is missing', async () => {
  const febi = { brand: 'FEBI', sku: '109410', category: 'AIR FILTER' };
  const calls = [];
  const image = await findSparetoImage(febi, async url => {
    calls.push(url);
    if (!url.includes('air-filter-1/')) return new Response('', { status: 404 });
    return new Response(`<title>109410 FEBI BILSTEIN Air Filter | Spareto</title><meta property="og:image" content="https://cdn.spareto.com/febi-109410.jpg">`, { headers: { 'Content-Type': 'text/html' } });
  }, '');
  assert.deepEqual(calls, [
    'https://spareto.com/products/febi-bilstein-air-filter/109410',
    'https://spareto.com/products/febi-bilstein-air-filter-1/109410',
  ]);
  assert.equal(image.productUrl, calls[1]);
});

test('discovers an unknown category from search and verifies the listing', async () => {
  const febi = { brand: 'FEBI', sku: '1000490', category: 'General' };
  const url = 'https://spareto.com/products/febi-bilstein-air-filter/1000490';
  const calls = [];
  const image = await findSparetoImage(febi, async (requested, options) => {
    calls.push(requested);
    if (requested.includes('api.langsearch.com')) {
      assert.equal(options.method, 'POST');
      return Response.json({ data: { webPages: { value: [
        { url: 'https://spareto.com.evil.example/products/fake/1000490' }, { url },
      ] } } });
    }
    assert.equal(requested, url);
    return new Response(`<title>1000490 FEBI BILSTEIN Air filter | Spareto</title><meta property="og:image" content="https://cdn.spareto.com/febi.jpg">`, { headers: { 'Content-Type': 'text/html' } });
  }, 'test-key');
  assert.equal(image.productUrl, url);
  assert.equal(calls.length, 2);
  assert.equal(sparetoListingUrl('https://spareto.com.evil.example/products/fake/1000490'), null);
});

test('maps inventory shocker terminology to the Spareto category', async () => {
  const part = { brand: 'MEYLE', sku: '026-623-0024', category: 'SHOCKER' };
  const url = 'https://spareto.com/products/meyle-shock-absorber/026-623-0024';
  assert.equal(sparetoProductUrl(part), url);
  const image = await findSparetoImage(part, async requested => {
    assert.equal(requested, url);
    return new Response(`<title>026 623 0024 MEYLE Shock Absorber | Spareto</title><meta property="og:image" content="https://cdn.spareto.com/shock.jpg">`, { headers: { 'Content-Type': 'text/html' } });
  }, '');
  assert.equal(image.productUrl, url);
});

test('finds an exact SKU through OE catalog links when the category is unknown', async () => {
  const part = { brand: 'MEYLE', sku: '026-623-0024', category: 'General', oe: ['164-320-0230'] };
  const url = 'https://spareto.com/products/meyle-shock-absorber/026-623-0024';
  const links = `<a href="/products/other/026-623-0025">Other</a><a href="/products/meyle-shock-absorber/026-623-0024">Part</a>`;
  assert.deepEqual(sparetoListingsForSku(links, part.sku), [url]);
  const image = await findSparetoImage(part, async requested => {
    const html = requested === 'https://spareto.com/oe/1643200230' ? links
      : requested === url ? `<title>026 623 0024 MEYLE Shock Absorber | Spareto</title><meta property="og:image" content="https://cdn.spareto.com/shock.jpg">` : '';
    assert.ok(html);
    return new Response(html, { headers: { 'Content-Type': 'text/html' } });
  }, '');
  assert.equal(image.productUrl, url);
});

test('stops catalog requests when access is denied', async () => {
  let calls = 0;
  const image = await findSparetoImage({ ...product, oe: ['123456'] }, async () => {
    calls++;
    return new Response('', { status: 403 });
  }, 'test-key');
  assert.equal(image, null);
  assert.equal(calls, 1);
});

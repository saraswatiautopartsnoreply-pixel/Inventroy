import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { registerOrderListRoutes } from './order-list.js';
import { orderListFilters, orderReadScope } from '../services/order-list.js';

test('order filters enforce warehouse and role boundaries', () => {
  assert.equal(orderReadScope({ role: 'Packer', id: 'p' }), null);
  const scope = orderReadScope({ role: 'Store Manager', warehouse: 'KG' });
  assert.equal(orderListFilters({ warehouse: 'BG' }, scope), null);
  assert.equal(orderListFilters({ period: 'all' }, scope), null);
  assert.ok(orderListFilters({ period: '30d', status: 'packing' }, scope));
});

test('50 concurrent local requests page, refresh conditionally and retain scope', async () => {
  const now = new Date().toISOString();
  const demoOrders = Array.from({ length: 600 }, (_, i) => ({ id: 'o' + i, warehouse: i % 2 ? 'KG' : 'BG',
    status: 'ready_to_pack', createdAt: now, updatedAt: now, total: 10, items: [] }));
  const app = express();
  registerOrderListRoutes({ app, dataSource: 'demo', demoOrders,
    requireAuth(req, _res, next) { req.user = { role: 'Store Manager', warehouse: 'KG' }; next(); },
    normalizeOrder: order => order });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${server.address().port}/api/orders/paged`;
  try {
    const responses = await Promise.all(Array.from({ length: 50 }, () => fetch(url)));
    const tags = responses.map(response => response.headers.get('etag'));
    const bodies = await Promise.all(responses.map(response => response.json()));
    assert.ok(responses.every(response => response.status === 200));
    assert.ok(bodies.every(body => body.items.length === 30 && body.count === 300 && body.items.every(order => order.warehouse === 'KG')));
    assert.equal((await fetch(url, { headers: { 'If-None-Match': tags[0] } })).status, 304);
    assert.equal((await fetch(url + '?warehouse=BG')).status, 400);
    demoOrders[0].updatedAt = new Date(Date.now() + 1000).toISOString();
    assert.equal((await fetch(url, { headers: { 'If-None-Match': tags[0] } })).status, 200);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

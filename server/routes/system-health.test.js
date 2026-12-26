import test from 'node:test';
import assert from 'node:assert/strict';
import { registerSystemRoutes } from './system.js';

function checkHealth({ production, source = 'mongodb', readyState, cacheReady = false }) {
  let handler;
  const app = Object.fromEntries(['get', 'post', 'patch'].map(method => [
    method,
    (path, ...chain) => {
      if (method === 'get' && path === '/api/health') handler = chain.at(-1);
    },
  ]));
  registerSystemRoutes({
    app,
    production,
    dataSource: source,
    mongoose: { connection: { readyState } },
    redisClient: { isReady: cacheReady },
    backblazeConfigured: () => false,
  });
  assert.ok(handler);
  const response = {
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  };
  handler({}, response);
  return response;
}

test('health reports a connected database in production', () => {
  const response = checkHealth({ production: true, readyState: 1, cacheReady: true });
  assert.equal(response.code, 200);
  assert.equal(response.body.ok, true);
  assert.equal(response.body.source, 'mongodb');
  assert.equal(response.body.cache, 'ready');
});

test('health reports an unavailable database in production', () => {
  const response = checkHealth({ production: true, readyState: 0 });
  assert.equal(response.code, 503);
  assert.equal(response.body.ok, false);
});

test('health remains available without MongoDB in development', () => {
  const response = checkHealth({ production: false, source: 'demo', readyState: 0 });
  assert.equal(response.code, 200);
  assert.equal(response.body.ok, true);
  assert.equal(response.body.cache, 'disabled');
});

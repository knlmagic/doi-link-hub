import { test } from 'node:test';
import assert from 'node:assert/strict';

import { classifyStatus, isHealthy } from '../scripts/lib/health.mjs';

test('2xx is ok', () => {
  for (const status of [200, 202, 204, 299]) {
    assert.equal(classifyStatus(status), 'ok', `status ${status}`);
  }
});

test('3xx is a redirect', () => {
  for (const status of [301, 302, 303, 307, 308]) {
    assert.equal(classifyStatus(status), 'redirect', `status ${status}`);
  }
});

test('401 and 403 are protected', () => {
  assert.equal(classifyStatus(401), 'protected');
  assert.equal(classifyStatus(403), 'protected');
});

test('other 4xx and 5xx are broken', () => {
  for (const status of [400, 404, 410, 429, 500, 503]) {
    assert.equal(classifyStatus(status), 'broken', `status ${status}`);
  }
});

test('no usable status is unreachable', () => {
  for (const status of [0, undefined, null, NaN, -1]) {
    assert.equal(classifyStatus(status), 'unreachable', `status ${String(status)}`);
  }
});

test('only ok and redirect count as healthy', () => {
  for (const status of [200, 202, 301, 302, 308]) {
    assert.equal(isHealthy(status), true, `status ${status}`);
  }
  for (const status of [0, undefined, 401, 403, 404, 500]) {
    assert.equal(isHealthy(status), false, `status ${String(status)}`);
  }
});

// Runs the real scripts/check_links.mjs against a local test server.
// No request leaves this machine, and the repo's own assets/health.json is not touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const SCRIPT = fileURLToPath(new URL('../scripts/check_links.mjs', import.meta.url));
const REAL_HEALTH = fileURLToPath(new URL('../assets/health.json', import.meta.url));

const ROUTES = {
  '/ok': 200,
  '/accepted': 202,
  '/moved': 302,
  '/permanent': 301,
  '/forbidden': 403,
  '/gone': 404,
};

function startServer(hits) {
  const server = http.createServer((req, res) => {
    hits[req.url] = (hits[req.url] || 0) + 1;
    const status = ROUTES[req.url] ?? 500;
    if (status === 301 || status === 302) res.setHeader('location', '/ok');
    res.statusCode = status;
    res.end();
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

test('check_links.mjs: redirects are healthy, real failures are not', { timeout: 180000 }, async () => {
  const hits = {};
  const server = await startServer(hits);
  const base = `http://127.0.0.1:${server.address().port}`;
  const dir = await mkdtemp(path.join(tmpdir(), 'linkhub-'));
  const stateFile = path.join(dir, 'statePortals.json');
  const healthFile = path.join(dir, 'health.json');
  const url = route => base + route;
  const links = Object.keys(ROUTES).map(route => ({ label: route, url: url(route), type: 'test' }));
  await writeFile(stateFile, JSON.stringify({ states: [{ stateCode: 'ZZ', stateName: 'Test', links }] }));
  const realHealthBefore = await readFile(REAL_HEALTH, 'utf8');

  try {
    await run(process.execPath, [SCRIPT], {
      env: { ...process.env, LINKHUB_STATE_FILE: stateFile, LINKHUB_HEALTH_FILE: healthFile },
      timeout: 150000,
    });
    const health = JSON.parse(await readFile(healthFile, 'utf8'));

    assert.equal(typeof health.updatedAt, 'string');
    assert.deepEqual(Object.keys(health.results).sort(), links.map(l => l.url).sort());

    // Working links.
    assert.deepEqual(health.results[url('/ok')], { ok: true, status: 200, err: '' });
    assert.deepEqual(health.results[url('/accepted')], { ok: true, status: 202, err: '' });

    // The bug this ticket fixes: a redirect means the link works.
    assert.deepEqual(health.results[url('/moved')], { ok: true, status: 302, err: '' });
    assert.deepEqual(health.results[url('/permanent')], { ok: true, status: 301, err: '' });

    // Real problems stay problems, with their status kept for the page.
    assert.deepEqual(health.results[url('/forbidden')], { ok: false, status: 403, err: '' });
    assert.deepEqual(health.results[url('/gone')], { ok: false, status: 404, err: '' });

    // A redirect is a final answer: one request, no GET fallback, no retries.
    assert.equal(hits['/moved'], 1, 'a 302 must not be retried or re-fetched');
    assert.equal(hits['/permanent'], 1, 'a 301 must not be retried or re-fetched');
    assert.equal(hits['/ok'], 1, 'a 200 needs one request');

    // The override must really redirect the output.
    assert.equal(await readFile(REAL_HEALTH, 'utf8'), realHealthBefore, 'assets/health.json must not change');
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true });
  }
});

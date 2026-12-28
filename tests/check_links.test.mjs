// Runs a copy of the real scripts/ folder against a local test server.
// The copy lives in a temp folder with its own assets/, so no request leaves
// this machine and the repo's own assets/health.json is never touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const SCRIPTS_DIR = fileURLToPath(new URL('../scripts', import.meta.url));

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
  const url = route => base + route;
  const links = Object.keys(ROUTES).map(route => ({ label: route, url: url(route), type: 'test' }));

  // temp/scripts is a copy of the repo's scripts/, temp/assets holds the test data.
  const dir = await mkdtemp(path.join(tmpdir(), 'linkhub-'));
  await cp(SCRIPTS_DIR, path.join(dir, 'scripts'), { recursive: true });
  await mkdir(path.join(dir, 'assets'));
  await writeFile(
    path.join(dir, 'assets', 'statePortals.json'),
    JSON.stringify({ states: [{ stateCode: 'ZZ', stateName: 'Test', links }] }),
  );

  try {
    await run(process.execPath, [path.join(dir, 'scripts', 'check_links.mjs')], { timeout: 150000 });
    const health = JSON.parse(await readFile(path.join(dir, 'assets', 'health.json'), 'utf8'));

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
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true });
  }
});

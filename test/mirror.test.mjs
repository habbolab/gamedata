import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { code, crawl, get, inside, linked, options, pagePath, rewrite, swap, validPage } from '../mirror.mjs';

const SITE = 'https://www.habbo.nl';
const HOME = 'https://habbolab.github.io/gamedata/nl';

test('rewrite moves gamedata addresses to the copy and leaves others', () => {
  const fix = rewrite(SITE, HOME);
  const body = Buffer.from(`${SITE}/gamedata/texts/1 ${SITE}/api/x \${url.prefix}/gamedata/habbopages/navigator`);
  assert.equal(fix('application/json', body).toString(), `${HOME}/gamedata/texts/1 ${SITE}/api/x ${HOME}/gamedata/habbopages/navigator`);
  assert.equal(fix('image/png', body), body);
});

test('linked finds help pages and drops traversal', () => {
  const body = Buffer.from('habbopages/chat/commands habbopages/../../etc/passwd habbopages/a/./b habbopages/a//b habbopages/x.y');
  assert.deepEqual(linked(body), ['chat/commands', 'x.y']);
  assert.equal(validPage('help/pets'), true);
  assert.equal(validPage('help/../x'), false);
});

test('inside keeps paths in the hotel folder', () => {
  const root = resolve(tmpdir(), 'hotel');
  assert.equal(inside(root, '/gamedata/hashes2'), join(root, 'gamedata', 'hashes2'));
  assert.equal(inside(root, 'gamedata/x'), join(root, 'gamedata', 'x'));
  assert.equal(inside(root, '/gamedata/habbopages/../../../x'), null);
  assert.equal(inside(root, '/gamedata/a/..'), null);
  assert.equal(inside(root, '/'), null);
  assert.equal(inside(root, ''), null);
  assert.ok(inside(root, '/a').startsWith(root + sep));
});

test('pagePath writes a page with children as index.html', () => {
  assert.equal(pagePath('help', ['help', 'help/pets']), '/gamedata/habbopages/help/index.html');
  assert.equal(pagePath('help/pets', ['help', 'help/pets']), '/gamedata/habbopages/help/pets');
});

test('options parse and reject bad input', () => {
  const parsed = options(['--out', 'site', '--base', 'https://x.test/', '--hotels', 'com,com.br']);
  assert.equal(parsed.out, resolve('site'));
  assert.equal(parsed.base, 'https://x.test');
  assert.deepEqual(parsed.hotels, ['com', 'com.br']);
  assert.throws(() => options(['--out']), /needs a value/);
  assert.throws(() => options(['--out', '--hotels', 'com']), /needs a value/);
  assert.throws(() => options(['--nope', 'x']), /unknown option/);
  assert.throws(() => options(['--hotels', '../x']), /bad hotel/);
  assert.equal(code('com.br'), 'br');
});

test('crawl follows links, skips missing pages and records failures', async () => {
  const site = {
    a: 'habbopages/b habbopages/c habbopages/../evil',
    b: 'habbopages/a habbopages/d',
    c: null,
  };
  const fetchPage = async (name) => {
    if (name === 'd') throw new Error('reset');
    return site[name] === undefined ? null : site[name] && Buffer.from(site[name]);
  };
  const { pages, missed } = await crawl(['a'], fetchPage, { width: 2 });
  assert.deepEqual([...pages.keys()].sort(), ['a', 'b']);
  assert.deepEqual(missed, ['d']);
  const limited = await crawl(['a'], fetchPage, { limit: 1 });
  assert.deepEqual([...limited.pages.keys()], ['a']);
});

test('crawl runs no more than width fetches at once', async () => {
  const names = Array.from({ length: 12 }, (_, i) => `p${i}`);
  let active = 0;
  let peak = 0;
  const fetchPage = async (name) => {
    peak = Math.max(peak, ++active);
    await new Promise((done) => setTimeout(done, 5));
    active--;
    return Buffer.from(name);
  };
  const { pages } = await crawl(names, fetchPage, { width: 3 });
  assert.equal(pages.size, names.length);
  assert.equal(peak, 3);
});

test('swap replaces the old copy only with a finished build', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mirror-'));
  try {
    const root = join(dir, 'nl');
    const build = join(dir, '.build-nl');
    mkdirSync(root);
    writeFileSync(join(root, 'old'), 'old');
    mkdirSync(build);
    writeFileSync(join(build, 'new'), 'new');
    swap(root, build);
    assert.equal(readFileSync(join(root, 'new'), 'utf8'), 'new');
    assert.equal(existsSync(join(root, 'old')), false);
    assert.equal(existsSync(build), false);
    assert.throws(() => swap(root, build));
    assert.equal(readFileSync(join(root, 'new'), 'utf8'), 'new');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('get retries network, server and blocked errors, not missing files, and times out', async (t) => {
  const hits = {};
  const server = createServer((req, res) => {
    hits[req.url] = (hits[req.url] ?? 0) + 1;
    if (req.url === '/flaky') return hits[req.url] < 3 ? res.writeHead(503).end() : res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
    if (req.url === '/drop') return hits[req.url] < 2 ? req.socket.destroy() : res.end('back');
    if (req.url === '/hang') return;
    if (req.url === '/blocked') return hits[req.url] < 2 ? res.writeHead(403).end() : res.end('through');
    res.writeHead(404).end();
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  server.on('connection', (socket) => t.after(() => socket.destroy()));
  const url = (path) => `http://127.0.0.1:${server.address().port}${path}`;
  const fast = { wait: 1, timeout: 200 };

  const page = await get(url('/flaky'), fast);
  assert.equal(page.body.toString(), 'ok');
  assert.equal(page.type, 'text/plain');
  assert.equal((await get(url('/drop'), fast)).body.toString(), 'back');
  await assert.rejects(get(url('/missing'), fast), (error) => error.status === 404);
  assert.equal(hits['/missing'], 1);
  assert.equal((await get(url('/blocked'), fast)).body.toString(), 'through');
  await assert.rejects(get(url('/hang'), { ...fast, tries: 2 }), /aborted|timeout/i);
  assert.equal(hits['/hang'], 2);
});

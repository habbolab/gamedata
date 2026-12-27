import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { crawl, get, linked, summary, validPage } from '../mirror.mjs';

test('linked finds help pages and drops traversal', () => {
  const body = 'habbopages/chat/commands habbopages/../../etc/passwd habbopages/a/./b habbopages/a//b habbopages/x.y';
  assert.deepEqual(linked(body), ['chat/commands', 'x.y']);
  assert.equal(validPage('help/pets'), true);
  assert.equal(validPage('help/../x'), false);
});

test('crawl follows links, skips missing pages and records failures', async () => {
  const site = {
    a: 'habbopages/b habbopages/c habbopages/../evil',
    b: 'habbopages/a habbopages/d',
    c: null,
  };
  const fetchPage = async (name) => {
    if (name === 'd') throw new Error('reset');
    return site[name] === undefined ? null : site[name];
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
    return name;
  };
  const { pages } = await crawl(names, fetchPage, { width: 3 });
  assert.equal(pages.size, names.length);
  assert.equal(peak, 3);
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
  assert.equal(page.toString(), 'ok');
  assert.equal((await get(url('/drop'), fast)).toString(), 'back');
  await assert.rejects(get(url('/missing'), fast), (error) => error.status === 404);
  assert.equal(hits['/missing'], 1);
  assert.equal((await get(url('/blocked'), fast)).toString(), 'through');
  await assert.rejects(get(url('/hang'), { ...fast, tries: 2 }), /aborted|timeout/i);
  assert.equal(hits['/hang'], 2);
});

test('a commit says which hotels changed, and what', () => {
  assert.equal(summary({ nl: [], de: [] }, 2), '');
  assert.equal(summary({ nl: ['furnidata.json', 'hashes2.json'], de: [] }, 2), 'nl: furnidata');
  assert.equal(summary({ nl: ['pages/a.html', 'pages/b/c.html'], de: ['hashes.json'] }, 2), 'Every hotel: help pages');
  assert.equal(summary({ nl: ['hashes.json'] }, 2), 'nl: hashes');
});

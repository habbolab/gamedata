import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { main } from '../mirror.mjs';
import { build } from '../site.mjs';

const SITE = 'https://www.habbo.nl';
const HOME = 'https://copy.test/nl';
const hashes = (hash) => JSON.stringify({ hashes: [{ url: `${SITE}/gamedata/furnidata_json`, hash }] });
const FURNI = `{"furnitype":[{"id":1,"name":"${SITE}/gamedata/x"},{"id":2,"name":"habbopages/navigator"}]}`;

const hotel = (overrides = {}) => ({
  '/gamedata/hashes2': hashes('h1'),
  '/gamedata/furnidata_json/h1': FURNI,
  '/gamedata/hashes': '{"hashes":[]}',
  '/gamedata/habbopages/navigator': `nav habbopages/help ${SITE}/api/x`,
  '/gamedata/habbopages/help': 'help habbopages/help/pets',
  '/gamedata/habbopages/help/pets': '${url.prefix}/gamedata/habbopages/help',
  ...overrides,
});

const setup = (t) => {
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'error', () => {});
  const dir = mkdtempSync(join(tmpdir(), 'gamedata-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const write = (path, text) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  write('protocols/140.json', '{}');
  const asked = [];
  const run = (files) =>
    main({
      root: dir,
      hotels: ['nl'],
      load: async (url) => {
        const value = files[url.replace(SITE, '')] ?? 404;
        asked.push(url.replace(SITE, ''));
        if (typeof value === 'number') throw Object.assign(new Error(`${url}: HTTP ${value}`), { status: value });
        return Buffer.from(value);
      },
    });
  const read = (path) => readFileSync(join(dir, path), 'utf8');
  return { dir, write, run, asked, read, has: (path) => existsSync(join(dir, path)) };
};

test('a hotel is kept so that it can be read, and the website has it as the hotel does', async (t) => {
  const { dir, run, read, has } = setup(t);
  assert.equal(await run(hotel()), 0);
  assert.equal(read('hotels/nl/furnidata.json').split('\n').length, 3);
  assert.equal(read('hotels/nl/pages/help/pets.html'), '${url.prefix}/gamedata/habbopages/help');

  build({ root: dir, out: join(dir, 'site'), base: 'https://copy.test', commit: 'abc' });
  assert.equal(read('site/nl/gamedata/furnidata_json/h1'), FURNI.replace(`${SITE}/gamedata/`, `${HOME}/gamedata/`));
  assert.equal(read('site/nl/gamedata/hashes2'), hashes('h1').replace(SITE, HOME));
  assert.equal(read('site/nl/gamedata/hashes'), '{"hashes":[]}');
  assert.equal(read('site/nl/gamedata/habbopages/navigator'), `nav habbopages/help ${SITE}/api/x`);
  assert.equal(read('site/nl/gamedata/habbopages/help/index.html'), 'help habbopages/help/pets');
  assert.equal(read('site/nl/gamedata/habbopages/help/pets'), `${HOME}/gamedata/habbopages/help`);
  assert.deepEqual(readdirSync(join(dir, 'site')).sort(), ['commit.txt', 'index.json', 'nl', 'protocols', 'versions.json']);
  assert.deepEqual(JSON.parse(read('site/versions.json')).protocols, ['140']);
  assert.equal(read('site/commit.txt'), 'abc\n');
  assert.ok(has('site/protocols/140.json'));
});

test('only what is new is fetched and written, and what is gone goes', async (t) => {
  const { run, asked, read, has } = setup(t);
  await run(hotel());
  asked.length = 0;
  await run(hotel());
  assert.ok(!asked.includes('/gamedata/furnidata_json/h1'));
  const next = { '/gamedata/hashes2': hashes('h2'), '/gamedata/furnidata_json/h2': '{"furnitype":[]}' };
  assert.equal(await run(hotel({ ...next, '/gamedata/hashes': undefined, '/gamedata/habbopages/help/pets': 404 })), 0);
  assert.equal(read('hotels/nl/furnidata.json'), '{"furnitype":[]}');
  assert.equal(has('hotels/nl/hashes.json'), false);
  assert.equal(has('hotels/nl/pages/help/pets.html'), false);
});

test('a failed or unsafe file list changes nothing and exits 1', async (t) => {
  const { dir, run, read, has } = setup(t);
  await run(hotel());
  const before = read('hotels/nl/furnidata.json');
  const unsafe = JSON.stringify({ hashes: [{ url: `${SITE}/gamedata/furnidata_json`, hash: '../../escape' }] });
  for (const broken of [{ '/gamedata/hashes2': 503 }, { '/gamedata/hashes2': unsafe }, { '/gamedata/hashes2': hashes('h2') }])
    assert.equal(await run(hotel(broken)), 1);
  assert.equal(read('hotels/nl/furnidata.json'), before);
  assert.ok(!has('escape') && !existsSync(join(dir, '..', 'escape')));
});

test('a failed help page or old file list keeps its previous copy, and links are still followed', async (t) => {
  const { run, read, has } = setup(t);
  assert.equal(await run(hotel({ '/gamedata/hashes': 503 })), 1);
  assert.equal(has('hotels/nl'), false);
  assert.equal(await run(hotel()), 0);
  const next = { '/gamedata/hashes': 503, '/gamedata/habbopages/help': 503, '/gamedata/habbopages/help/pets': 'pets 2', '/gamedata/habbopages/camera': 503 };
  assert.equal(await run(hotel(next)), 0);
  assert.equal(read('hotels/nl/hashes.json'), '{"hashes":[]}');
  assert.equal(read('hotels/nl/pages/help.html'), 'help habbopages/help/pets');
  assert.equal(read('hotels/nl/pages/help/pets.html'), 'pets 2');
  assert.equal(has('hotels/nl/pages/camera.html'), false);
});

test('versions keep what is known when a hotel can not be asked, and start over when they can not be read', async (t) => {
  const { run, read, write } = setup(t);
  write('versions.json', JSON.stringify({ hotels: { nl: '139' }, releases: { 139: '139_x' } }));
  await run(hotel());
  assert.deepEqual(JSON.parse(read('versions.json')), { hotels: { nl: '139' }, releases: { 139: '139_x' } });
  const newer = { '/gamedata/clienturls': '{"html-osx":"https://cdn.test/osx"}', 'https://cdn.test/osx': '{"releaseId":"140_y"}' };
  await run(hotel(newer));
  assert.deepEqual(JSON.parse(read('versions.json')), { hotels: { nl: '140' }, releases: { 139: '139_x', 140: '140_y' } });
  write('versions.json', '{broken');
  await run(hotel(newer));
  assert.deepEqual(JSON.parse(read('versions.json')).hotels, { nl: '140' });
});

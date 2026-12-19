import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main, tidy } from '../mirror.mjs';

const SCRIPT = fileURLToPath(new URL('../mirror.mjs', import.meta.url));
const SITE = 'https://www.habbo.nl';
const BASE = 'https://copy.test';
const HOME = `${BASE}/nl`;
const ARGS = ['--base', BASE, '--hotels', 'nl'];

const fail = (url, status) => Promise.reject(Object.assign(new Error(`${url}: HTTP ${status}`), { status }));

const hotel = (overrides = {}) => ({
  '/gamedata/hashes2': JSON.stringify({ hashes: [{ url: `${SITE}/gamedata/texts`, hash: 'h1' }] }),
  '/gamedata/texts/h1': `${SITE}/gamedata/furnidata habbopages/navigator`,
  '/gamedata/hashes': 'legacy',
  '/gamedata/habbopages/navigator': 'nav habbopages/help',
  '/gamedata/habbopages/help': 'help habbopages/help/pets',
  '/gamedata/habbopages/help/pets': 'pets',
  ...overrides,
});

const loader = (files) => async (url) => {
  const path = url.startsWith(SITE) ? url.slice(SITE.length) : url;
  const value = files[path];
  if (value === undefined) return fail(url, 404);
  if (typeof value === 'number') return fail(url, value);
  return { type: 'text/plain', body: Buffer.from(value) };
};

const setup = (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'mirror-run-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = join(dir, 'out');
  const source = join(dir, 'repo', 'protocols');
  mkdirSync(source, { recursive: true });
  writeFileSync(join(source, '140.json'), '{}');
  return { dir, out, source };
};

const write = (file, body) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body);
};

const quiet = (t) => {
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'error', () => {});
};

const run = (out, files, source, extra = {}) => main(['--out', out, ...ARGS], { site: () => SITE, sandbox: 'https://sandbox.test', load: loader(files), protocols: source, ...extra });

const read = (out, path) => readFileSync(join(out, 'nl', path), 'utf8');

test('a full run replaces the old copy and writes the indexes', async (t) => {
  quiet(t);
  const { out, source } = setup(t);
  write(join(out, 'nl', 'gamedata', 'stale'), 'old');
  assert.equal(await run(out, hotel(), source), 0);
  assert.equal(existsSync(join(out, 'nl', 'gamedata', 'stale')), false);
  assert.equal(read(out, 'gamedata/texts/h1'), `${HOME}/gamedata/furnidata habbopages/navigator`);
  assert.equal(read(out, 'gamedata/hashes'), 'legacy');
  assert.equal(read(out, 'gamedata/habbopages/help/index.html'), 'help habbopages/help/pets');
  assert.equal(read(out, 'gamedata/habbopages/help/pets'), 'pets');
  assert.ok(JSON.parse(readFileSync(join(out, 'index.json'), 'utf8')).nl);
  const versions = JSON.parse(readFileSync(join(out, 'versions.json'), 'utf8'));
  assert.deepEqual(versions.protocols, ['140']);
  assert.deepEqual(readdirSync(out).sort(), ['index.json', 'nl', 'protocols', 'versions.json']);
});

test('a failed or unsafe file list keeps the previous copy and exits 1', async (t) => {
  quiet(t);
  const { out, source } = setup(t);
  write(join(out, 'nl', 'gamedata', 'stale'), 'old');
  writeFileSync(join(out, 'index.json'), JSON.stringify({ nl: 'before' }));
  assert.equal(await run(out, hotel({ '/gamedata/hashes2': 503 }), source), 1);
  assert.equal(read(out, 'gamedata/stale'), 'old');
  assert.equal(JSON.parse(readFileSync(join(out, 'index.json'), 'utf8')).nl, 'before');
  const unsafe = JSON.stringify({ hashes: [{ url: `${SITE}/gamedata/texts`, hash: '../../../../escape' }] });
  assert.equal(await run(out, hotel({ '/gamedata/hashes2': unsafe }), source), 1);
  assert.equal(read(out, 'gamedata/stale'), 'old');
  assert.equal(existsSync(join(out, 'escape')), false);
  assert.equal(await run(out, hotel({ '/gamedata/texts/h1': 500 }), source), 1);
  assert.equal(read(out, 'gamedata/stale'), 'old');
});

test('a failed legacy hashes file keeps its previous copy, or fails the hotel without one', async (t) => {
  quiet(t);
  const { out, source } = setup(t);
  assert.equal(await run(out, hotel({ '/gamedata/hashes': 503 }), source), 1);
  assert.equal(existsSync(join(out, 'nl')), false);
  assert.equal(await run(out, hotel(), source), 0);
  assert.equal(await run(out, hotel({ '/gamedata/hashes': 503, '/gamedata/texts/h1': 'new' }), source), 0);
  assert.equal(read(out, 'gamedata/texts/h1'), 'new');
  assert.equal(read(out, 'gamedata/hashes'), 'legacy');
  assert.equal(await run(out, hotel({ '/gamedata/hashes': undefined }), source), 0);
  assert.equal(existsSync(join(out, 'nl', 'gamedata', 'hashes')), false);
});

test('a failed help page keeps its previous copy and its links are still followed', async (t) => {
  quiet(t);
  const { out, source } = setup(t);
  assert.equal(await run(out, hotel(), source), 0);
  const next = hotel({ '/gamedata/habbopages/help': 503, '/gamedata/habbopages/help/pets': 'pets 2', '/gamedata/habbopages/camera': 503 });
  assert.equal(await run(out, next, source), 0);
  assert.equal(read(out, 'gamedata/habbopages/help/index.html'), 'help habbopages/help/pets');
  assert.equal(read(out, 'gamedata/habbopages/help/pets'), 'pets 2');
  assert.equal(existsSync(join(out, 'nl', 'gamedata', 'habbopages', 'camera')), false);
});

test('protocols are copied whole, deleted files go, and the source is never touched', async (t) => {
  quiet(t);
  const { dir, out, source } = setup(t);
  write(join(out, 'protocols', '139.json'), '{}');
  assert.equal(await run(out, hotel(), source), 0);
  assert.deepEqual(readdirSync(join(out, 'protocols')), ['140.json']);

  const repo = dirname(source);
  assert.equal(await run(repo, hotel(), source), 0);
  const link = join(dir, 'link');
  symlinkSync(repo, link);
  assert.equal(await run(link, hotel(), source), 0);
  assert.deepEqual(readdirSync(source), ['140.json']);
  assert.deepEqual(JSON.parse(readFileSync(join(repo, 'versions.json'), 'utf8')).protocols, ['140']);
});

test('broken index files start over without crashing', async (t) => {
  quiet(t);
  const { out, source } = setup(t);
  mkdirSync(out);
  writeFileSync(join(out, 'index.json'), 'null');
  writeFileSync(join(out, 'versions.json'), '{broken');
  assert.equal(await run(out, hotel(), source), 0);
  assert.ok(JSON.parse(readFileSync(join(out, 'index.json'), 'utf8')).nl);
  assert.ok(console.error.mock.calls.some(({ arguments: [text] }) => /versions\.json: unreadable/.test(text)));
});

test('versions keep previous releases when a hotel cannot be asked', async (t) => {
  quiet(t);
  const { out, source } = setup(t);
  mkdirSync(out);
  writeFileSync(join(out, 'versions.json'), JSON.stringify({ hotels: { nl: '139' }, releases: { 139: '139_x' } }));
  const files = hotel({ '/gamedata/clienturls': JSON.stringify({ 'html-osx': 'https://cdn.test/osx' }) });
  const load = loader({ ...files, 'https://cdn.test/osx': JSON.stringify({ releaseId: '140_y' }) });
  assert.equal(await run(out, files, source, { load }), 0);
  const versions = JSON.parse(readFileSync(join(out, 'versions.json'), 'utf8'));
  assert.deepEqual(versions.hotels, { nl: '140', sandbox: null });
  assert.deepEqual(versions.releases, { 139: '139_x', 140: '140_y' });
});

test('tidy removes leftovers and restores a copy whose swap was cut short', (t) => {
  const { out } = setup(t);
  write(join(out, '.build-nl', 'x'), '');
  write(join(out, '.protocols-new', 'x'), '');
  write(join(out, 'nl.old', 'x'), 'old');
  write(join(out, 'de', 'x'), 'de');
  write(join(out, 'de.old', 'x'), 'stale');
  write(join(out, 'protocols.old', 'x'), '');
  tidy(out);
  assert.deepEqual(readdirSync(out).sort(), ['de', 'nl', 'protocols']);
  assert.equal(readFileSync(join(out, 'nl', 'x'), 'utf8'), 'old');
  assert.equal(readFileSync(join(out, 'de', 'x'), 'utf8'), 'de');
});

test('the script runs through a symlinked path', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'mirror-link-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const link = join(dir, 'mirror.mjs');
  symlinkSync(SCRIPT, link);
  const result = spawnSync(process.execPath, [link, '--out'], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /usage:/);
});

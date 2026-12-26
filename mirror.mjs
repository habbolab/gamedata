import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const USAGE = 'usage: node mirror.mjs --out <dir> [--base <address the copy is served from>] [--hotels com,nl,...]';
const DEFAULTS = { '--out': 'gamedata', '--base': 'https://habbolab.github.io/gamedata', '--hotels': 'com,nl,de,fr,it,es,fi,com.br,com.tr,sandbox' };
const HOTEL = /^[a-z]+(\.[a-z]+)?$/;
const UA = { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0 Safari/537.36' };
const TEXT = /json|text|xml|javascript/;
const URL_PREFIX = '${url.prefix}';
const PAGES = ['navigator', 'camera', 'forums', 'habboclub', 'hcpayday', 'wct_uservars', 'chat/commands', 'help/pets/training', 'builders-club/info', 'builders-club/faq'];
const LINK = /habbopages\/([A-Za-z0-9_\/.-]*[A-Za-z0-9_])/g;
const MAX_PAGES = 400;
const CRAWLERS = 6;
const TRIES = 3;
const TIMEOUT = 30_000;
const RETRY_WAIT = 2000;
const PROTOCOLS = join(dirname(fileURLToPath(import.meta.url)), 'protocols');
const SANDBOX = 'https://sandbox.habbo.com';
const siteOf = (hotel) => (hotel === 'sandbox' ? SANDBOX : `https://www.habbo.${hotel}`);
const LEFTOVER = /^(\.build-[a-z]+|\.protocols-new|[a-z]+\.old)$/;

export const options = (argv) => {
  const values = { ...DEFAULTS };
  for (let i = 0; i < argv.length; i += 2) {
    const [name, value] = [argv[i], argv[i + 1]];
    if (!(name in DEFAULTS)) throw new Error(`unknown option ${name}`);
    if (value === undefined || value.startsWith('--')) throw new Error(`${name} needs a value`);
    values[name] = value;
  }
  const hotels = values['--hotels'].split(',').filter(Boolean);
  const bad = hotels.find((hotel) => !HOTEL.test(hotel));
  if (!hotels.length || bad) throw new Error(`bad hotel ${bad ?? '(none)'}`);
  return { out: resolve(values['--out']), base: values['--base'].replace(/\/$/, ''), hotels };
};

export const code = (hotel) => hotel.split('.').at(-1);

const RETRY_STATUS = new Set([403, 408, 429]);
const retryable = (status) => !status || RETRY_STATUS.has(status) || status >= 500;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

export const get = async (url, { tries = TRIES, timeout = TIMEOUT, wait = RETRY_WAIT } = {}) => {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(timeout) });
      const { status } = res;
      if (res.ok) return { type: res.headers.get('content-type') ?? '', body: Buffer.from(await res.arrayBuffer()) };
      await res.body?.cancel();
      if (!retryable(status) || attempt >= tries) throw Object.assign(new Error(`${url}: HTTP ${status}`), { status });
    } catch (error) {
      if (error.status) throw error;
      if (attempt >= tries) throw new Error(`${url}: ${error.cause?.code ?? error.message}`);
    }
    await sleep(wait * attempt);
  }
};

export const rewrite = (site, home) => (type, body) =>
  TEXT.test(type)
    ? Buffer.from(body.toString('utf8').replaceAll(`${site}/gamedata/`, `${home}/gamedata/`).replaceAll(`${URL_PREFIX}/gamedata/habbopages/`, `${home}/gamedata/habbopages/`))
    : body;

export const validPage = (name) => name.split('/').every((part) => part && part !== '.' && part !== '..');

export const linked = (body) => [...body.toString('utf8').matchAll(LINK)].map((match) => match[1]).filter(validPage);

export const inside = (root, path) => {
  if (path.split(/[\\/]/).some((part) => part === '..')) return null;
  const file = resolve(root, `.${path.startsWith('/') ? '' : '/'}${path}`);
  return file.startsWith(root + sep) ? file : null;
};

export const pagePath = (name, names) => `/gamedata/habbopages/${name}${names.some((other) => other.startsWith(`${name}/`)) ? '/index.html' : ''}`;

export const crawl = (start, fetchPage, { limit = MAX_PAGES, width = CRAWLERS } = {}) => {
  const queue = [...new Set(start.filter(validPage))];
  const seen = new Set(queue);
  const pages = new Map();
  const missed = [];
  let next = 0;
  let active = 0;
  return new Promise((done) => {
    const pump = () => {
      while (active < width && next < queue.length && next < limit) {
        const name = queue[next++];
        active++;
        fetchPage(name)
          .then((body) => {
            if (!body) return;
            pages.set(name, body);
            for (const link of linked(body)) {
              if (seen.has(link)) continue;
              seen.add(link);
              queue.push(link);
            }
          }, () => missed.push(name))
          .finally(() => {
            active--;
            pump();
          });
      }
      if (!active) done({ pages, missed });
    };
    pump();
  });
};

export const swap = (root, build) => {
  const old = `${root}.old`;
  rmSync(old, { recursive: true, force: true });
  if (existsSync(root)) renameSync(root, old);
  try {
    renameSync(build, root);
  } catch (error) {
    if (existsSync(old)) renameSync(old, root);
    throw error;
  }
  rmSync(old, { recursive: true, force: true });
};

const kept = (root, path) => {
  const file = inside(root, path);
  return file && existsSync(file) && statSync(file).isFile() ? readFileSync(file) : null;
};

const sameFolder = (a, b) => {
  const [x, y] = [statSync(a), statSync(b)];
  return x.dev === y.dev && x.ino === y.ino;
};

export const tidy = (out) => {
  for (const name of readdirSync(out).filter((name) => LEFTOVER.test(name))) {
    const path = join(out, name);
    const root = path.slice(0, -'.old'.length);
    if (name.endsWith('.old') && !existsSync(root)) renameSync(path, root);
    else rmSync(path, { recursive: true, force: true });
  }
};

export async function mirror(hotel, { out, base, site = siteOf(hotel), load = get }) {
  const home = `${base}/${code(hotel)}`;
  const root = join(out, code(hotel));
  const build = join(out, `.build-${code(hotel)}`);
  const fix = rewrite(site, home);
  const files = new Map();

  const hashes = await load(`${site}/gamedata/hashes2`);
  for (const entry of JSON.parse(hashes.body.toString('utf8')).hashes) {
    const path = `${new URL(entry.url).pathname}/${entry.hash}`;
    if (!inside(build, path)) throw new Error(`${hotel}: unsafe path ${path}`);
    const { type, body } = await load(`${site}${path}`);
    files.set(path, fix(type, body));
  }
  files.set('/gamedata/hashes2', fix('json', hashes.body));
  const legacy = await load(`${site}/gamedata/hashes`).then(
    (file) => fix('json', file.body),
    (error) => {
      if (error.status === 404) return null;
      const previous = kept(root, '/gamedata/hashes');
      if (!previous) throw error;
      console.error(`${hotel}: ${error.message}, previous copy kept`);
      return previous;
    },
  );
  if (legacy) files.set('/gamedata/hashes', legacy);

  let restored = 0;
  const fetchPage = (name) =>
    load(`${site}/gamedata/habbopages/${name}`).then(
      (page) => page.body,
      (error) => {
        if (error.status === 404) return null;
        const previous = kept(root, `/gamedata/habbopages/${name}`) ?? kept(root, `/gamedata/habbopages/${name}/index.html`);
        if (!previous) throw error;
        restored++;
        return previous;
      },
    );
  const { pages, missed } = await crawl([...PAGES, ...[...files.values()].flatMap(linked)], fetchPage);
  if (restored) console.error(`${hotel}: ${restored} help pages failed, previous copies kept`);
  if (missed.length) console.error(`${hotel}: help pages failed and left out: ${missed.join(', ')}`);
  const names = [...pages.keys()];

  rmSync(build, { recursive: true, force: true });
  try {
    for (const [path, body] of files) {
      const file = inside(build, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, body);
    }
    for (const [name, body] of pages) {
      const path = pagePath(name, names);
      const file = inside(build, path);
      try {
        if (!file) throw Object.assign(new Error(), { code: 'unsafe path' });
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, fix('text', body));
      } catch (error) {
        console.error(`${hotel}: ${path} skipped, ${error.code}`);
      }
    }
    swap(root, build);
  } finally {
    rmSync(build, { recursive: true, force: true });
  }
  return files.size + pages.size;
}

const readJson = (file) => {
  if (!existsSync(file)) return {};
  try {
    const value = JSON.parse(readFileSync(file, 'utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {}
  console.error(`${file}: unreadable, started over`);
  return {};
};

const release = async (site, load) => {
  const urls = JSON.parse((await load(`${site}/gamedata/clienturls`)).body.toString('utf8'));
  const native = JSON.parse((await load(urls['html-osx'] ?? urls['html-windows'])).body.toString('utf8'));
  return native.releaseId;
};

export async function main(argv, { site = siteOf, sandbox = SANDBOX, load = get, protocols: source = PROTOCOLS } = {}) {
  let config;
  try {
    config = options(argv);
  } catch (error) {
    console.error(`${error.message}\n${USAGE}`);
    return 1;
  }
  const { out, hotels } = config;
  mkdirSync(out, { recursive: true });
  tidy(out);

  const done = {};
  const failed = [];
  for (const hotel of hotels) {
    try {
      done[code(hotel)] = await mirror(hotel, { ...config, site: site(hotel), load });
      console.log(`${hotel}: ${done[code(hotel)]} files`);
    } catch (error) {
      failed.push(hotel);
      console.error(`${hotel}: ${error.message}`);
      if (existsSync(join(out, code(hotel)))) console.error(`${hotel}: the previous copy stays`);
    }
  }
  const index = join(out, 'index.json');
  const stamp = new Date().toISOString();
  writeFileSync(index, JSON.stringify({ ...readJson(index), ...Object.fromEntries(Object.keys(done).map((key) => [key, stamp])) }, null, 1) + '\n');

  const sites = new Map([...hotels.map((hotel) => [code(hotel), site(hotel)]), ['sandbox', sandbox]]);
  const releases = {};
  for (const [key, address] of sites) releases[key] = await release(address, load).catch(() => null);

  const published = join(out, 'protocols');
  if (existsSync(source) && !(existsSync(published) && sameFolder(published, source))) {
    const fresh = join(out, '.protocols-new');
    rmSync(fresh, { recursive: true, force: true });
    cpSync(source, fresh, { recursive: true });
    swap(published, fresh);
  }
  const protocols = existsSync(published)
    ? readdirSync(published)
        .filter((file) => /^\d+\.json$/.test(file))
        .map((file) => file.slice(0, -'.json'.length))
        .sort((a, b) => a - b)
    : [];

  const versionsFile = join(out, 'versions.json');
  const previous = readJson(versionsFile);
  const major = (id) => id.split('_')[0];
  const current = Object.fromEntries([...sites.keys()].map((key) => [key, releases[key] ? major(releases[key]) : (previous.hotels?.[key] ?? null)]));
  const named = { ...(previous.releases ?? {}), ...Object.fromEntries(Object.values(releases).filter(Boolean).map((id) => [major(id), id])) };
  writeFileSync(versionsFile, JSON.stringify({ updated: stamp, hotels: current, releases: named, protocols }, null, 1) + '\n');
  console.log(`versions: ${Object.entries(current).map(([key, id]) => `${key} ${id}`).join(', ')}; protocols ${protocols.join(', ') || 'none'}`);

  if (failed.length) console.error(`failed: ${failed.join(', ')}`);
  return failed.length ? 1 : 0;
}

const entry = () => {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};

if (entry()) process.exitCode = await main(process.argv.slice(2));

// Brings hotels/ and versions.json up to date with what the hotels have now.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { code, HERE, inside, nameOf, original, readable, readJson, siteOf } from './files.mjs';

const HOTELS = ['com', 'nl', 'de', 'fr', 'it', 'es', 'fi', 'com.br', 'com.tr', 'sandbox'];
const UA = { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0 Safari/537.36' };
const PAGES = ['navigator', 'camera', 'forums', 'habboclub', 'hcpayday', 'wct_uservars', 'chat/commands', 'help/pets/training', 'builders-club/info', 'builders-club/faq'];
const LINK = /habbopages\/([A-Za-z0-9_\/.-]*[A-Za-z0-9_])/g;
const MAX_PAGES = 400;
const CRAWLERS = 6;
const TRIES = 3;
const TIMEOUT = 30_000;
const RETRY_WAIT = 2000;

const RETRY_STATUS = new Set([403, 408, 429]);
const retryable = (status) => !status || RETRY_STATUS.has(status) || status >= 500;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

export const get = async (url, { tries = TRIES, timeout = TIMEOUT, wait = RETRY_WAIT } = {}) => {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(timeout) });
      const { status } = res;
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      await res.body?.cancel();
      if (!retryable(status) || attempt >= tries) throw Object.assign(new Error(`${url}: HTTP ${status}`), { status });
    } catch (error) {
      if (error.status) throw error;
      if (attempt >= tries) throw new Error(`${url}: ${error.cause?.code ?? error.message}`);
    }
    await sleep(wait * attempt);
  }
};

export const validPage = (name) => name.split('/').every((part) => part && part !== '.' && part !== '..');

export const linked = (body) => [...body.matchAll(LINK)].map((match) => match[1]).filter(validPage);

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

const filesIn = (root) =>
  existsSync(root)
    ? readdirSync(root, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => relative(root, join(entry.parentPath, entry.name)).split(sep).join('/'))
    : [];

const entries = (text) => {
  const { hashes } = JSON.parse(text);
  for (const { url, hash } of hashes)
    if (!/^\w+$/.test(hash) || !/^[\w-]+\.\w+$/.test(nameOf(url))) throw new Error(`unsafe file ${url} ${hash}`);
  return hashes;
};

// Fetches what is new of a hotel, and gives the names of the files that changed. Nothing is written unless the file list
// and every file in it loaded.
export async function mirror(hotel, { root, site = siteOf(hotel), load = get }) {
  const file = (name) => inside(root, name);
  const kept = (name) => (existsSync(file(name)) ? readFileSync(file(name), 'utf8') : null);
  const text = async (path) => (await load(`${site}${path}`)).toString('utf8');
  const next = new Map();

  const list = await text('/gamedata/hashes2');
  const had = kept('hashes2.json');
  const before = new Map((had ? entries(original('hashes2.json', had)) : []).map(({ url, hash }) => [nameOf(url), hash]));
  for (const { url, hash } of entries(list)) {
    const name = nameOf(url);
    const same = before.get(name) === hash ? kept(name) : null;
    next.set(name, same ?? readable(name, await text(`${new URL(url).pathname}/${hash}`)));
  }
  next.set('hashes2.json', readable('hashes2.json', list));
  const legacy = await text('/gamedata/hashes').then(
    (body) => readable('hashes.json', body),
    (error) => {
      if (error.status === 404) return null;
      const previous = kept('hashes.json');
      if (!previous) throw error;
      console.error(`${hotel}: ${error.message}, previous copy kept`);
      return previous;
    },
  );
  if (legacy) next.set('hashes.json', legacy);

  let restored = 0;
  const page = (name) => `pages/${name}.html`;
  const fetchPage = (name) =>
    text(`/gamedata/habbopages/${name}`).catch((error) => {
      if (error.status === 404) return null;
      const previous = kept(page(name));
      if (!previous) throw error;
      restored++;
      return previous;
    });
  const { pages, missed } = await crawl([...PAGES, ...[...next.values()].flatMap(linked)], fetchPage);
  if (restored) console.error(`${hotel}: ${restored} help pages failed, previous copies kept`);
  if (missed.length) console.error(`${hotel}: help pages failed and left out: ${missed.join(', ')}`);
  for (const [name, body] of pages) next.set(page(name), body);

  const gone = filesIn(root).filter((name) => !next.has(name));
  const changed = [...next.keys()].filter((name) => kept(name) !== next.get(name));
  for (const name of gone) rmSync(file(name));
  for (const name of changed) {
    mkdirSync(dirname(file(name)), { recursive: true });
    writeFileSync(file(name), next.get(name));
  }
  return [...changed, ...gone];
}

const release = async (site, load) => {
  const json = async (address) => JSON.parse((await load(address)).toString('utf8'));
  const urls = await json(`${site}/gamedata/clienturls`);
  return (await json(urls['html-osx'] ?? urls['html-windows'])).releaseId;
};

// What a commit says: which hotels, and what of them.
export const summary = (changes, total) => {
  const hotels = Object.keys(changes).filter((hotel) => changes[hotel].length);
  if (!hotels.length) return '';
  const what = (name) => (name.startsWith('pages/') ? 'help pages' : name.replace(/\.\w+$/, ''));
  const names = [...new Set(hotels.flatMap((hotel) => changes[hotel]).map(what))];
  const said = names.filter((name) => !name.startsWith('hashes'));
  return `${hotels.length === total && total > 1 ? 'Every hotel' : hotels.join(', ')}: ${(said.length ? said : names).join(', ')}`;
};

export async function main({ root = HERE, hotels = HOTELS, site = siteOf, load = get } = {}) {
  const changes = {};
  const failed = [];
  for (const hotel of hotels) {
    try {
      changes[code(hotel)] = await mirror(hotel, { root: join(root, 'hotels', code(hotel)), site: site(hotel), load });
      console.log(`${hotel}: ${changes[code(hotel)].join(', ') || 'no change'}`);
    } catch (error) {
      failed.push(hotel);
      console.error(`${hotel}: ${error.message}, the previous copy stays`);
    }
  }

  const file = join(root, 'versions.json');
  const previous = readJson(file);
  const versions = { hotels: { ...previous.hotels }, releases: { ...previous.releases } };
  const updated = [];
  for (const hotel of hotels) {
    const id = await release(site(hotel), load).catch(() => null);
    versions.hotels[code(hotel)] ??= null;
    if (!id) continue;
    const major = id.split('_')[0];
    if (versions.hotels[code(hotel)] !== major || versions.releases[major] !== id) updated.push(`${code(hotel)} ${major}`);
    versions.hotels[code(hotel)] = major;
    versions.releases[major] = id;
  }
  writeFileSync(file, `${JSON.stringify(versions, null, 1)}\n`);

  const said = [summary(changes, hotels.length), updated.length && `Habbo version: ${updated.join(', ')}`].filter(Boolean);
  if (said.length && process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `message=${said.join('; ')}\n`);
  if (failed.length) console.error(`failed: ${failed.join(', ')}`);
  return failed.length ? 1 : 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const asked = process.argv.slice(2);
  const unknown = asked.find((hotel) => !HOTELS.includes(hotel));
  if (unknown) console.error(`there is no hotel ${unknown}`);
  process.exitCode = unknown ? 1 : await main({ hotels: asked.length ? asked : HOTELS });
}

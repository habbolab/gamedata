import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const args = process.argv.slice(2);
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const OUT = resolve(option('--out', 'gamedata'));
const BASE = option('--base', 'https://habbolab.github.io/gamedata').replace(/\/$/, '');
const HOTELS = option('--hotels', 'com,nl,de,fr,it,es,fi,com.br,com.tr').split(',');
const UA = { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0 Safari/537.36' };
const TEXT = /json|text|xml|javascript/;
const PAGES = ['navigator', 'camera', 'forums', 'habboclub', 'hcpayday', 'wct_uservars', 'chat/commands', 'help/pets/training', 'builders-club/info', 'builders-club/faq'];
const LINK = /habbopages\/([A-Za-z0-9_\/.-]*[A-Za-z0-9_])/g;
const MAX_PAGES = 400;

const code = (hotel) => hotel.split('.').at(-1);
const get = async (url, tries = 3) => {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { headers: UA });
    if (res.ok) return { type: res.headers.get('content-type') ?? '', body: Buffer.from(await res.arrayBuffer()) };
    if (attempt >= tries) throw new Error(`${url}: HTTP ${res.status}`);
    await new Promise((done) => setTimeout(done, 2000 * attempt));
  }
};

async function mirror(hotel) {
  const site = `https://www.habbo.${hotel}`;
  const home = `${BASE}/${code(hotel)}`;
  const root = join(OUT, code(hotel));
  const files = new Map();
  const put = (path, body) => files.set(path, body);
  const rewrite = (type, body) =>
    TEXT.test(type) ? Buffer.from(body.toString('utf8').replaceAll(`${site}/gamedata/`, `${home}/gamedata/`).replaceAll('${url.prefix}/gamedata/habbopages/', `${home}/gamedata/habbopages/`)) : body;
  const linked = (body) => [...body.toString('utf8').matchAll(LINK)].map((match) => match[1]);

  const hashes = await get(`${site}/gamedata/hashes2`);
  const list = JSON.parse(hashes.body.toString('utf8')).hashes;
  for (const entry of list) {
    const path = `${new URL(entry.url).pathname}/${entry.hash}`;
    const { type, body } = await get(`${site}${path}`);
    put(path, rewrite(type, body));
  }
  put('/gamedata/hashes2', rewrite('json', hashes.body));
  const legacy = await get(`${site}/gamedata/hashes`).catch(() => null);
  if (legacy) put('/gamedata/hashes', rewrite('json', legacy.body));

  const queue = [...new Set([...PAGES, ...[...files.values()].flatMap(linked)])];
  const seen = new Set(queue);
  const pages = new Map();
  let next = 0;
  const worker = async () => {
    while (next < queue.length && next < MAX_PAGES) {
      const name = queue[next++];
      const page = await get(`${site}/gamedata/habbopages/${name}`, 1).catch(() => null);
      if (!page) continue;
      pages.set(name, rewrite('text', page.body));
      for (const link of linked(page.body)) if (!seen.has(link) && seen.add(link)) queue.push(link);
    }
  };
  for (let round = 0; next < queue.length && next < MAX_PAGES && round < 10; round++) await Promise.all(Array.from({ length: 6 }, worker));
  const names = [...pages.keys()];
  for (const [name, body] of pages) put(`/gamedata/habbopages/${name}${names.some((other) => other.startsWith(`${name}/`)) ? '/index.html' : ''}`, body);

  rmSync(root, { recursive: true, force: true });
  for (const [path, body] of files) {
    try {
      const file = join(root, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, body);
    } catch (error) {
      console.error(`${hotel}: ${path} skipped, ${error.code}`);
    }
  }
  return files.size;
}

const done = {};
for (const hotel of HOTELS) {
  try {
    done[code(hotel)] = await mirror(hotel);
    console.log(`${hotel}: ${done[code(hotel)]} files`);
  } catch (error) {
    console.error(`${hotel}: ${error.message}`);
    if (existsSync(join(OUT, code(hotel)))) console.error(`${hotel}: the previous copy stays`);
  }
}
const index = join(OUT, 'index.json');
const before = existsSync(index) ? JSON.parse(readFileSync(index, 'utf8')) : {};
writeFileSync(index, JSON.stringify({ ...before, ...Object.fromEntries(Object.keys(done).map((k) => [k, new Date().toISOString()])) }, null, 1) + '\n');

const release = async (site) => {
  const urls = JSON.parse((await get(`${site}/gamedata/clienturls`)).body.toString('utf8'));
  const native = JSON.parse((await get(urls['html-osx'] ?? urls['html-windows'])).body.toString('utf8'));
  return native.releaseId;
};
const sites = [...HOTELS.map((hotel) => [code(hotel), `https://www.habbo.${hotel}`]), ['sandbox', 'https://sandbox.habbo.com']];
const releases = {};
for (const [key, site] of sites) releases[key] = await release(site).catch(() => null);
if (existsSync('protocols')) cpSync('protocols', join(OUT, 'protocols'), { recursive: true });
const protocols = existsSync(join(OUT, 'protocols')) ? readdirSync(join(OUT, 'protocols')).filter((f) => /^\d+\.json$/.test(f)).map((f) => f.slice(0, -5)).sort((a, b) => a - b) : [];
const versionsFile = join(OUT, 'versions.json');
const previous = existsSync(versionsFile) ? JSON.parse(readFileSync(versionsFile, 'utf8')) : {};
const hotels = Object.fromEntries(sites.map(([key]) => [key, releases[key]?.split('_')[0] ?? previous.hotels?.[key] ?? null]));
const named = { ...(previous.releases ?? {}), ...Object.fromEntries(Object.values(releases).filter(Boolean).map((id) => [id.split('_')[0], id])) };
writeFileSync(versionsFile, JSON.stringify({ updated: new Date().toISOString(), hotels, releases: named, protocols }, null, 1) + '\n');
console.log(`versions: ${Object.entries(hotels).map(([k, v]) => `${k} ${v}`).join(', ')}; protocols ${protocols.join(', ') || 'none'}`);
if (!Object.keys(done).length) process.exit(1);

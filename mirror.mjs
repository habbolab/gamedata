import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const args = process.argv.slice(2);
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const OUT = resolve(option('--out', 'gamedata'));
const BASE = option('--base', 'https://habbolab.github.io/gamedata').replace(/\/$/, '');
const HOTELS = option('--hotels', 'com,nl,de,fr,it,es,fi,com.br,com.tr').split(',');
const UA = { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0 Safari/537.36' };
const TEXT = /json|text|xml|javascript/;

const code = (hotel) => hotel.split('.').at(-1);
const get = async (url) => {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { headers: UA });
    if (res.ok) return { type: res.headers.get('content-type') ?? '', body: Buffer.from(await res.arrayBuffer()) };
    if (attempt === 3) throw new Error(`${url}: HTTP ${res.status}`);
    await new Promise((done) => setTimeout(done, 2000 * attempt));
  }
};

async function mirror(hotel) {
  const site = `https://www.habbo.${hotel}`;
  const home = `${BASE}/${code(hotel)}`;
  const root = join(OUT, code(hotel));
  const files = new Map();
  const put = (path, body) => files.set(path, body);
  const rewrite = (type, body) => (TEXT.test(type) ? Buffer.from(body.toString('utf8').replaceAll(`${site}/gamedata/`, `${home}/gamedata/`)) : body);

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

  rmSync(root, { recursive: true, force: true });
  for (const [path, body] of files) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body);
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
if (!Object.keys(done).length) process.exit(1);

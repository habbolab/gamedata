// Makes the website out of hotels/, versions.json and protocols/, with every file as the hotel gives it and at the path
// the hotel has it.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { HERE, inside, nameOf, original, readJson } from './files.mjs';

const BASE = 'https://habbolab.github.io/gamedata';
const PREFIX = '${url.prefix}';

// Addresses of the gamedata become those of this copy; other addresses of the hotel stay as they are.
export const rewrite = (text, site, home) =>
  text.replaceAll(`${site}/gamedata/`, `${home}/gamedata/`).replaceAll(`${PREFIX}/gamedata/habbopages/`, `${home}/gamedata/habbopages/`);

// A page can have pages under it, and a file can not be a folder as well.
export const pagePath = (name, names) => `gamedata/habbopages/${name}${names.some((other) => other.startsWith(`${name}/`)) ? '/index.html' : ''}`;

function buildHotel(from, to, home) {
  const read = (name) => original(name, readFileSync(join(from, name), 'utf8'));
  const list = read('hashes2.json');
  const { hashes } = JSON.parse(list);
  const site = new URL(hashes[0].url).origin;
  const write = (path, text) => {
    const file = inside(to, path);
    if (!file) throw new Error(`unsafe path ${path}`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, rewrite(text, site, home));
  };
  for (const { url, hash } of hashes) write(`${new URL(url).pathname}/${hash}`, read(nameOf(url)));
  write('gamedata/hashes2', list);
  if (existsSync(join(from, 'hashes.json'))) write('gamedata/hashes', read('hashes.json'));
  const pages = join(from, 'pages');
  const names = (existsSync(pages) ? readdirSync(pages, { recursive: true }) : [])
    .filter((name) => name.endsWith('.html'))
    .map((name) => name.slice(0, -'.html'.length).split(sep).join('/'));
  for (const name of names) write(pagePath(name, names), readFileSync(join(pages, `${name}.html`), 'utf8'));
}

export function build({ root = HERE, out, base = BASE, commit = '' }) {
  const target = resolve(out);
  rmSync(target, { recursive: true, force: true });
  const hotels = readdirSync(join(root, 'hotels'));
  for (const hotel of hotels) buildHotel(join(root, 'hotels', hotel), join(target, hotel), `${base}/${hotel}`);
  cpSync(join(root, 'protocols'), join(target, 'protocols'), { recursive: true });

  const updated = new Date().toISOString();
  const protocols = readdirSync(join(root, 'protocols'))
    .filter((file) => /^\d+\.json$/.test(file))
    .map((file) => file.slice(0, -'.json'.length))
    .sort((a, b) => a - b);
  const json = (name, value) => writeFileSync(join(target, name), `${JSON.stringify(value, null, 1)}\n`);
  json('versions.json', { updated, ...readJson(join(root, 'versions.json')), protocols });
  json('index.json', Object.fromEntries(hotels.map((hotel) => [hotel, updated])));
  writeFileSync(join(target, 'commit.txt'), `${commit}\n`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const text = { type: 'string' };
  const { values } = parseArgs({ options: { out: { ...text, default: 'site' }, base: text, commit: text } });
  build({ ...values, base: values.base?.replace(/\/$/, '') });
}

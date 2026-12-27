// How a hotel's gamedata is kept in hotels/, and back. The big files are one line at the hotel; here every item in them
// has its own line, so a commit shows what changed.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = dirname(fileURLToPath(import.meta.url));
const SANDBOX = 'https://sandbox.habbo.com';
const ITEM = /"(?:[^"\\]|\\.)*"|[[,]\{/g;
const ELEMENT = /<(?:palette|color|settype|set)[ >]/g;
const ADDED = /\n(?=<(?:palette|color|settype|set)[ >])/g;

export const siteOf = (hotel) => (hotel === 'sandbox' ? SANDBOX : `https://www.habbo.${hotel}`);
export const code = (hotel) => hotel.split('.').at(-1);

// The last part of an address, as furnidata_json, to the name of its file.
export const nameOf = (address) => {
  const name = new URL(address).pathname.split('/').at(-1);
  if (name.endsWith('_json')) return `${name.slice(0, -'_json'.length)}.json`;
  return name === 'figuredata' ? `${name}.xml` : `${name}.txt`;
};

export const readable = (name, text) => {
  if (name.endsWith('.json')) return text.replace(ITEM, (found) => (found[0] === '"' ? found : `${found[0]}\n{`));
  return name.endsWith('.xml') ? text.replace(ELEMENT, '\n$&') : text;
};

export const original = (name, text) => {
  if (name.endsWith('.json')) return text.replaceAll('\n', '');
  return name.endsWith('.xml') ? text.replace(ADDED, '') : text;
};

// A path in a folder, or null when it points out of it.
export const inside = (root, path) => {
  if (path.split(/[\\/]/).includes('..')) return null;
  const file = resolve(root, `./${path}`);
  return file.startsWith(root + sep) ? file : null;
};

export const readJson = (file) => {
  if (!existsSync(file)) return {};
  try {
    const value = JSON.parse(readFileSync(file, 'utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {}
  console.error(`${file}: unreadable, started over`);
  return {};
};

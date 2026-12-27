import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { inside, nameOf, original, readable } from '../files.mjs';

const SITE = 'https://www.habbo.nl/gamedata';

test('a file is named after its address', () => {
  assert.equal(nameOf(`${SITE}/furnidata_json`), 'furnidata.json');
  assert.equal(nameOf(`${SITE}/figuredata`), 'figuredata.xml');
  assert.equal(nameOf(`${SITE}/external_flash_texts`), 'external_flash_texts.txt');
});

test('every item gets its own line, and the file of the hotel comes back exactly', () => {
  const json = '{"furnitype":[{"id":1,"color":["#fff","#000"],"name":"a, \\"[{\\" b"},{"id":2,"name":",{"}]}';
  assert.equal(readable('a.json', json), '{"furnitype":[\n{"id":1,"color":["#fff","#000"],"name":"a, \\"[{\\" b"},\n{"id":2,"name":",{"}]}');
  const xml = '<?xml version="1.0"?>\n<figuredata><colors><palette id="1"><color id="14">F5DA88</color></palette></colors><sets><set id="1"/></sets></figuredata>\n';
  assert.equal(readable('a.xml', xml).split('\n').length, xml.split('\n').length + 3);
  for (const [name, text] of [['a.json', json], ['a.xml', xml], ['a.txt', 'a=1\nb=[{']]) assert.equal(original(name, readable(name, text)), text);
});

test('inside keeps paths in their folder', () => {
  const root = resolve(tmpdir(), 'hotel');
  assert.ok(inside(root, '/gamedata/x').startsWith(root + sep));
  for (const path of ['../x', 'a/../../x', 'a\\..\\x', '', '/']) assert.equal(inside(root, path), null);
});

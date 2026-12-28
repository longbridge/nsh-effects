import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { photosIn, problems } from '../scripts/catalog.ts';

let root: string;
const put = (path: string, content: string | object) => {
  const file = join(root, path);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
};
const effect = {
  name: 'A', description: 'It moves.', goodFor: 'Good for tests.', use: 'product', category: 'Input', techniques: ['Drag'],
  stage: 'phone', platforms: ['Web'], credit: { kind: 'inspired', title: 'Work', creator: 'Someone', url: 'https://example.com/work' },
};
const source = '// Inspired by Work by Someone: https://example.com/work\nimport { mount } from "nsh";\nconst photo = "/effects/photos/shore-small.webp";\n';
const photo = { of: [{ photographer: 'Someone', page: 'https://example.com/shore', licence: 'CC0' }] };

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'nsh-effects-'));
  put('order.json', ['a']);
  put('effects/a/effect.json', effect);
  put('effects/a/App.tsx', source);
  put('effects/a/prompt.md', 'Build a square that moves.\n\n## Scene\n- A square.\n');
  for (const file of ['still.webp', 'loop.mp4', 'stage.webp']) put(`effects/a/${file}`, 'x');
  put('photos/photos.json', { shore: photo });
  for (const file of ['shore.webp', 'shore-small.webp']) put(`photos/${file}`, 'x');
});
afterEach(() => rmSync(root, { recursive: true }));

test('a complete catalog has no problems', () => {
  expect(problems(root)).toEqual([]);
});

test('every effect is in the order, once', () => {
  put('order.json', ['a', 'b']);
  expect(problems(root)).toEqual(['order.json: has to list every effect once (b)']);
  put('order.json', ['a', 'a']);
  expect(problems(root)).toEqual(['order.json: has to list every effect once (one is there twice)']);
});

test('the reach of the square picture is a number, and comes with that picture', () => {
  put('effects/a/effect.json', { ...effect, stage: 'wide', squareTo: 1.5 });
  for (const file of ['stage.webp', 'stage-tall.webp']) put(`effects/a/${file}`, 'x');
  const wrong = ['effects/a: squareTo is a number over 1.2, up to 2, and comes with stage-square.webp'];
  expect(problems(root)).toEqual(wrong);
  put('effects/a/stage-square.webp', 'x');
  expect(problems(root)).toEqual([]);
  put('effects/a/effect.json', { ...effect, stage: 'wide', squareTo: 'far' });
  expect(problems(root)).toEqual(wrong);
});

test('a wide effect has both pictures of its stage or none', () => {
  put('effects/a/effect.json', { ...effect, stage: 'wide' });
  expect(problems(root)).toEqual(['effects/a: stage.webp and stage-tall.webp come together']);
  put('effects/a/stage-square.webp', 'x');
  put('effects/a/stage-flat.webp', 'x');
  expect(problems(root)).toEqual(['effects/a: stage.webp and stage-tall.webp come together', ...['square', 'flat'].map((shape) => `effects/a: stage-${shape}.webp comes with stage.webp and stage-tall.webp`)]);
  put('effects/a/stage-tall.webp', 'x');
  expect(problems(root)).toEqual([]);
  put('effects/a/effect.json', effect);
  expect(problems(root)).toEqual(['effects/a: only stage.webp is for a phone effect']);
});

test('a picture of a set names the set and its page', () => {
  put('photos/photos.json', { shore: { of: [{ ...photo.of[0], set: { name: 'Shores', page: 'https://example.com/shores' } }] } });
  expect(problems(root)).toEqual([]);
  put('photos/photos.json', { shore: { of: [{ ...photo.of[0], set: { name: 'Shores', page: 'example.com' } }] } });
  expect(problems(root)).toEqual(['photos/shore: a set has a name and a page']);
});

test("a source names the work it goes back to and needs only nsh", () => {
  put('effects/a/App.tsx', 'import { x } from "left-pad";\nconst photo = "/effects/photos/shore.webp";\n');
  expect(problems(root)).toEqual([
    'effects/a: App.tsx does not name "Work by Someone: https://example.com/work"',
    'effects/a: imports left-pad: an effect is one file that needs only nsh and nsh/base',
  ]);
});

test('a showpiece has no category, a phone effect has its screen, a file its size', () => {
  put('effects/a/effect.json', { ...effect, use: 'showpiece' });
  rmSync(join(root, 'effects/a/stage.webp'));
  put('effects/a/still.webp', 'x'.repeat(160_001));
  put('effects/a/notes.txt', 'x');
  expect(problems(root).map((line) => line.replace(/ of .*/, ''))).toEqual([
    'effects/a: notes.txt does not belong here',
    'effects/a: still.webp is over 160 kB',
    'effects/a: a product has one category',
    'effects/a: stage.webp is missing',
  ]);
});

test('an effect has a prompt, which begins with what to build', () => {
  put('effects/a/prompt.md', '# A\n\nIt moves.\n');
  expect(problems(root)).toEqual(['effects/a: prompt.md begins with one line, "Build …", and then a heading']);
  rmSync(join(root, 'effects/a/prompt.md'));
  expect(problems(root)).toEqual(['effects/a: prompt.md is missing']);
});

test('a photograph is credited, shown and complete', () => {
  put('photos/photos.json', { shore: { of: [{ photographer: '', page: 'x', licence: 'CC0' }], changes: '' }, hills: photo });
  put('photos/stray.webp', 'x');
  expect(problems(root)).toEqual([
    'photos/shore: changes says what was done to the picture',
    'photos/shore: a photograph has a photographer, a page and a licence',
    'photos/hills: hills.webp is missing',
    'photos/hills: hills-small.webp is missing',
    'photos/hills: no effect shows it',
    'photos/stray.webp: is not in photos.json',
  ]);
  expect(photosIn("'/effects/photos/a.webp' \"/effects/photos/a-small.webp\" '/effects/photos/b-small.webp'")).toEqual(['a', 'b']);
});

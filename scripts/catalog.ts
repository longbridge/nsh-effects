// The catalog's rules, shared by `validate.ts` and the tests.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const CATEGORIES = ['Input', 'Menus & search', 'Lists & sheets', 'Data', 'Cards'];
export const TECHNIQUES = ['Drag', 'Spring', 'Shader', '3D', 'Text', 'Layout'];
export const PLATFORMS = ['iOS', 'Android', 'macOS', 'Windows', 'Linux', 'Web'];
/** The files of an effect's folder and the most bytes each may take. */
export const FILES: Record<string, number> = {
  'App.tsx': 250_000,
  'effect.json': 4_000,
  'prompt.md': 4_000,
  'still.webp': 160_000,
  'loop.mp4': 1_500_000,
  'stage.webp': 120_000,
  'stage-tall.webp': 120_000,
  'stage-square.webp': 120_000,
  'stage-short.webp': 120_000,
  'stage-flat.webp': 120_000,
};
const PHOTO_BYTES = 450_000;
const FIELDS = ['name', 'description', 'goodFor', 'use', 'category', 'techniques', 'stage', 'platforms', 'credit', 'since', 'squareTo'];
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const folders = (path: string) => readdirSync(path).filter((name) => !name.startsWith('.')).sort();
const text = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '' && value === value.trim();
const link = (value: unknown) => text(value) && /^https:\/\/\S+$/.test(value);
const within = (list: unknown, known: string[]) =>
  Array.isArray(list) && list.length > 0 && new Set(list).size === list.length && list.every((item) => known.includes(item));

/** The photographs an effect's source shows, by name. */
export const photosIn = (source: string) =>
  [...new Set([...source.matchAll(/["']\/effects\/photos\/([a-z0-9-]+)\.webp["']/g)].map(([, name]) => name.replace(/-small$/, '')))];

/** What is wrong with the catalog at `root`, one line each. */
export function problems(root: string): string[] {
  const found: string[] = [];
  const ids = folders(join(root, 'effects'));
  const order = json(join(root, 'order.json'));
  const photos: Record<string, any> = json(join(root, 'photos/photos.json'));
  if (JSON.stringify([...order].sort()) !== JSON.stringify(ids)) {
    const both = [...order.filter((id: string) => !ids.includes(id)), ...ids.filter((id) => !order.includes(id))];
    found.push(`order.json: has to list every effect once (${both.join(', ') || 'one is there twice'})`);
  }
  const used = new Set<string>();
  for (const id of ids) {
    const bad = (line: string) => found.push(`effects/${id}: ${line}`);
    const dir = join(root, 'effects', id);
    if (!ID.test(id)) bad('the folder is not in lowercase kebab case');
    for (const file of folders(dir)) {
      if (!Object.hasOwn(FILES, file)) bad(`${file} does not belong here`);
      else if (statSync(join(dir, file)).size > FILES[file]) bad(`${file} is over ${FILES[file] / 1000} kB`);
    }
    const missing = ['App.tsx', 'effect.json', 'prompt.md', 'still.webp', 'loop.mp4'].filter((file) => !existsSync(join(dir, file)));
    for (const file of missing) bad(`${file} is missing`);
    if (missing.includes('App.tsx') || missing.includes('effect.json')) continue;

    if (!missing.includes('prompt.md') && !/^Build .+\.\n\n## /.test(readFileSync(join(dir, 'prompt.md'), 'utf8'))) bad('prompt.md begins with one line, "Build …", and then a heading');
    const effect = json(join(dir, 'effect.json'));
    const source = readFileSync(join(dir, 'App.tsx'), 'utf8');
    for (const field of Object.keys(effect)) if (!FIELDS.includes(field)) bad(`unknown field ${field}`);
    for (const field of ['name', 'description', 'goodFor']) if (!text(effect[field])) bad(`${field} is missing`);
    if (!['product', 'showpiece'].includes(effect.use)) bad('use is product or showpiece');
    if (effect.use === 'product' ? !CATEGORIES.includes(effect.category) : effect.category !== undefined) bad(`a product has one category of ${CATEGORIES.join(', ')}; a showpiece has none`);
    if (!within(effect.techniques, TECHNIQUES)) bad(`techniques are of ${TECHNIQUES.join(', ')}`);
    if (!within(effect.platforms, PLATFORMS)) bad(`platforms are of ${PLATFORMS.join(', ')}`);
    if (!['phone', 'wide'].includes(effect.stage)) bad('stage is phone or wide');
    if (effect.stage === 'phone' && !existsSync(join(dir, 'stage.webp'))) bad('stage.webp is missing');
    const tall = existsSync(join(dir, 'stage-tall.webp'));
    const others = ['stage-square.webp', 'stage-short.webp', 'stage-flat.webp'].filter((file) => existsSync(join(dir, file)));
    if (effect.stage === 'phone' && (tall || others.length > 0)) bad('only stage.webp is for a phone effect');
    if (effect.stage === 'wide' && tall !== existsSync(join(dir, 'stage.webp'))) bad('stage.webp and stage-tall.webp come together');
    if (effect.stage === 'wide' && !tall) for (const file of others) bad(`${file} comes with stage.webp and stage-tall.webp`);
    const { squareTo } = effect;
    if (squareTo !== undefined && !(squareTo > 1.2 && squareTo <= 2 && others.includes('stage-square.webp'))) bad('squareTo is a number over 1.2, up to 2, and comes with stage-square.webp');
    if (effect.since !== undefined && !/^\d+\.\d+\.\d+$/.test(effect.since)) bad('since is a version of Native Shell, as 0.12.0');

    const { credit } = effect;
    if (credit?.kind === 'inspired') {
      for (const { title, creator, url } of [credit, ...(credit.also ?? [])]) {
        if (!text(title) || !text(creator) || !link(url)) bad('a credit has a title, a creator and an https url');
        else if (!source.includes(`${title} by ${creator}: ${url}`)) bad(`App.tsx does not name "${title} by ${creator}: ${url}"`);
      }
    } else if (credit?.kind !== 'own') bad('credit.kind is own or inspired');

    for (const [, from] of source.matchAll(/^import [^;]*? from ["']([^"']+)["']/gm)) if (from !== 'nsh' && from !== 'nsh/base') bad(`imports ${from}: an effect is one file that needs only nsh and nsh/base`);
    for (const name of photosIn(source)) {
      used.add(name);
      if (!photos[name]) bad(`shows the photograph ${name}, which photos/photos.json does not have`);
    }
  }
  for (const [name, photo] of Object.entries(photos)) {
    const bad = (line: string) => found.push(`photos/${name}: ${line}`);
    for (const file of [`${name}.webp`, `${name}-small.webp`]) {
      const path = join(root, 'photos', file);
      if (!existsSync(path)) bad(`${file} is missing`);
      else if (statSync(path).size > PHOTO_BYTES) bad(`${file} is over ${PHOTO_BYTES / 1000} kB`);
    }
    if (!used.has(name)) bad('no effect shows it');
    if (photo.changes !== undefined && !text(photo.changes)) bad('changes says what was done to the picture');
    if (!Array.isArray(photo.of) || photo.of.length === 0) bad('of lists the photographs it is made from');
    for (const { photographer, page, licence, set } of photo.of ?? []) {
      if (!text(photographer) || !link(page) || !text(licence)) bad('a photograph has a photographer, a page and a licence');
      if (set !== undefined && (!text(set?.name) || !link(set.page))) bad('a set has a name and a page');
    }
  }
  for (const file of folders(join(root, 'photos'))) {
    if (file !== 'photos.json' && !photos[file.replace(/(-small)?\.webp$/, '')]) found.push(`photos/${file}: is not in photos.json`);
  }
  return found;
}

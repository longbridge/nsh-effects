import { join } from 'node:path';
import { problems } from './catalog.ts';

const found = problems(join(import.meta.dir, '..'));
for (const line of found) console.error(line);
if (found.length > 0) process.exit(1);
console.log('The catalog is in order.');

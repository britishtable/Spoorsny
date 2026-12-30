/** Says whether the committed views may be published. The deploy should run this before it builds. */
import { readFileSync } from 'node:fs';
import type { Content } from '../src/content/types';
const c = JSON.parse(readFileSync(new URL('../src/content/views.json', import.meta.url), 'utf8')) as Content;
if (c.sample) {
  console.error('These are sample views of made-up land. Make the real ones first: npm run heights && npm run views');
  process.exit(1);
}
console.log(`${c.views.length} views of real ground in ${c.regions.length} regions.`);

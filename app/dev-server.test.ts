// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { loadConfigFromFile } from 'vite';
import { expect, it } from 'vitest';

// The browser tests run on a build, which reads any file; `npm run dev` refuses one outside its list,
// and then every page is an error.
it('npm run dev may serve every file of static/ that the app imports', async () => {
  const src = resolve(process.cwd(), 'src');
  const imported = new Set(
    readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.(ts|svelte)$/.test(f) && !/\.test\.ts$/.test(f))
      .flatMap((f) =>
        [...readFileSync(join(src, f), 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"]((?:\.\.\/)+static\/[^'"?]+)/g)].map((m) => resolve(src, dirname(f), m[1]))
      )
  );
  expect(imported.size).toBeGreaterThan(0);
  const loaded = await loadConfigFromFile({ command: 'serve', mode: 'development' }, 'vite.config.ts');
  const allowed = (loaded!.config.server?.fs?.allow ?? []).map((p) => resolve(process.cwd(), p));
  expect([...imported].filter((f) => !allowed.includes(f))).toEqual([]);
});

/**
 * Guide pages that describe more than one route, split into one record each
 * before transform, as listed in data/route-splits.json.
 */
import type { RawDataset } from './transform';

export type RouteSplits = {
  splits: { from: string; into: { slug: string; title: string; sections: string[]; grade?: string }[] }[];
};

/** A page can head one route's prose inside another's section: each wanted "Name:" line starts a section. */
function withInlineSections(sections: Record<string, string>, wanted: Set<string>): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, text] of Object.entries(sections)) {
    let name = key;
    let lines: string[] = [];
    for (const line of text.split('\n')) {
      const heading = line.trim().replace(/:$/, '');
      if (line.trim().endsWith(':') && wanted.has(heading) && !(heading in sections)) {
        out.set(name, lines.join('\n'));
        name = heading;
        lines = [];
      } else lines.push(line);
    }
    out.set(name, lines.join('\n'));
  }
  return out;
}

export function applySplits(raw: RawDataset, splits: RouteSplits): RawDataset {
  const routes = raw.routes.flatMap((r) => {
    const split = splits.splits.find((s) => s.from === r.slug);
    if (!split) return [r];
    const found = withInlineSections(r.sections, new Set(split.into.flatMap((p) => p.sections)));
    return split.into.map((part) => {
      const sections = Object.fromEntries(
        part.sections.map((name) => {
          const text = found.get(name);
          if (text === undefined) throw new Error(`route split of ${r.slug}: no section "${name}"`);
          return [name, text];
        })
      );
      return {
        ...r,
        slug: part.slug,
        title: part.title,
        grade: part.grade ?? r.grade,
        sections,
        description: Object.entries(sections).map(([name, text]) => `${name}:\n${text}`).join('\n')
      };
    });
  });
  return { ...raw, routes };
}

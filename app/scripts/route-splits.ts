/**
 * Guide pages that describe more than one route, split into one record each
 * before transform, as listed in data/route-splits.json.
 */
import type { RawDataset } from './transform';

export type RouteSplits = {
  splits: { from: string; into: SplitPart[] }[];
};

/**
 * One route's part of a page. `edits` rewrite text that speaks of both routes
 * ("These two routes", "Both routes") so the part reads as one route; each
 * `from` must be on the page, so a changed source fails the build instead of
 * silently keeping the old wording.
 */
export type SplitPart = {
  slug: string;
  title: string;
  sections: string[];
  grade?: string;
  edits?: Record<string, { from: string; to: string }[]>;
};

function edited(slug: string, name: string, text: string, edits: { from: string; to: string }[] = []): string {
  return edits.reduce((t, { from, to }) => {
    if (!t.includes(from)) throw new Error(`route split ${slug}, section "${name}": edit text not on the page: "${from}"`);
    return t.replace(from, to);
  }, text).trim();
}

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
      for (const name of Object.keys(part.edits ?? {}))
        if (!part.sections.includes(name)) throw new Error(`route split ${part.slug}: edits name section "${name}" it does not keep`);
      const sections = Object.fromEntries(
        part.sections.map((name) => {
          const text = found.get(name);
          if (text === undefined) throw new Error(`route split of ${r.slug}: no section "${name}"`);
          return [name, edited(part.slug, name, text, part.edits?.[name])];
        })
      );
      return {
        ...r,
        slug: part.slug,
        title: part.title,
        grade: part.grade ?? r.grade,
        adaptedFrom: r.title,
        sections,
        description: Object.entries(sections).map(([name, text]) => `${name}:\n${text}`).join('\n')
      };
    });
  });
  return { ...raw, routes };
}

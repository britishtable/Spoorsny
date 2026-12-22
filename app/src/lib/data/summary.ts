/**
 * The few lines the overview beside the map gives of a route. The overview is for deciding
 * whether to open the route, so it says what the route is: its overview if the write-up has
 * one, else its description, else the first thing written that is not where to park. Where it
 * starts is the last resort. The whole write-up is the route page's.
 */
export function routeSummary(sections: Record<string, string>): string | null {
  const written = Object.entries(sections)
    .map(([heading, text]) => [heading.trim().toLowerCase(), text.trim()] as const)
    .filter(([, text]) => text !== '');
  const under = (name: string) => written.find(([heading]) => heading === name)?.[1];
  return (
    under('overview') ??
    under('route description') ??
    written.find(([heading]) => heading !== 'location')?.[1] ??
    written[0]?.[1] ??
    null
  );
}

/** A guide route whose page in the guide has no text at all: its page says so, rather than look broken. */
export function noWriteUp(route: { source: string; sections: Record<string, string> }): boolean {
  return route.source === 'mountain-meanders' && Object.values(route.sections).every((t) => t.trim() === '');
}

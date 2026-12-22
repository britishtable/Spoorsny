/**
 * Whether a purpose has anything to show in the open region: something to list, or the region's
 * overview of it. Null while its count is still loading. A purpose with neither is not offered:
 * choosing it would open an empty page.
 */
export function purposeOpen(count: number | undefined, hasOverview: boolean): boolean | null {
  if (count === undefined) return null;
  return count > 0 || hasOverview;
}

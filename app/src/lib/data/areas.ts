/** "atlantic-west" -> "Atlantic West": a route's area path, for a crumb. */
export function humanizeArea(segment: string): string {
  // The guide's own slug for an area of two names puts a double dash between them.
  return segment
    .split('--')
    .map((part) => part.split('-').map((w) => (w === 'kzn' ? 'KZN' : w ? w[0].toUpperCase() + w.slice(1) : w)).join(' '))
    .join(' – ');
}

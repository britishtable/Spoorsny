/**
 * Landmarks drawn as an icon for their kind: a white glyph on a disc in the kind's own colour,
 * so colour still groups kinds at a glance and the glyph says which is which.
 *
 * Images, not glyphs: the one map font (Open Sans Regular) has no symbols. They are drawn on a
 * canvas when the map first asks for one (its missing-image resolver), so a style swap needs nothing.
 */

export const ICON_PREFIX = 'lm-';

/** Each kind's colour (as the style's POI_KINDS has it) and its glyph, an SVG path in a 24 x 24 box. */
export const ICON_KINDS: Record<string, { colour: string; path: string }> = {
  hut: { colour: '#b5442c', path: 'M12 5.5 18.5 11v7h-4.5v-4h-4v4H5.5v-7z' },
  peak: { colour: '#5b4636', path: 'M12 6 19 18H5z' },
  water: { colour: '#1f78b4', path: 'M12 5s-5 6-5 9.2a5 5 0 0 0 10 0C17 11 12 5 12 5z' },
  pass: { colour: '#7a5a42', path: 'M4 8.5 12 14.5l8-6V18H4z' },
  viewpoint: {
    colour: '#2a7f62',
    path: 'M3.5 12c3-5 14-5 17 0-3 5-14 5-17 0zM12 9.4a2.6 2.6 0 1 0 0 5.2 2.6 2.6 0 0 0 0-5.2z'
  },
  cave: { colour: '#444444', path: 'M5 18v-5a7 7 0 0 1 14 0v5h-4v-4a3 3 0 0 0-6 0v4z' },
  camp: { colour: '#8a6d00', path: 'M12 6 19 18h-5l-2-5-2 5H5z' },
  waterfall: { colour: '#1f78b4', path: 'M7 6h2v12H7zM11 6h2v12h-2zM15 6h2v12h-2z' },
  gate: { colour: '#6d6d6d', path: 'M6 7h2v11H6zM16 7h2v11h-2zM8 9h8v2H8zM8 13h8v2H8z' },
  // A "P" for the car park a trail starts from.
  trailhead: { colour: '#3d5a80', path: 'M8.5 6h4.5a3.5 3.5 0 0 1 0 7h-2.3v5H8.5zM10.7 8v3H13a1.5 1.5 0 0 0 0-3z' },
  // A trig beacon's survey triangle with its centre mark: an outline, so it never reads as a peak.
  beacon: { colour: '#8d6e63', path: 'M12 5 19.5 18h-15zM12 9.2 8 16h8zM12 11.8a1.4 1.4 0 1 0 0 2.8 1.4 1.4 0 0 0 0-2.8z' },
  toilets: {
    colour: '#5c677d',
    path: 'M8.5 5.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zM15.5 5.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zM7 9.5h3V18H7zM13 18l1-8.5h3l1 8.5zM11.4 6h1.2v12h-1.2z'
  },
  // A column: ruins, forts, cannons, memorials.
  history: { colour: '#7b2d26', path: 'M6 6h12v2H6zM7.5 9h2v7h-2zM11 9h2v7h-2zM14.5 9h2v7h-2zM6 17h12v2H6z' },
  picnic: { colour: '#4f772d', path: 'M5 8h14v2H5zM7 10h2l-2 8H5zM15 10h2l2 8h-2zM5.5 13h13v1.6h-13z' },
  food: {
    colour: '#b5651d',
    path: 'M6 8h10v5a4 4 0 0 1-4 4h-2a4 4 0 0 1-4-4zM16 9.2h1.5a2.4 2.4 0 0 1 0 4.8H16v-1.5h1.5a.9.9 0 0 0 0-1.8H16zM5 18h12v1.4H5z'
  },
  // A roof on two posts: a shelter that is not a hut.
  shelter: { colour: '#9c6644', path: 'M4.5 11 12 6l7.5 5v1.8L12 8.2l-7.5 4.6zM7 12h2v6H7zM15 12h2v6h-2z' },
  // Two wheels and a frame, in the bike trails' purple: drawn along a path walkers share with bikes.
  bike: {
    colour: '#6b4f8a',
    path: 'M7 11.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM7 13a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM17 11.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM17 13a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM6.4 14.6l3.7-5.6h5.2l2.3 5.4-1.2.5-1.9-4.4h-3.7l-3.2 4.9zM9 7.2h3.2v1.3H9z'
  },
  info: { colour: '#2f6690', path: 'M10.8 10h2.4v8h-2.4zM12 5.5a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2z' },
  // A written-up place of a kind with no icon of its own (a kloof, a river, a named place): a ring,
  // in the named places' brown. Drawn only by Explore (explore-layer.ts).
  mark: { colour: '#5a5040', path: 'M12 7.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM12 10a2 2 0 1 1 0 4 2 2 0 0 1 0-4z' }
};

export function iconId(kind: string): string {
  return `${ICON_PREFIX}${kind}`;
}

/** The icon for a kind, drawn at `pixelRatio`, or null for a kind with none (or no canvas). */
export function drawIcon(kind: string, pixelRatio: number): ImageData | null {
  const icon = ICON_KINDS[kind];
  if (!icon || typeof document === 'undefined') return null;
  const size = 24 * pixelRatio;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof Path2D === 'undefined') return null;
  ctx.scale(pixelRatio, pixelRatio);
  ctx.beginPath();
  ctx.arc(12, 12, 10.6, 0, Math.PI * 2);
  ctx.fillStyle = icon.colour;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.fill(new Path2D(icon.path), 'evenodd');
  return ctx.getImageData(0, 0, size, size);
}

type ImageHost = {
  hasImage(id: string): boolean;
  addImage(id: string, img: ImageData, o: { pixelRatio: number }): void;
};

/** The map's missing-image resolver: supplies landmark icons, and leaves every other image. */
export function onMissingImage(map: ImageHost, id: string, draw = drawIcon): void {
  if (!id.startsWith(ICON_PREFIX) || map.hasImage(id)) return;
  const img = draw(id.slice(ICON_PREFIX.length), 2);
  if (img) map.addImage(id, img, { pixelRatio: 2 });
}

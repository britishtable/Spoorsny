/**
 * Choosing a square of a photo: where the square is, and what moving and zooming do to it. In the photo's own
 * pixels from its top left corner, so nothing here depends on how large it is drawn.
 */
import type { Square } from './prepare';

export interface Size { width: number; height: number }

/** The smallest square that can be chosen, in pixels: closer than this and the picture is only a blur. */
export const SMALLEST_SIDE = 240;

export const largestSide = (photo: Size): number => Math.min(photo.width, photo.height);
/** A photo smaller than the smallest square cannot be zoomed at all. */
export const smallestSide = (photo: Size): number => Math.min(SMALLEST_SIDE, largestSide(photo));

const within = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));

/** The same square, made to lie inside the photo and be of a size that can be chosen. */
export function clampSquare(s: Square, photo: Size): Square {
  const side = within(s.side, smallestSide(photo), largestSide(photo));
  return { x: within(s.x, 0, photo.width - side), y: within(s.y, 0, photo.height - side), side };
}

/** Where choosing starts: the largest square, at the middle. */
export function middleSquare(photo: Size): Square {
  const side = largestSide(photo);
  return { x: (photo.width - side) / 2, y: (photo.height - side) / 2, side };
}

/** The photo dragged by so much of the frame's own width: the square goes the other way. */
export function dragSquare(s: Square, photo: Size, dx: number, dy: number): Square {
  return clampSquare({ ...s, x: s.x - dx * s.side, y: s.y - dy * s.side }, photo);
}

/**
 * Zoomed `by` times closer, with the point at (`atX`, `atY`) of the frame, from 0 to 1, staying where it is as far
 * as the photo's edges let it.
 */
export function zoomSquare(s: Square, photo: Size, by: number, atX = 0.5, atY = 0.5): Square {
  const side = within(s.side / by, smallestSide(photo), largestSide(photo));
  return clampSquare({ x: s.x + (s.side - side) * atX, y: s.y + (s.side - side) * atY, side }, photo);
}

/** How far in it is zoomed, from 1 for the whole width. */
export const zoomOf = (s: Square, photo: Size): number => largestSide(photo) / s.side;
export const mostZoom = (photo: Size): number => largestSide(photo) / smallestSide(photo);

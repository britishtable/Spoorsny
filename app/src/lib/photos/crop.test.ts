import { describe, expect, it } from 'vitest';
import { clampSquare, dragSquare, middleSquare, mostZoom, zoomOf, zoomSquare } from './crop';

const wide = { width: 2000, height: 1200 };

describe('choosing a square of a photo', () => {
  it('starts with the largest square at the middle', () => {
    expect(middleSquare(wide)).toEqual({ x: 400, y: 0, side: 1200 });
    expect(middleSquare({ width: 1200, height: 2000 })).toEqual({ x: 0, y: 400, side: 1200 });
  });
  it('dragging the photo right shows what is further left, and stops at the edge', () => {
    expect(dragSquare(middleSquare(wide), wide, 0.25, 0)).toEqual({ x: 100, y: 0, side: 1200 });
    expect(dragSquare(middleSquare(wide), wide, 5, 5)).toEqual({ x: 0, y: 0, side: 1200 });
    expect(dragSquare(middleSquare(wide), wide, -5, 0)).toEqual({ x: 800, y: 0, side: 1200 });
  });
  it('zooms about the point it is given', () => {
    const s = zoomSquare(middleSquare(wide), wide, 2, 0.5, 0.5);
    expect(s).toEqual({ x: 700, y: 300, side: 600 });
    // The point at the frame's top left corner is still there.
    expect(zoomSquare(middleSquare(wide), wide, 2, 0, 0)).toEqual({ x: 400, y: 0, side: 600 });
    expect(zoomOf(s, wide)).toBe(2);
  });
  it('never zooms past the photo or closer than makes a picture', () => {
    expect(zoomSquare(middleSquare(wide), wide, 0.1).side).toBe(1200);
    expect(zoomSquare(middleSquare(wide), wide, 100).side).toBe(240);
    expect(mostZoom(wide)).toBe(5);
    const small = { width: 100, height: 80 };
    expect(zoomSquare(middleSquare(small), small, 3)).toEqual({ x: 10, y: 0, side: 80 });
    expect(mostZoom(small)).toBe(1);
  });
  it('zooming out at an edge keeps the square inside the photo', () => {
    const corner = clampSquare({ x: 5000, y: 5000, side: 300 }, wide);
    expect(corner).toEqual({ x: 1700, y: 900, side: 300 });
    expect(zoomSquare(corner, wide, 0.5)).toEqual({ x: 1400, y: 600, side: 600 });
  });
});

import { render, screen, fireEvent } from '@testing-library/svelte';
import { describe, it, expect, vi } from 'vitest';
import RouteProfile from './RouteProfile.svelte';
import { totalDistanceM, type Point3 } from '$lib/map/profile';

const climb: Point3[] = [
  [18.4, -34.0, 100],
  [18.401, -34.0, 200],
  [18.402, -34.0, 400]
];

// Climbs to 400, drops back to 100, climbs to 400 again: cumulative ascent is
// 300 + 300 = 600 m, but max - min is only 300 m. A component that reports
// elevation range instead of ascent would render "≈ 300 m" here too. The
// bottom is 92 m of level ground, wider than any dip groundHeights fills.
const upDownUp: Point3[] = [
  [18.4, -34.0, 100],
  [18.401, -34.0, 400],
  [18.402, -34.0, 100],
  [18.403, -34.0, 100],
  [18.404, -34.0, 400]
];

describe('RouteProfile', () => {
  it('leaves the gaps between stretches out of the distance and the climb', () => {
    render(RouteProfile, { stretches: [[[18.4, -34, 100], [18.4, -34.01, 200]], [[18.4, -34.1, 500], [18.4, -34.11, 550]]] });
    expect(screen.getByText(/2\.2 km · ≈ 150 m of climb/)).toBeTruthy();
    expect(screen.getByRole('slider').getAttribute('aria-label')).toContain('2.2 km, about 150 m of climb');
  });

  it('renders nothing when the line carries no heights', () => {
    // Lines drawn before sampling existed must not produce an empty chart
    // frame that looks broken.
    const { container } = render(RouteProfile, { coords: [[18.4, -34.0], [18.401, -34.0]] });
    expect(container.querySelector('svg')).toBeNull();
  });

  it('draws a path across the whole width for a line with heights', () => {
    const { container } = render(RouteProfile, { coords: climb });
    const path = container.querySelector('path[data-testid="profile-line"]');
    expect(path).not.toBeNull();
    expect(path!.getAttribute('d')!.length).toBeGreaterThan(10);
  });

  it('labels the height axis in metres, as page text rather than shrunken SVG text', () => {
    // SVG text at 10 viewBox units rendered at about 5 px on a phone, with no unit.
    const { container } = render(RouteProfile, { coords: climb });
    const top = screen.getByText('400 m');
    const bottom = screen.getByText('100 m');
    expect(top.closest('svg')).toBeNull();
    expect(bottom.closest('svg')).toBeNull();
    expect(container.querySelector('svg text')).toBeNull();
  });

  it('states the climb and the distance as text, not only as a picture', () => {
    // A chart conveys nothing to a screen reader, and nothing where SVG fails.
    render(RouteProfile, { coords: climb });
    expect(screen.getByText(/≈ 300 m/)).toBeTruthy();
  });

  it('reports cumulative ascent, not the elevation range, when the line climbs, drops and climbs again', () => {
    render(RouteProfile, { coords: upDownUp });
    expect(screen.getByText(/≈ 600 m/)).toBeTruthy();
    expect(screen.queryByText(/≈ 300 m/)).toBeNull();
  });

  it('keeps the space before the separator in the caption', () => {
    // Svelte 5 trims the leading space of an {#if} block's text; a browser showed "1.2 km· ≈".
    const { container } = render(RouteProfile, { coords: climb });
    expect(container.textContent).toMatch(/\d km · ≈ 300 m of climb/);
  });

  it('rounds the climb to whole metres', () => {
    // Real DEM samples are floats, so the sum of them almost never lands on an
    // integer. This shipped once as "≈ 380.59999999999997 m of climb" and was
    // only caught by looking at a browser: every other fixture here climbs by
    // round numbers, so they pass with or without the rounding. A 30 m model
    // cannot justify a decimal metre anyway.
    const fractional: Point3[] = [
      [18.4, -34.0, 100.25],
      [18.401, -34.0, 480.85]
    ];
    render(RouteProfile, { coords: fractional });
    expect(screen.getByText(/≈ 381 m/)).toBeTruthy();
    expect(screen.queryByText(/380\./)).toBeNull();
  });

  it('reports the distance under the cursor while scrubbing', () => {
    const onscrub = vi.fn();
    const { container } = render(RouteProfile, { coords: climb, onscrub });
    const svg = container.querySelector('svg')!;
    // jsdom's getBoundingClientRect returns an all-zero box, so the component
    // falls back to usable = WIDTH (640, the viewBox width). With
    // PAD.left = 8, PAD.right = 8, plotW = 640 - 8 - 8 = 624:
    //   fraction = ((clientX - box.left) / usable * WIDTH - PAD.left) / plotW
    //            = ((320 - 0) / 640 * 640 - 8) / 624
    //            = (320 - 8) / 624 = 0.5
    // i.e. clientX 320 lands exactly at the midpoint of the plotted line, so
    // the reported distance should be exactly half the total.
    //
    // fireEvent.pointerMove builds a real PointerEvent, which this jsdom does
    // not implement — it silently falls back to a bare Event that drops
    // clientX. Dispatch a MouseEvent with type 'pointermove' instead: the
    // component's onpointermove listener matches by event type, not
    // constructor, and MouseEvent does carry clientX in jsdom.
    fireEvent(
      svg,
      new MouseEvent('pointermove', { clientX: 320, clientY: 10, bubbles: true, cancelable: true })
    );
    expect(onscrub).toHaveBeenCalledWith(totalDistanceM(climb) / 2);
  });

  it('clears the marker when the pointer leaves', () => {
    const onscrub = vi.fn();
    const { container } = render(RouteProfile, { coords: climb, onscrub });
    fireEvent.pointerLeave(container.querySelector('svg')!);
    expect(onscrub).toHaveBeenLastCalledWith(null);
  });

  it('steps the marker right by one fortieth of the total distance', () => {
    // The profile is the direction indicator for an out-and-back route, so it
    // cannot be mouse-only. Asserting only "onscrub fired" would pass even if
    // ArrowRight moved the marker the wrong way, or by the wrong amount.
    const onscrub = vi.fn();
    const { container } = render(RouteProfile, { coords: climb, onscrub });
    const svg = container.querySelector('svg')!;
    fireEvent.keyDown(svg, { key: 'ArrowRight' });
    expect(onscrub).toHaveBeenCalledWith(totalDistanceM(climb) / 40);
  });

  it('steps the marker left by one fortieth of the total distance, clamped at zero', () => {
    // From a standing start (marker null, treated as 0) ArrowLeft cannot go
    // negative -- it clamps at the beginning of the line, same distance as
    // ArrowRight's clamp at the end.
    const onscrub = vi.fn();
    const { container } = render(RouteProfile, { coords: climb, onscrub });
    const svg = container.querySelector('svg')!;
    fireEvent.keyDown(svg, { key: 'ArrowLeft' });
    expect(onscrub).toHaveBeenCalledWith(0);
  });

  it('steps the marker left by one fortieth of the total distance from a mid-line position', () => {
    const onscrub = vi.fn();
    const { container } = render(RouteProfile, { coords: climb, onscrub });
    const svg = container.querySelector('svg')!;
    const total = totalDistanceM(climb);
    fireEvent.keyDown(svg, { key: 'ArrowRight' }); // marker at total/40
    fireEvent.keyDown(svg, { key: 'ArrowRight' }); // marker at total/20
    fireEvent.keyDown(svg, { key: 'ArrowLeft' }); // back down to total/40
    expect(onscrub).toHaveBeenLastCalledWith(total / 40);
  });

  it('positionM draws the you-are-here marker, separate from the scrub marker', async () => {
    const onscrub = vi.fn();
    const { container, rerender } = render(RouteProfile, { coords: climb, positionM: null, onscrub });
    expect(container.querySelector('[data-testid="profile-here"]')).toBeNull();
    await rerender({ coords: climb, positionM: totalDistanceM(climb) / 2, onscrub });
    const here = container.querySelector('[data-testid="profile-here"]')!;
    // Half way along a 624-wide plot starting at 8, interpolated rather than snapped to a vertex.
    expect(Number(here.querySelector('circle')!.getAttribute('cx'))).toBeCloseTo(320, 0);
    expect(container.querySelector('.marker')).toBeNull();
    expect(onscrub).not.toHaveBeenCalled();
    await fireEvent.keyDown(container.querySelector('svg')!, { key: 'ArrowRight' });
    expect(container.querySelector('.marker')).not.toBeNull();
    expect(container.querySelector('[data-testid="profile-here"]')).not.toBeNull();
  });

  it('positionM sits between samples at the interpolated height', () => {
    const steep: Point3[] = [[18.4, -34.0, 0], [18.41, -34.0, 100]];
    const { container } = render(RouteProfile, { coords: steep, positionM: totalDistanceM(steep) / 4 });
    // plotH = 140 - 8 - 18 = 114; a quarter of the climb up: y = 8 + 114 - 28.5 = 93.5.
    const c = container.querySelector('[data-testid="profile-here"] circle')!;
    expect(Number(c.getAttribute('cy'))).toBeCloseTo(93.5, 1);
  });
});

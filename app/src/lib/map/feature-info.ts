/**
 * What a tapped path, river or cliff is, in plain words from its OpenStreetMap tags.
 */
import type { Chip } from './info-card';
import { bikeState } from './style';

const HIGHWAY: Record<string, string> = {
  path: 'Footpath', footway: 'Footpath', steps: 'Steps', bridleway: 'Bridleway', track: 'Track (jeep or farm track)'
};
const SAC: Record<string, string> = {
  hiking: 'hiking (SAC T1)',
  mountain_hiking: 'mountain hiking (SAC T2)',
  demanding_mountain_hiking: 'demanding mountain hiking (SAC T3)',
  alpine_hiking: 'alpine hiking (SAC T4)',
  demanding_alpine_hiking: 'demanding alpine hiking (SAC T5)',
  difficult_alpine_hiking: 'difficult alpine hiking (SAC T6)'
};
const VISIBILITY: Record<string, string> = {
  excellent: 'excellent', good: 'good', intermediate: 'intermediate: sometimes hard to see',
  bad: 'bad: often hard to see', horrible: 'horrible: mostly not visible', no: 'none: no visible path'
};

/** A chip in the warn tone for a way that is closed to the walker or needs someone's leave. */
const restricted = (label: string, value: string): Chip => ({ label, value, ...(/^(no|private)$/.test(value) && { tone: 'warn' as const }) });

/** What the bike tags say, for a walker; undefined for a way with none. */
function bikesOn(p: Record<string, unknown>): string | undefined {
  const state = bikeState(p);
  if (state === 'bike') return 'Bikes only';
  if (state === 'shared') return 'Shared with walkers';
  if (p.bicycle === 'no') return 'No bikes';
  return p.bicycle === 'yes' || p.bicycle === 'designated' ? 'Allowed' : undefined;
}

export function featureInfo(sourceLayer: string, p: Record<string, unknown>): { title: string; summary?: string; chips: Chip[] } {
  const chips: Chip[] = [];
  let kind = 'Feature';
  let title = kind;
  let summary = kind;
  if (sourceLayer === 'paths') {
    // Who it is for, as the map draws it (bikeState): a track walkers share with bikes stays a track.
    const state = bikeState(p);
    kind =
      state === 'bike' ? 'Bike trail'
      : state === 'shared' && p.highway !== 'track' ? 'Shared path (walkers and bikes)'
      : HIGHWAY[String(p.highway)] ?? 'Path';
    summary = kind;
    title = kind === 'Track (jeep or farm track)' ? 'Track' : kind;
    const bikes = bikesOn(p);
    if (bikes) chips.push({ label: 'Bikes', value: bikes });
    if (p.sac_scale) chips.push({ label: 'Difficulty', value: SAC[String(p.sac_scale)] ?? String(p.sac_scale).replace(/_/g, ' ') });
    if (p.trail_visibility) chips.push({ label: 'Visibility', value: VISIBILITY[String(p.trail_visibility)] ?? String(p.trail_visibility) });
    if (p.access && p.access !== 'yes') chips.push(restricted('Access', String(p.access)));
    if (p.foot && p.foot !== 'yes' && p.foot !== 'designated') chips.push(restricted('On foot', String(p.foot)));
  } else if (sourceLayer === 'waterways') {
    title = summary = p.waterway === 'river' ? 'River' : 'Stream';
    if (p.intermittent === 'yes') chips.push({ label: 'Water', value: 'Seasonal: may be dry' });
  } else if (sourceLayer === 'cliffs') {
    title = 'Cliff';
    summary = 'Cliff: the teeth point downhill';
  }
  if (p.name) title = String(p.name);
  return { title, ...(summary !== title && { summary }), chips };
}

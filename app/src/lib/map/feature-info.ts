/**
 * What a tapped path, river or cliff is, in plain words from its OpenStreetMap tags.
 */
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

export function featureInfo(sourceLayer: string, p: Record<string, unknown>): { title: string; lines: string[] } {
  const lines: string[] = [];
  let kind = 'Feature';
  if (sourceLayer === 'paths') {
    // Who it is for, as the map draws it (bikeState): a track walkers share with bikes stays a track.
    const bikes = bikeState(p);
    kind =
      bikes === 'bike' ? 'Bike trail'
      : bikes === 'shared' && p.highway !== 'track' ? 'Shared path (walkers and bikes)'
      : HIGHWAY[String(p.highway)] ?? 'Path';
    lines.push(kind);
    if (bikes === 'shared' && p.highway === 'track') lines.push('Shared with bikes');
    if (p.sac_scale) lines.push(`Difficulty: ${SAC[String(p.sac_scale)] ?? String(p.sac_scale).replace(/_/g, ' ')}`);
    if (p.trail_visibility) lines.push(`Trail visibility: ${VISIBILITY[String(p.trail_visibility)] ?? p.trail_visibility}`);
    if (p.access && p.access !== 'yes') lines.push(`Access: ${p.access}`);
    if (p.foot && p.foot !== 'yes' && p.foot !== 'designated') lines.push(`On foot: ${p.foot}`);
    if (kind === 'Track (jeep or farm track)') kind = 'Track';
  } else if (sourceLayer === 'waterways') {
    kind = p.waterway === 'river' ? 'River' : 'Stream';
    lines.push(kind);
    if (p.intermittent === 'yes') lines.push('Seasonal: may be dry');
  } else if (sourceLayer === 'cliffs') {
    kind = 'Cliff';
    lines.push('Cliff: the teeth point downhill');
  }
  const title = p.name ? String(p.name) : kind;
  return { title, lines: lines[0] === title ? lines.slice(1) : lines };
}

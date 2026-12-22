import type { Card } from '../map/info-card';
import { landmarkFor, landmarkPopup, type Landmark } from '../map/landmarks';
import type { Candidate } from './ahead';

/** What is coming up on the hike, as its card: the landmark's write-up where there is one. */
export function aheadCard(item: Candidate, landmarks: Landmark[]): Card {
  const pop = landmarkPopup(landmarkFor(landmarks, item), { name: item.name, kind: item.kind });
  return {
    title: pop.title,
    sub: item.kind === 'junction' ? 'Path junction' : pop.sub,
    summary: pop.summary ?? undefined,
    chips: pop.chips.length ? pop.chips : undefined,
    sections: pop.sections.length ? pop.sections : undefined,
    sources: pop.sources,
    at: [item.lon, item.lat]
  };
}

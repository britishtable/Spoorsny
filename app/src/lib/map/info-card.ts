import { writable } from 'svelte/store';

/** A key fact, said short: 'Fee', 'R110 adults'. */
export interface Chip {
  label: string;
  value: string;
  tone?: 'warn' | 'muted';
  /** A guide's run of '*' for quality, drawn after the value as stars and read aloud as words. */
  stars?: string;
  /** What the value's mark means, said on hover: the '~' of a grade read from prose. */
  title?: string;
}

export type SectionBody =
  | { type: 'text'; paragraphs: string[] }
  | { type: 'list'; items: string[] }
  | { type: 'table'; head?: [string, string]; rows: [string, string][] };

/**
 * Folded under its heading unless `open`; `firstLine` is what an open warning shows first. `more`
 * follows `body` under the same heading: gates, then prices, then words.
 */
export interface CardSection { heading: string; body: SectionBody; more?: SectionBody[]; open?: boolean; firstLine?: string }

/**
 * What a tap on the map opened, shown in the panel beside the map (the phone's bottom sheet) in
 * place of what the panel held, which is there again once the card closes. Never a second panel
 * over the map: the two covered each other, and neither scrolled well.
 */
export interface Card {
  title: string;
  sub?: string;
  /** Two or three lines: what it is and why you'd go. */
  summary?: string;
  chips?: Chip[];
  /** The rest, under headings: a place's Getting in, Rules, Facilities, Safety, Trails. */
  sections?: CardSection[];
  /** Routes to open from here (a place's), each a link to its page. */
  routes?: { id: string; title: string }[];
  sources?: { title: string; host: string; url: string }[];
  /** The date the sources were read (YYYY-MM-DD), said under them. */
  checked?: string;
  link?: { href: string; label: string };
  /** A height profile (a trip day's), with where the hiker is along it when following. */
  profile?: { points: { distanceM: number; elevationM: number }[]; markerM?: number | null };
  /** A note to edit in place (a marked spot's). */
  edit?: { value: string; placeholder: string; save: (v: string) => void };
  /** Buttons under the words: Navigate here, Follow this day, Delete. */
  actions?: { label: string; run: () => void; tone?: 'primary' | 'danger' }[];
  /** The landmark's permanent id when it can be ticked ("I've been here"): never a gate's or a trailhead's. */
  landmarkId?: string;
  /** The route this card is a stretch of. While that route is open, the card sits on top of it. */
  routeId?: string;
  /** The line of the hiker's own that this card is about: it stands out on the map while the card is open. */
  lineId?: string;
  /** Where on the map it was tapped, so the map can keep that spot in view. */
  at?: [number, number];
}

export const infoCard = writable<Card | null>(null);
export const showCard = (c: Card) => infoCard.set(c);
export const closeCard = () => infoCard.set(null);

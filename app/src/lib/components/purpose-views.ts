/**
 * Each purpose's panel view: its own control and its list, inside PurposeList's shared frame. The
 * record wants a view for every PurposeId, so a purpose added to purposes.ts without one does not
 * type-check. Every view takes the same props and uses what it needs.
 */
import type { Component } from 'svelte';
import type { AreaDef } from '$lib/data/area-map';
import type { GradeRange } from '$lib/data/grade';
import type { Elsewhere, PurposeId, PurposeState } from '$lib/data/purposes';
import type { RouteIndexEntry } from '$lib/data/types';
import type { Landmark } from '$lib/map/landmarks';
import type { ListedPlace } from '$lib/data/explore';
import DayHikesView from './DayHikesView.svelte';
import ScramblesView from './ScramblesView.svelte';
import ExploreView from './ExploreView.svelte';
import MultiDayView from './MultiDayView.svelte';

export interface PurposeViewProps {
  purpose: PurposeState;
  /** The purpose's routes in its order, narrowed to the area entered. */
  routes: RouteIndexEntry[];
  /**
   * The same with the purpose's own control at its widest (every grade, every length): what tells
   * "none here" from "none at what was chosen". The routes themselves without it.
   */
  widest?: RouteIndexEntry[];
  /** The write-ups of the region, or of the area entered, before the purpose's own choice; null while loading. */
  places: Landmark[] | null;
  /** The parks, forests and gardens of the region, or of the area entered, as rows (Explore's). */
  parks?: ListedPlace[];
  /** Where "nearest" is measured from, fixed when the list was formed. */
  centre: [number, number];
  area: AreaDef | null;
  regionName: string;
  doneIds: Set<string>;
  /** Scrambles' "A step up" range, if the reader has logged a graded hike. */
  stepUp: GradeRange | null;
  /** The purpose's own control changed it: takes the address entry's place. */
  onchange: (p: PurposeState) => void;
  /** Out of the area, to the whole region. */
  onback: () => void;
  /** Back to Everything. */
  onclear: () => void;
  /** A place chosen: go there and open its card. */
  onplace: (place: Landmark) => void;
  /** Only with none in the open region at all: the region with the most, and the way there with the purpose kept. */
  elsewhere?: Elsewhere | null;
  onregion?: (regionId: string) => void;
}

export const PURPOSE_VIEWS: Record<PurposeId, Component<PurposeViewProps>> = {
  'day-hikes': DayHikesView,
  'multi-day': MultiDayView,
  scrambles: ScramblesView,
  explore: ExploreView
};

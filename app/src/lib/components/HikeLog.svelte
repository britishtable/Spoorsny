<script lang="ts">
  import { base } from '$app/paths';
  import { apiBaseUrl } from '$lib/api/config';
  import {
    activeHike, hikes as allHikes, hikesForRoute, visibleRouteNotes, setRouteNotes, startHike,
    logHike, updateHike, ActiveHikeError, viewer, isLocked, ownTitle,
    setReview, canReview, byHand, visibilityOf, localDate, ReviewNotAllowedError, InvalidReviewError, LockedHikeError
  } from '../journal/store';
  import { saDate } from '../journal/sa-date';
  import { DIFFICULTY_WORDS } from '../reviews/reviews';
  import ReviewForm from './ReviewForm.svelte';
  import type { Snippet } from 'svelte';
  import EmptyState from './EmptyState.svelte';
  import { syncState } from '../sync/sync';
  import { lineNotSent } from '../hike/line-not-sent';
  import NotTaken from './NotTaken.svelte';
  import { session, defaultHikeVisibility } from '../account/session';
  import { DIFFICULTY_GRADED, DIFFICULTY_UNGRADED } from '../data/types';
  import type { Hike, JournalPlan, Review, Visibility } from '../data/types';
  import { loadRouteReports } from '../reports/reports';
  import { answerReport, pendingOutbox } from '../reports/outbox';
  import { ANSWERS, CATEGORY_COLOURS, CATEGORY_LABELS } from '../reports/labels';
  import { formatAge } from '../reports/age';
  import type { Answer, PublicReport } from '../reports/types';
  import { startLive, stopLive } from '../position/live';
  import { get } from 'svelte/store';
  import StartHikeSheet from './StartHikeSheet.svelte';
  import { resumeRecording, type finishAnyHike } from '../hike/session.svelte';
  import { claimRecording, hikeOnRecorder, recordingPaused } from '../hike/recording';
  import { notMoved } from '../hike/not-moved';
  import { moveState } from '../library/move-stores';
  import { emptyRecorder, UnsavedTrackError } from '../hike/unsaved-track';
  import { hikeSummaryHref, summariseFinished } from '../hike/summary-view';
  import { NATIVE } from '../native/flag';
  import { startTrack, TrackNotReadError, trackState } from '../track/recorder';
  import { loadRouteLines } from '../map/route-lines-data';
  import { isPoint3, type Point3 } from '../map/profile';
  import type { Graded } from '../map/walking-time';
  import { isRole } from '../data/segments';
  import { assemble, resolvePlan, type PlanSegment } from '../data/plan';
  import type { RouteEntry, RouteIndexEntry } from '../data/types';
  import { HIKE_DESCRIPTION_MAX, journalLoaded, journalUnreadable } from '../journal/store';
  import { savedTracks } from '../tracks/store';
  import HikePhotos from './HikePhotos.svelte';
  import SharedLine from './SharedLine.svelte';
  import DeleteHike from './DeleteHike.svelte';
  import HikesUnread from './HikesUnread.svelte';
  import EndHikeSheet from './EndHikeSheet.svelte';
  import { changeHike } from '../hike/change-hike';
  import { EndsChoice } from '$lib/hike/ends-choice.svelte';
  import HideEndsSwitch from './HideEndsSwitch.svelte';
  import RouteFirstSwitch from './RouteFirstSwitch.svelte';
  import { isToCome, whoSees } from '../friends/own-hikes';

  let { routeId, plan, graded = false, gradeLevel = null, hasLocation = false, onreport, route, coords = [], lineNote = null, ready }: {
    routeId: string; plan?: JournalPlan; graded?: boolean; gradeLevel?: string | null;
    /** The page shows this route on a map. Without one, Start hike must not run the GPS unseen. */
    hasLocation?: boolean;
    /** Opens the page's report form; the form itself lives on the page, beside the map it can pick from. */
    onreport?: () => void;
    /** For the start sheet: the route's name, shape and grade, and the chosen plan's line. */
    route?: Pick<RouteEntry, 'id' | 'title' | 'shape' | 'aliases'> & Graded;
    coords?: Point3[];
    /** What that line leaves out of the route, for the start sheet. */
    lineNote?: string | null;
    /** The page's readiness check, shown at the top of the start sheet. */
    ready?: Snippet;
  } = $props();

  let hikes = $derived(hikesForRoute(routeId));
  let active = $derived($activeHike);
  let activeHere = $derived(active !== null && active.routeId === routeId);
  let activeElsewhere = $derived(active !== null && active.routeId !== routeId);

  let finished = $state(false);
  let finishedId = $state<string | null>(null);
  let error = $state('');

  const dateFmt = new Intl.DateTimeFormat('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' });
  const timeFmt = new Intl.DateTimeFormat('en-ZA', { hour: '2-digit', minute: '2-digit', hour12: false });

  /**
   * "2026-07-21" as a LOCAL date: new Date('2026-07-21') is UTC midnight and can show the day before.
   * Anything else is shown as written rather than thrown on.
   */
  function formatDate(iso: string): string {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    const date = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
    return date && !Number.isNaN(date.getTime()) ? dateFmt.format(date) : iso;
  }
  /** The server accepts dates from 1950 to tomorrow (it allows for time zones ahead of this one). */
  const MIN_DATE = '1950-01-01';
  function tomorrow(): string {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }
  let maxDate = $state(tomorrow());
  function formatTime(iso: string): string {
    return timeFmt.format(new Date(iso)).replace(/\s/g, '').replace('.', ':');
  }

  // ---- live position ----
  // Start turns it on and End hike turns it off. Leaving this route, even while the start is still
  // being saved, must leave no GPS running behind it.
  let here = $derived(routeId);
  let liveToken: symbol | undefined;
  let visit = 0;
  $effect(() => {
    void here;
    return () => {
      sheet = false;
      ending = null;
      visit++;
      if (liveToken) stopLive(liveToken);
      liveToken = undefined;
    };
  });

  // ---- the start sheet ----
  let sheet = $state(false);
  /** The hike under way being finished or discarded; `then`: Start hike follows, the hiker being here to start. */
  let ending = $state<{ id: string; start: 'finish' | 'discard'; then: boolean } | null>(null);
  /** The other routes' lines, kept for the route they were read for. */
  let others = $state.raw<{ routeId: string; list: ({ id: string; title: string; coords: Point3[] } & Graded)[] }>({ routeId: '', list: [] });
  let loadingFor: string | null = null;
  function openSheet(): void {
    error = '';
    sheet = true;
  }
  function openEnding(start: 'finish' | 'discard', then = false): void {
    error = '';
    if (active) ending = { id: active.id, start, then };
  }

  /** Every other route's default line, so the sheet can offer to join one. */
  async function loadOthers(): Promise<void> {
    const id = routeId;
    if (others.routeId === id || loadingFor === id) return;
    loadingFor = id;
    try {
      const [lines, res] = await Promise.all([loadRouteLines(), fetch(`${base}/data/routes-index.json`)]);
      if (!res.ok) throw new Error(`HTTP ${res.status} for the route list`);
      const routes = new Map(((await res.json()) as RouteIndexEntry[]).map((r) => [r.id, r]));
      const byRoute = new Map<string, PlanSegment[]>();
      for (const { properties: p, geometry } of lines.features) {
        if (p.routeId === id || !isRole(p.role)) continue;
        const list = byRoute.get(p.routeId) ?? [];
        list.push({ segmentId: p.segmentId, role: p.role, name: null, note: null, coords: geometry.coordinates.filter(isPoint3) });
        byRoute.set(p.routeId, list);
      }
      const list = [...byRoute].flatMap(([other, segments]) => {
        const r = routes.get(other);
        return r?.title
          ? [{ id: other, title: r.title, grade: r.grade, difficulty: r.difficulty, coords: assemble(resolvePlan(segments).chosen, false) }]
          : [];
      });
      if (id === routeId) others = { routeId: id, list };
    } catch {
      /* no join on offer; the hike still starts, and the next tick tries again */
    } finally {
      if (loadingFor === id) loadingFor = null;
    }
  }

  async function record(hikeId: string): Promise<void> {
    try {
      // Not started, it is still this hike's: paused, for another try.
      await startTrack().finally(() => claimRecording(hikeId));
    } catch (e) {
      // The hike is under way either way; the recorder has said what went wrong, and it shows below.
      console.warn('hike: recording', e);
    }
  }
  /** Why this hike is not being recorded, or null. The reason is not kept when the app closes: that nothing has been recorded is. */
  let notRecording = $derived(activeHere && $recordingPaused && $hikeOnRecorder === active?.id
    ? $trackState.problem ?? ($trackState.points.length ? null : "This hike isn't being recorded.") : null);

  /** The ordinary start, without hiking mode. */
  async function start(recording: boolean): Promise<void> {
    sheet = false;
    error = '';
    finished = false;
    finishedId = null;
    try {
      const v = visit;
      // The sheet has asked about a track of the hiker's own; one that came since is not this hike's either.
      if (NATIVE && recording) await emptyRecorder();
      const hike = await startHike(routeId, plan);
      if (hasLocation && v === visit) liveToken = startLive();
      if (NATIVE && recording) await record(hike.id);
    } catch (e) {
      error = notMoved(e) ?? (e instanceof ActiveHikeError ? "You're already on a hike."
        : e instanceof UnsavedTrackError || e instanceof TrackNotReadError ? e.message : "Couldn't start the hike on this device.");
    }
  }
  function onFinished(id: string, done: Awaited<ReturnType<typeof finishAnyHike>>): void {
    // Not waited for: it reads the hike's track and route.
    void summariseFinished(id, done);
    // The page was left for another route meanwhile.
    if (!ending) return;
    const { then } = ending;
    ending = null;
    stopLive();
    if (then) return openSheet();
    finishedId = id;
    finished = true;
    // Asked only if the hike began today or yesterday, as for a logged hike.
    const startedAt = get(allHikes).get(id)?.startedAt;
    if (recent(startedAt ? localDate(new Date(startedAt)) : null)) void askStillThere();
  }
  function onDiscarded(): void {
    ending = null;
    stopLive();
  }

  // ---- form (shared by "Log a past hike" and Edit) ----
  // 'new', a hike id (editing it), 'review:<hike id>' (reviewing it), or null.
  let formFor = $state<string | null>(null);
  let reviewError = $state('');
  let fDate = $state('');
  let fUnknown = $state(false);
  let fNotes = $state('');
  let fDescription = $state('');
  let fVis = $state<Visibility>('PRIVATE');
  /** Who it was shared with when the form opened, and whether the hiker has chosen since. */
  let fOpened: Visibility | null = null;
  let fPicked = $state(false);
  let fRouteFirst = $state(false);
  const fEnds = new EndsChoice(() => formHike?.hideEnds ?? false);
  // A new hike follows the account's default until they do: it may still be on its way when the form opens.
  $effect(() => { if (formFor === 'new' && !fPicked) fVis = $defaultHikeVisibility; });
  let formHike = $derived($hikes.find((h) => h.id === formFor));
  /** Only a hike with a line has a map to show. */
  let canLead = $derived(!!formHike && formHike.line !== null && fVis !== 'PRIVATE');
  let fTimes = $derived({ startedAt: formHike?.startedAt ?? null, finishedAt: formHike?.finishedAt ?? null, date: fUnknown || !fDate ? null : fDate });

  function openNew(): void {
    maxDate = tomorrow();
    fDate = ''; fUnknown = false; fNotes = ''; fDescription = ''; fVis = $defaultHikeVisibility;
    fPicked = false;
    formFor = 'new';
  }
  function openEdit(h: Hike): void {
    maxDate = tomorrow();
    fDate = h.date ?? ''; fUnknown = h.date === null; fNotes = h.notes; fDescription = h.description;
    fVis = fOpened = visibilityOf(h);
    fRouteFirst = h.routeFirst ?? false;
    fEnds.reset();
    formFor = h.id;
  }
  // Closing a form also drops its stale error. Only one form is open at a time:
  // the other entry points (Log a past hike, every Edit) are disabled while one
  // is, so a half-typed draft can never be overwritten by the shared fields.
  function closeForm(): void {
    formFor = null;
    error = '';
    reviewError = '';
  }
  function openReview(h: Hike): void {
    reviewError = '';
    formFor = `review:${h.id}`;
  }
  async function saveReview(id: string, review: Review | null): Promise<void> {
    reviewError = '';
    try {
      await setReview(id, review);
      closeForm();
    } catch (e) {
      reviewError = e instanceof InvalidReviewError ? e.message
        : e instanceof ReviewNotAllowedError ? "This hike can't be reviewed yet. End it first, and check its date."
        : e instanceof LockedHikeError ? e.message
        : "Couldn't save that on this device. Your answers are still here.";
    }
  }
  function reviewSummary(r: Review): string {
    const parts: string[] = [];
    const scale: readonly string[] = graded ? DIFFICULTY_GRADED : DIFFICULTY_UNGRADED;
    if (r.difficulty && scale.includes(r.difficulty)) parts.push(DIFFICULTY_WORDS[r.difficulty]);
    if (r.enjoyment !== undefined) parts.push(`${r.enjoyment}/5`);
    return parts.length ? parts.join(' · ') : 'Reviewed';
  }
  // The day in South Africa: the account allows a review by that, wherever the phone is.
  let today = $state(saDate(Date.now()));
  let finishedHike = $derived(finishedId ? $hikes.find((h) => h.id === finishedId) : undefined);
  async function save(e: Event): Promise<void> {
    e.preventDefault();
    error = '';
    const date = fUnknown || !fDate ? null : fDate;
    try {
      if (formFor === 'new') {
        await logHike({ routeId, date, notes: fNotes, description: fDescription, visibility: fVis, plan });
        if (recent(date)) void askStillThere();
      } else if (formHike) {
        await changeHike(formHike, {
          date, notes: fNotes, description: fDescription, ...(fVis === fOpened ? {} : { visibility: fVis }),
          ...(canLead && fRouteFirst !== (formHike.routeFirst ?? false) ? { routeFirst: fRouteFirst } : {}),
          ...(canLead ? fEnds.patch : {})
        });
      }
      closeForm();
    } catch (e) {
      error = notMoved(e) ?? (e instanceof ReviewNotAllowedError
        ? "This hike has a review, so its date can't be in the future. Pick another date or remove the review."
        : "Couldn't save that on this device. Your entry is still here.");
    }
  }

  let planningNotes = $derived($visibleRouteNotes.get(routeId)?.notes ?? '');
  // Opens when there are notes to show; never closes by itself, so emptying them in place does not
  // fold the field away under the hiker's thumb.
  let notesOpen = $state(false);
  $effect(() => {
    if (planningNotes) notesOpen = true;
  });
  async function saveNotes(e: Event & { currentTarget: HTMLTextAreaElement }): Promise<void> {
    try {
      await setRouteNotes(routeId, e.currentTarget.value, plan);
    } catch {
      error = "Couldn't save the planning notes on this device.";
    }
  }

  // Signed out, hikes saved to an account are shown but read-only: anyone may hold the phone.
  let anyLocked = $derived($hikes.some((h) => isLocked(h, $viewer)));

  // ---- "Still there?" ----
  // Asked once, right after a hike here ends or is logged: the reader has just been on the route,
  // so what others reported is worth checking. Nothing is sent unless an answer is tapped.
  // Only for a hike dated (logged) or started (finished) today or yesterday: "Still there" from
  // someone who was here last month would mark a report as freshly confirmed when nobody has seen it lately.
  function recent(date: string | null): boolean {
    if (!date) return false;
    const y = new Date();
    y.setDate(y.getDate() - 1);
    return date === localDate() || date === localDate(y);
  }
  let stillThere = $state<PublicReport[]>([]);
  let stAnswers = $state<Record<string, Answer>>({});
  let stError = $state('');
  let stNow = $state(new Date());
  let askedFor = 0;
  async function askStillThere(): Promise<void> {
    const me = $session?.id;
    if (!me) return; // answering needs an account
    const ask = ++askedFor;
    const r = await loadRouteReports(routeId);
    if (ask !== askedFor || typeof r === 'string') return;
    // Own: every report the server knows as ours, and any of ours still waiting to send.
    const own = new Set([...r.mineIds, ...r.mineHeld.map((h) => h.id),
      ...$pendingOutbox.flatMap((i) => (i.kind === 'report' ? [i.id] : []))]);
    stNow = new Date();
    stAnswers = {};
    stError = '';
    stillThere = r.active.filter((x) => !own.has(x.id));
  }
  async function answerStillThere(id: string, a: Answer): Promise<void> {
    stError = '';
    try {
      await answerReport(id, a);
      stAnswers = { ...stAnswers, [id]: a };
    } catch {
      stError = "Couldn't save that answer on this device.";
    }
  }
  function closeStillThere(): void {
    askedFor++;
    stillThere = [];
  }
  let stQueued = $derived(new Map($pendingOutbox.flatMap((i) => (i.kind === 'confirmation' ? [[i.reportId, i] as const] : []))));

  const clip = (s: string) => (s.length > 140 ? `${s.slice(0, 140)}…` : s);
</script>

{#snippet hikeForm()}
  <form class="form" onsubmit={save}>
    <div class="field">
      <label for="hl-date">Date</label>
      <input id="hl-date" class="ks-input" type="date" min={MIN_DATE} max={maxDate} bind:value={fDate} disabled={fUnknown} />
      <label class="check">
        <span>I don't remember the date</span>
        <input type="checkbox" role="switch" class="ks-switch" bind:checked={fUnknown} onchange={() => { if (fUnknown) fDate = ''; }} />
      </label>
    </div>
    <div class="field">
      <label for="hl-description">Description</label>
      <textarea id="hl-description" class="ks-input" rows="3" maxlength={HIKE_DESCRIPTION_MAX} bind:value={fDescription}></textarea>
      <p class="hint">What friends will read. Your notes stay private.</p>
    </div>
    <div class="field">
      <label for="hl-notes">Private notes</label>
      <textarea id="hl-notes" class="ks-input" rows="3" maxlength="5000" bind:value={fNotes}></textarea>
    </div>
    <div class="field">
      <span class="label" id="hl-vis">Who can see this hike</span>
      <div class="ks-choice" role="radiogroup" aria-labelledby="hl-vis" onchange={() => (fPicked = true)}>
        <label><input type="radio" name="hl-vis" value="PRIVATE" bind:group={fVis} />Just me</label>
        <label><input type="radio" name="hl-vis" value="FRIENDS" bind:group={fVis} />Friends</label>
        <label><input type="radio" name="hl-vis" value="PUBLIC" bind:group={fVis} />Everyone</label>
      </div>
      <p class="hint">{whoSees(fVis, { byHand: byHand(fTimes), from: isToCome(fTimes) ? fTimes.date : null, signedOut: !$session })}</p>
    </div>
    {#if canLead}<HideEndsSwitch bind:checked={fEnds.hidden} hike={formHike} /><RouteFirstSwitch bind:checked={fRouteFirst} />{/if}
    <p class="hint">Your notes are always private. Reviews are public; the month of a hike shared with Everyone shows on its review.</p>
    <div class="row">
      <button type="submit" class="primary">Save hike</button>
      <button type="button" onclick={closeForm}>Cancel</button>
    </div>
  </form>
{/snippet}

<section class="hikelog">
  {#if activeHere && active}
    <p class="since">Hike in progress since {formatTime(active.startedAt ?? active.updatedAt)}</p>
    {#if notRecording}
      <p class="err" role="alert">{notRecording}</p>
      <button type="button" class="wide" onclick={() => void resumeRecording().catch((e) => console.warn('hike: recording', e))}>Try recording again</button>
    {/if}
    <button type="button" class="wide primary" onclick={() => openEnding('finish')}>End hike</button>
    <button type="button" class="wide" onclick={() => openEnding('discard')}>Discard this hike</button>
    {#if $session}
      <button type="button" class="wide" onclick={() => onreport?.()}>Report something</button>
    {:else if apiBaseUrl()}
      <a class="btn wide" href="{base}/account">Sign in to report what you see.</a>
    {/if}
  {:else if activeElsewhere && active?.routeId === null}
    <p class="since">You're on another hike: {ownTitle(active)}.</p>
    <button type="button" class="wide" onclick={() => openEnding('finish', true)}>End that hike and start here</button>
  {:else if activeElsewhere && active}
    <p class="since">You're on a hike on another route.</p>
    <a class="btn wide" href="{base}/route/{active.routeId}">Go to it</a>
    <button type="button" class="wide" onclick={() => openEnding('finish', true)}>End that hike and start here</button>
  {:else}
    {#if finished && finishedId}
      <div class="done">
        <p class="since" role="status">Hike ended. Nice one.</p>
        <a class="summary-link" href={hikeSummaryHref(base, finishedId)}>See the summary</a>
      </div>
    {/if}
    {#if finishedHike && !finishedHike.review && !isLocked(finishedHike, $viewer) && formFor === null && canReview(finishedHike, today)}
      <button type="button" class="wide" onclick={() => openReview(finishedHike)}>Review the route</button>
    {/if}
    <button type="button" class="wide primary" onclick={() => openSheet()}>Start hike</button>
  {/if}
  {#if sheet}
    <StartHikeSheet route={route ?? { id: routeId, title: '' }} {coords} {ready} {lineNote} candidates={others.routeId === routeId ? others.list : []}
      onhiking={() => void loadOthers()}
      journalPlan={plan} onstart={(r) => void start(r)} onclose={() => (sheet = false)} />
  {/if}
  {#if ending}
    <EndHikeSheet hikeId={ending.id} start={ending.start} onfinished={onFinished} ondiscarded={onDiscarded} onclose={() => (ending = null)} />
  {/if}
  {#if stillThere.length}
    <section class="still" aria-labelledby="hl-still">
      <h3 id="hl-still">Still there?</h3>
      <p class="hint">You've just been here. Is what others reported still there?</p>
      <ul class="still-list">
        {#each stillThere as r (r.id)}
          <li style="--pin: {CATEGORY_COLOURS[r.category]}">
            <p class="still-cat">{CATEGORY_LABELS[r.category]}</p>
            <p class="hint">Seen {formatAge(r.observedAt, stNow)}</p>
            {#if r.note}<p class="notes">{clip(r.note)}</p>{/if}
            <div class="answers" role="group" aria-label="Is it still there?">
              {#each ANSWERS as a (a.value)}
                <button type="button" aria-pressed={!stQueued.get(r.id)?.error && stAnswers[r.id] === a.value}
                  onclick={() => answerStillThere(r.id, a.value)}>{a.label}</button>
              {/each}
            </div>
            {#if stAnswers[r.id] && stQueued.get(r.id)?.error}
              <p class="err" role="alert">{stQueued.get(r.id)?.error}</p>
            {:else if stAnswers[r.id] && stQueued.has(r.id)}
              <p class="hint" role="status">Will send when you have signal</p>
            {/if}
          </li>
        {/each}
      </ul>
      {#if stError}<p class="err" role="alert">{stError}</p>{/if}
      <button type="button" class="wide" onclick={closeStillThere}>{Object.keys(stAnswers).length ? 'Done' : 'Skip'}</button>
    </section>
  {/if}
  {#if error}<p class="err" role="alert">{error}</p>{/if}

  {#if $hikes.length}
    <button type="button" class="disclosure" aria-expanded={formFor === 'new'}
      disabled={formFor !== null} onclick={openNew}>Log a past hike</button>
    {#if formFor === 'new'}{@render hikeForm()}{/if}
  {/if}

  <h2>Hikes here</h2>
  {#if $hikes.length === 0}
    <!-- None yet: Log a past hike is the one way on, and its form opens in its place. -->
    {#if formFor === 'new'}
      {@render hikeForm()}
    {:else if $moveState === 'failed'}
      <EmptyState text="The hikes here can't be shown yet. Open Hikes and choose Try again." />
    {:else if $journalUnreadable}
      <HikesUnread />
    {:else if !$journalLoaded}
      <p class="hint" role="status">Loading…</p>
    {:else}
      <EmptyState text="You haven't logged this route yet." action={formFor === null ? { label: 'Log a past hike', run: openNew } : undefined} />
    {/if}
  {:else}
    {#if anyLocked}<p class="hint">Sign in to change hikes saved to your account.</p>{/if}
    <ul class="hikes">
      {#each $hikes as h (h.id)}
        <li>
          {#if formFor === h.id}
            {@render hikeForm()}
          {:else if formFor === `review:${h.id}`}
            <div class="head"><strong>{h.date ? formatDate(h.date) : 'Date not recorded'}</strong></div>
            <ReviewForm review={h.review} {graded} {gradeLevel}
              onsave={(r) => saveReview(h.id, r)} oncancel={closeForm} />
            {#if reviewError}<p class="err" role="alert">{reviewError}</p>{/if}
          {:else}
            <div class="head">
              {#if active?.id === h.id}<strong>{h.date ? formatDate(h.date) : 'Date not recorded'}</strong>
              {:else}<a class="day" href={hikeSummaryHref(base, h.id)}>{h.date ? formatDate(h.date) : 'Date not recorded'}</a>{/if}
              {#if active?.id === h.id}<span class="tag">In progress</span>{/if}
            </div>
            {#if h.notes}<p class="notes">{clip(h.notes)}</p>{/if}
            <SharedLine hike={h} />
            <NotTaken hike={h} />
            {#if h.review}<p class="review-line">{reviewSummary(h.review)}</p>{/if}
            {#if h.syncError}<p class="err">Couldn't sync: {h.syncError}</p>
            {:else}
              {#if !isLocked(h, $viewer) && lineNotSent(h.line)}<p class="err">{lineNotSent(h.line)}</p>{/if}
              {#if h.pending && $syncState.status !== 'off'}
                <p class="hint">{$syncState.status === 'offline' ? 'Will send when you have signal' : 'Not synced yet'}</p>
              {/if}
            {/if}
            {#if isLocked(h, $viewer)}
              <!-- read-only: the hint above the list says why -->
            {:else}
              <div class="row">
                <button type="button" disabled={formFor !== null} onclick={() => openEdit(h)}>Edit</button>
                {#if canReview(h, today)}
                  <button type="button" disabled={formFor !== null} onclick={() => openReview(h)}
                    aria-label="{h.review ? 'Edit review' : 'Add review'}, hike on {h.date ? formatDate(h.date) : 'Date not recorded'}">
                    {h.review ? 'Edit review' : 'Add review'}
                  </button>
                {/if}
                <!-- One under way is discarded instead, above: that ends its recording too. -->
                {#if active?.id !== h.id}<DeleteHike hike={h} small />{/if}
              </div>
            {/if}
            {#if canReview(h, today)}
              <HikePhotos hike={h} track={$savedTracks.find((t) => t.id === h.line?.fileId) ?? null} editable={!isLocked(h, $viewer)} />
            {/if}
          {/if}
        </li>
      {/each}
    </ul>
  {/if}

  <!-- Folded until there are notes: it sits under Start hike now, above the map. -->
  <details class="plan-notes" bind:open={notesOpen}>
    <summary>Planning notes</summary>
    <label class="sr" for="hl-plan">Planning notes</label>
    <textarea id="hl-plan" class="ks-input" rows="3" value={planningNotes} onchange={saveNotes}></textarea>
    <p class="hint">Only on this device for now.</p>
  </details>
</section>

<style>
  .hikelog { margin-top: 1.5rem; display: grid; gap: 0.6rem; }
  h2 { margin: 1rem 0 0; font-size: var(--ks-text-lg); }
  .plan-notes { display: grid; gap: 0.6rem; }
  .plan-notes > summary {
    display: flex; align-items: center; gap: 0.6rem; min-height: 48px; font-weight: 600; list-style: none;
  }
  .plan-notes > summary::-webkit-details-marker { display: none; }
  .plan-notes > summary::after {
    content: ''; width: 0.45rem; height: 0.45rem; border-right: 2px solid currentColor; border-bottom: 2px solid currentColor;
    transform: translateY(-25%) rotate(45deg);
  }
  .plan-notes[open] > summary::after { transform: translateY(25%) rotate(-135deg); }
  button, .btn {
    min-height: 48px; padding: 0 1rem; font: inherit; cursor: pointer; box-sizing: border-box;
    border: 0; border-radius: 999px;
    background: var(--ks-page-tonal); color: inherit; display: inline-flex; align-items: center; justify-content: center;
    text-decoration: none;
  }
  .wide { width: 100%; }
  .primary { background: var(--ks-accent-fill); color: #fff; font-weight: 600; }
  .disclosure { width: 100%; }
  button:focus-visible, .btn:focus-visible, input:focus-visible, textarea:focus-visible {
    outline: 3px solid var(--ks-focus); outline-offset: 2px;
  }
  .since { margin: 0; font-weight: 600; }
  .done { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0 0.6rem; }
  .summary-link { display: inline-flex; align-items: center; min-height: 48px; font-weight: 600; color: var(--ks-accent-text); }
  .summary-link:focus-visible { outline: 3px solid var(--ks-focus); outline-offset: 2px; }
  .err { margin: 0; color: var(--ks-error); font-size: var(--ks-text-md); }
  .hint { margin: 0; font-size: var(--ks-text-sm); opacity: 0.75; }
  .form { display: grid; gap: 0.75rem; }
  .field { display: grid; gap: 0.3rem; }
  .field > label:not(.check), .field > .label { font-weight: 600; }
  textarea { min-height: 6rem; resize: vertical; }
  /* A field added to the form without .ks-input (a merge, say) still looks like one. */
  .form :global(:is(textarea, input[type='date'], input[type='text']):not(.ks-input)) {
    width: 100%; min-height: 48px; padding: 0.4rem 0.85rem; box-sizing: border-box;
    border: 1px solid var(--ks-page-outline); border-radius: 12px;
    background: var(--ks-page); color: inherit; font: inherit;
  }
  input[type='date']:disabled { opacity: 0.5; }
  .check { display: flex; align-items: center; justify-content: space-between; gap: 0.6rem; min-height: 48px; }
  .ks-choice { justify-self: start; }
  .row { display: flex; gap: 0.5rem; flex-wrap: wrap; align-items: center; }
  .hikes { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.6rem; }
  .hikes li { padding: 0.25rem 0.6rem; border-left: 3px solid var(--ks-accent-fill); display: grid; gap: 0.3rem; }
  .head { display: flex; gap: 0.6rem; align-items: baseline; }
  .day { display: inline-flex; align-items: center; min-height: 44px; font-weight: 700; color: inherit; text-underline-offset: 2px; }
  .day:focus-visible { outline: 3px solid var(--ks-focus); outline-offset: 2px; }
  .tag { font-size: var(--ks-text-sm); padding: 0 0.4rem; border: 1px solid var(--ks-accent-text); border-radius: 0.3rem; color: var(--ks-accent-text); }
  .notes { margin: 0; }
  .review-line { margin: 0; font-weight: 600; }
  .still { display: grid; gap: 0.6rem; padding: 0.75rem; border-radius: 12px;
    border: 1px solid var(--ks-page-outline); }
  .still h3 { margin: 0; }
  .still-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.9rem; }
  .still-list li { padding: 0.25rem 0.6rem; border-left: 4px solid var(--pin); display: grid; gap: 0.25rem; }
  .still-cat { margin: 0; font-weight: 600; }
  .still .notes { overflow-wrap: anywhere; white-space: pre-wrap; }
  .answers { display: flex; gap: 0.4rem; }
  .answers button { flex: 1 1 0; padding: 0 0.5rem; }
  button[aria-pressed='true'] { background: var(--ks-accent-fill); color: #fff; font-weight: 600; }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
</style>

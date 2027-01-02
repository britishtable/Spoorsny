import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { get } from 'svelte/store';
import 'fake-indexeddb/auto';
const native = vi.hoisted(() => ({ on: false, shareExport: vi.fn(), shareBlob: vi.fn(), shareLog: vi.fn() }));
vi.mock('$lib/native/flag', () => ({ get NATIVE() { return native.on; } }));
vi.mock('$lib/native/export', () => ({ shareExport: native.shareExport, shareBlob: native.shareBlob }));
vi.mock('$lib/native/track-health', () => ({ shareRecordingLog: native.shareLog }));
import Page from './+page.svelte';
import { hikes, journalLoaded, viewer, replaceAll, logHike } from '$lib/journal/store';
import { serialize, serializeOld } from '$lib/journal/io';
import { hikeOf, trackOf } from '$lib/library/fixtures';
import { ownHikes, ownRoutes } from '$lib/library/store';
import { clearLibrary, seed } from '$lib/library/seed-fixtures';
import { failMove, movedAgain } from '$lib/library/failed-move-fixture';
import { moveStores } from '$lib/library/move-stores';
import { getAllHikes } from '$lib/journal/db';
import { trackRecords } from '$lib/tracks/store';
import { configureSession, restoreSession, defaultHikeVisibility, type StoredSession } from '$lib/account/session';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Signed in as u1; the server answers a PATCH of /me with `answer`. */
function signedIn(answer: (vis: string) => Response | Promise<Response>) {
  const s: StoredSession = {
    accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r',
    user: { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' }
  };
  const patches: unknown[] = [];
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = input instanceof Request ? input : new Request(input, init);
    const body = await req.json();
    patches.push(body);
    return answer(body.defaultHikeVisibility);
  }) as typeof fetch;
  configureSession({ storage: { load: () => s, save: () => {}, clear: () => {} }, fetch: f, baseUrl: 'http://srv' });
  restoreSession();
  return patches;
}

beforeEach(async () => {
  native.on = false;
  native.shareExport.mockReset().mockResolvedValue(undefined);
  native.shareBlob.mockReset().mockResolvedValue(undefined);
  native.shareLog.mockReset().mockResolvedValue(undefined);
  await clearLibrary();
  configureSession({ baseUrl: 'http://srv' });
});

describe('settings', () => {
  it('imports a v1 file and shows the converted hike in the store', async () => {
    render(Page);
    const json = JSON.stringify({
      version: 1, exportedAt: '',
      entries: [{ routeId: 'r1', done: true, date: '2026-07-01', notes: 'imported' }]
    });
    const file = new File([json], 'journal.json', { type: 'application/json' });
    vi.spyOn(file, 'text').mockResolvedValue(json);
    const input = screen.getByLabelText(/import file/i) as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [file] });
    await fireEvent.change(input);
    await fireEvent.click(screen.getByRole('button', { name: /apply import/i }));
    await waitFor(() => expect(get(hikes).size).toBe(1));
    const [h] = [...get(hikes).values()];
    expect(h).toMatchObject({ routeId: 'r1', date: '2026-07-01', pending: true, owner: null });
  });

  it('Replace explains what it removes and asks before doing it', async () => {
    await logHike({ routeId: 'r1', date: '2026-01-01', notes: 'keep me' });
    await logHike({ routeId: 'r2', date: '2026-01-02', notes: 'me too' });
    render(Page);
    const text = JSON.stringify({ version: 1, exportedAt: '', entries: [{ routeId: 'r9', done: true, date: '2026-07-01', notes: 'file' }] });
    const file = new File([text], 'journal.json', { type: 'application/json' });
    vi.spyOn(file, 'text').mockResolvedValue(text);
    const input = screen.getByLabelText(/import file/i) as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [file] });
    await fireEvent.change(input);
    await fireEvent.click(screen.getByLabelText('Replace'));
    await fireEvent.click(screen.getByRole('button', { name: /apply import/i }));
    const ask = await screen.findByRole('alertdialog');
    expect(ask.textContent).toContain('2 hikes');
    expect(ask.textContent).toMatch(/can't be undone/);
    // Nothing has changed yet.
    expect(get(hikes).size).toBe(2);
    await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(get(hikes).size).toBe(2);
    await fireEvent.click(screen.getByRole('button', { name: /apply import/i }));
    await fireEvent.click(await screen.findByRole('button', { name: 'Replace them' }));
    await waitFor(() => expect([...get(hikes).values()].map((h) => h.routeId)).toEqual(['r9']));
  });

  it('signed out, a recording a file brings without its hike becomes one at once', async () => {
    journalLoaded.set(true);
    render(Page);
    const t = trackOf({ id: 'brought', name: 'Morning' });
    const text = serializeOld({ hikes: [], routeNotes: [], lines: [t] });
    const file = new File([text], 'spoorsny-data.json', { type: 'application/json' });
    vi.spyOn(file, 'text').mockResolvedValue(text);
    const input = screen.getByLabelText(/import file/i) as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [file] });
    await fireEvent.change(input);
    await fireEvent.click(screen.getByRole('button', { name: /apply import/i }));
    await waitFor(() => expect(get(hikes).get('brought')).toMatchObject({ line: { fileId: 'brought' }, title: 'Morning', visibility: 'PRIVATE' }));
  });

  describe('Replace and the lines of the hikes it removes', () => {
    beforeEach(() => viewer.set(null));
    afterEach(() => viewer.set(null));
    const live = () => get(trackRecords).filter((t) => !t.deleted).map((t) => t.id).sort();
    async function replaceWith(text: string) {
      render(Page);
      const file = new File([text], 'spoorsny-data.json', { type: 'application/json' });
      vi.spyOn(file, 'text').mockResolvedValue(text);
      const input = screen.getByLabelText(/import file/i) as HTMLInputElement;
      Object.defineProperty(input, 'files', { value: [file] });
      await fireEvent.change(input);
      await fireEvent.click(screen.getByLabelText('Replace'));
      await fireEvent.click(screen.getByRole('button', { name: /apply import/i }));
      expect((await screen.findByRole('alertdialog')).textContent).toContain('Hikes not in the file are deleted from this phone, with their lines.');
      await fireEvent.click(screen.getByRole('button', { name: 'Replace them' }));
      await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: /apply import/i }).disabled).toBe(true));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    }
    const none = serialize({ hikes: [], routeNotes: [] });

    it('deletes them, recorded and imported, and leaves what no removed hike has', async () => {
      await seed([hikeOf({ id: 'h1', trackId: 'recorded' }), hikeOf({ id: 'h2', trackId: 'imported' })],
        [trackOf({ id: 'recorded' }), trackOf({ id: 'imported', source: 'imported' }), trackOf({ id: 'plan', source: 'imported' })]);
      await replaceWith(none);
      expect(live()).toEqual(['plan']);
      expect(get(hikes).size).toBe(0);
      expect(get(ownRoutes).map((t) => t.id)).toEqual(['plan']);
    });

    it('keeps one the file has, and one a hike in the file points at', async () => {
      const ids = ['in-file', 'pointed-at', 'neither'];
      await seed(ids.map((id) => hikeOf({ id: `h-${id}`, trackId: id })), ids.map((id) => trackOf({ id })));
      const t = trackOf({ id: 'in-file' });
      await replaceWith(serializeOld({ hikes: [hikeOf({ id: 'theirs', trackId: 'pointed-at' })], routeNotes: [], lines: [t] }));
      expect(live()).toEqual(['in-file', 'pointed-at']);
      expect(get(ownHikes).find((o) => o.hike.id === 'theirs')?.line?.id).toBe('pointed-at');
    });

    it('signed in, deletes them from the account too, one not downloaded yet with them, and nothing comes back', async () => {
      journalLoaded.set(true);
      viewer.set('u1');
      await seed([hikeOf({ id: 't1', trackId: 't1', owner: 'u1' }), hikeOf({ id: 'h2', trackId: 'on-its-way', owner: 'u1' })],
        [trackOf({ id: 't1', owner: 'u1', uploaded: true }), trackOf({ id: 'on-its-way', owner: 'u1', uploaded: true, needsFile: true, segments: [] })]);
      await replaceWith(none);
      expect(live()).toEqual([]);
      expect([...get(hikes).values()].map((h) => [h.id, h.deleted, h.pending, h.line]).sort()).toEqual([['h2', true, true, null], ['t1', true, true, null]]);
      expect(get(ownRoutes)).toEqual([]);
    });

    it("signed out, leaves an account's hikes, lines and routes alone", async () => {
      await seed([hikeOf({ id: 'h-a', trackId: 'walked', owner: 'user-a' }), hikeOf({ id: 'mine', trackId: 't1' })],
        [trackOf({ id: 'walked', owner: 'user-a' }), trackOf({ id: 'theirs', source: 'imported', owner: 'user-a' }), trackOf({ id: 't1' })]);
      await replaceWith(none);
      expect(live()).toEqual(['theirs', 'walked']);
      expect([...get(hikes).keys()]).toEqual(['h-a']);
    });

    const ask = async (how: 'Merge' | 'Replace') => {
      render(Page);
      const file = new File([none], 'x.json');
      vi.spyOn(file, 'text').mockResolvedValue(none);
      const input = screen.getByLabelText(/import file/i) as HTMLInputElement;
      Object.defineProperty(input, 'files', { value: [file] });
      await fireEvent.change(input);
      await fireEvent.click(screen.getByLabelText(how));
      await fireEvent.click(screen.getByRole('button', { name: /apply import/i }));
    };

    it('asks about the hikes that are on the device, whatever has been read of them', async () => {
      await seed([hikeOf({ id: 'h1', trackId: 't1' })], [trackOf({ id: 't1' })]);
      hikes.set(new Map());
      await ask('Replace');
      expect((await screen.findByRole('alertdialog')).textContent).toMatch(/1 hike\b/);
    });

    it.each(['Merge', 'Replace'] as const)('%s is refused, and said why, while the update could not be finished', async (how) => {
      await failMove([hikeOf({ id: 'h1', trackId: 't1' })], [trackOf({ id: 't1' })]);
      await ask(how);
      expect((await screen.findByRole('alert')).textContent).toBe('The update could not be finished, so this cannot be saved yet. Open Hikes and choose Try again.');
      expect(screen.queryByRole('alertdialog')).toBeNull();
      await movedAgain(moveStores);
      expect((await getAllHikes()).map((x) => x.id)).toEqual(['h1']);
    });

    it('removes no hike when it cannot all be written, and says so', async () => {
      await seed([hikeOf({ id: 'h1', trackId: 't1' })], [trackOf({ id: 't1' })]);
      const boom = vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(() => { throw new Error('disk full'); });
      render(Page);
      const file = new File([none], 'x.json');
      vi.spyOn(file, 'text').mockResolvedValue(none);
      const input = screen.getByLabelText(/import file/i) as HTMLInputElement;
      Object.defineProperty(input, 'files', { value: [file] });
      await fireEvent.change(input);
      await fireEvent.click(screen.getByLabelText('Replace'));
      await fireEvent.click(screen.getByRole('button', { name: /apply import/i }));
      await fireEvent.click(await screen.findByRole('button', { name: 'Replace them' }));
      expect(await screen.findByText('disk full')).toBeTruthy();
      expect([...get(hikes).keys()]).toEqual(['h1']);
      expect(live()).toEqual(['t1']);
      boom.mockRestore();
    });
  });

  it('changing the file or the mode puts the Replace question away', async () => {
    await logHike({ routeId: 'r1', date: '2026-01-01', notes: 'keep me' });
    render(Page);
    const text = JSON.stringify({ version: 1, exportedAt: '', entries: [{ routeId: 'r9', done: true, date: '2026-07-01', notes: 'file' }] });
    const pick = async () => {
      const file = new File([text], 'journal.json', { type: 'application/json' });
      vi.spyOn(file, 'text').mockResolvedValue(text);
      const input = screen.getByLabelText(/import file/i) as HTMLInputElement;
      Object.defineProperty(input, 'files', { value: [file], configurable: true });
      await fireEvent.change(input);
    };
    await pick();
    await fireEvent.click(screen.getByLabelText('Replace'));
    await fireEvent.click(screen.getByRole('button', { name: /apply import/i }));
    await screen.findByRole('alertdialog');
    await fireEvent.click(screen.getByLabelText('Merge'));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await fireEvent.click(screen.getByLabelText('Replace'));
    await fireEvent.click(screen.getByRole('button', { name: /apply import/i }));
    await screen.findByRole('alertdialog');
    await pick();
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(get(hikes).size).toBe(1);
  });

  it.each([[0, null], [1, '1 line could not be read from the file.'], [2, '2 lines could not be read from the file.']])('says how many lines of a file could not be read: %i', async (n, said) => {
    render(Page);
    const bad = Array.from({ length: n }, (_, i) => ({ id: `r${i}`, name: 'Bad', source: 'imported', addedAt: 1, gpx: 'not gpx' }));
    const text = JSON.stringify({ ...JSON.parse(serialize({ hikes: [], routeNotes: [] })), routes: bad });
    const file = new File([text], 'spoorsny-data.json', { type: 'application/json' });
    vi.spyOn(file, 'text').mockResolvedValue(text);
    const input = screen.getByLabelText(/import file/i) as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [file] });
    await fireEvent.change(input);
    const apply = screen.getByRole<HTMLButtonElement>('button', { name: /apply import/i });
    await fireEvent.click(apply);
    await waitFor(() => expect(apply.disabled).toBe(true));
    expect(screen.queryByText(/could not be read from the file/)?.textContent ?? null).toBe(said);
    // It was said of that file.
    await fireEvent.change(input);
    await waitFor(() => expect(screen.queryByText(/could not be read from the file/)).toBeNull());
  });

  it('importing a version 3 file puts back its routes', async () => {
    const { trackGpx, trackRecords, loadTracks } = await import('$lib/tracks/store');
    render(Page);
    const id = crypto.randomUUID();
    const gpx = trackGpx({ name: 'Back', segments: [[[18.4, -33.9, 10, null], [18.41, -33.91, 20, null]]], marks: [] });
    const json = JSON.stringify({ version: 3, exportedAt: '', hikes: [], routeNotes: [], tracks: [{ id, name: 'Back', source: 'imported', addedAt: 5, gpx }] });
    const file = new File([json], 'spoorsny-data.json', { type: 'application/json' });
    vi.spyOn(file, 'text').mockResolvedValue(json);
    const input = screen.getByLabelText(/import file/i) as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [file] });
    await fireEvent.change(input);
    await fireEvent.click(screen.getByRole('button', { name: /apply import/i }));
    await loadTracks();
    await waitFor(() => expect(get(trackRecords).find((t) => t.id === id)).toMatchObject({ name: 'Back', pending: true, owner: null }));
  });

  it('exports version 5 under spoorsny-data.json', async () => {
    await logHike({ routeId: 'r1', date: '2026-07-01', notes: 'n' });
    let blob: Blob | undefined;
    URL.createObjectURL = vi.fn((b: Blob) => { blob = b; return 'blob:x'; });
    URL.revokeObjectURL = vi.fn();
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
    render(Page);
    await fireEvent.click(screen.getByRole('button', { name: /export my data/i }));
    await waitFor(() => expect(names).toEqual(['spoorsny-data.json']));
    const text = await new Promise<string>((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result as string);
      r.readAsText(blob!);
    });
    const out = JSON.parse(text);
    expect(out.version).toBe(5);
    expect(out.hikes).toHaveLength(1);
  });

  it("exports only the viewer's hikes, not another account's", async () => {
    const base = {
      title: '', description: '', hideEnds: false, line: null, distanceM: null, ascentM: null, movingS: null, visible: false,
      date: null, notes: '', visibility: 'PRIVATE', notesVisibility: 'PRIVATE', startedAt: null,
      finishedAt: null, updatedAt: '2026-01-01T00:00:00.000Z', deleted: false, pending: false
    } as const;
    await replaceAll({
      hikes: [{ ...base, id: 'a', routeId: 'r1', owner: 'u1' }, { ...base, id: 'b', routeId: 'r2', owner: 'u2' }],
      routeNotes: [{ routeId: 'r1', notes: 'mine', updatedAt: 't', owner: 'u1' }, { routeId: 'r2', notes: 'theirs', updatedAt: 't', owner: 'u2' }]
    });
    viewer.set('u1');
    let blob: Blob | undefined;
    URL.createObjectURL = vi.fn((b: Blob) => { blob = b; return 'blob:x'; });
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    render(Page);
    await fireEvent.click(screen.getByRole('button', { name: /export my data/i }));
    await waitFor(() => expect(blob).toBeDefined());
    const text = await new Promise<string>((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result as string);
      r.readAsText(blob!);
    });
    viewer.set(null);
    expect(JSON.parse(text).hikes.map((x: { id: string }) => x.id)).toEqual(['a']);
    expect(JSON.parse(text).routeNotes.map((x: { notes: string }) => x.notes)).toEqual(['mine']);
  });

  it("signed out, exports only unowned hikes: an account's hikes stay locked", async () => {
    const base = {
      title: '', description: '', hideEnds: false, line: null, distanceM: null, ascentM: null, movingS: null, visible: false,
      date: null, notes: '', visibility: 'PRIVATE', notesVisibility: 'PRIVATE', startedAt: null,
      finishedAt: null, updatedAt: '2026-01-01T00:00:00.000Z', deleted: false, pending: false
    } as const;
    await replaceAll({
      hikes: [{ ...base, id: 'a', routeId: 'r1', owner: 'u1' }, { ...base, id: 'free', routeId: 'r2', owner: null }],
      routeNotes: []
    });
    viewer.set(null);
    let blob: Blob | undefined;
    URL.createObjectURL = vi.fn((b: Blob) => { blob = b; return 'blob:x'; });
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    render(Page);
    await fireEvent.click(screen.getByRole('button', { name: /export my data/i }));
    await waitFor(() => expect(blob).toBeDefined());
    const text = await new Promise<string>((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result as string);
      r.readAsText(blob!);
    });
    expect(JSON.parse(text).hikes.map((x: { id: string }) => x.id)).toEqual(['free']);
  });

  it('says that the file holds all of each recording, what is outside a hike\'s start and end included', async () => {
    const { container } = render(Page);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Export my data' })).toBeTruthy());
    expect((container.textContent ?? '').replace(/\s+/g, ' ')).toContain(
      "A file of your hikes, routes to follow, route notes and comments, to keep or to move to another phone. It holds all of each recording, including what is outside a hike's start and end.");
  });

  it('Export everything works while the move has failed: the old stores, as version 3', async () => {
    await failMove([hikeOf({ id: 'h1', trackId: 't1', title: 'Old walk' }), hikeOf({ id: 'theirs', owner: 'u2' })], [trackOf({ id: 't1' }), trackOf({ id: 'r1', source: 'imported' })]);
    let blob: Blob | undefined;
    URL.createObjectURL = vi.fn((b: Blob) => { blob = b; return 'blob:x'; });
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    render(Page);
    await fireEvent.click(screen.getByRole('button', { name: /export my data/i }));
    await waitFor(() => expect(blob).toBeDefined());
    const text = await new Promise<string>((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result as string);
      r.readAsText(blob!);
    });
    const out = JSON.parse(text);
    expect(out.version).toBe(3);
    expect(out.hikes).toMatchObject([{ id: 'h1', trackId: 't1', title: 'Old walk' }]);
    expect(out.tracks.map((t: { id: string }) => t.id).sort()).toEqual(['r1', 't1']);
    await movedAgain(moveStores);
  });

  it('offers no recording log on the website, which does not record', () => {
    render(Page);
    expect(screen.queryByRole('button', { name: /share recording log/i })).toBeNull();
  });

  describe('in the Android app', () => {
    beforeEach(() => { native.on = true; });

    it('shares the recording log', async () => {
      render(Page);
      await fireEvent.click(screen.getByRole('button', { name: 'Share recording log' }));
      await waitFor(() => expect(native.shareLog).toHaveBeenCalledOnce());
    });

    it('says so when there is no recording log yet', async () => {
      native.shareLog.mockRejectedValue({ code: 'NO_LOG' });
      render(Page);
      await fireEvent.click(screen.getByRole('button', { name: 'Share recording log' }));
      await waitFor(() => expect(screen.getByText('There is no recording log yet. Record a hike first.')).toBeTruthy());
    });

    it('shares exactly the JSON the download would hold, and does not download', async () => {
      await logHike({ routeId: 'r1', date: '2026-07-01', notes: 'n' });
      const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      render(Page);
      await fireEvent.click(screen.getByRole('button', { name: /export my data/i }));
      await waitFor(() => expect(native.shareExport).toHaveBeenCalledOnce());
      const out = JSON.parse(native.shareExport.mock.calls[0][0]);
      expect(out.version).toBe(5);
      expect(out.hikes).toHaveLength(1);
      expect(click).not.toHaveBeenCalled();
      click.mockRestore();
    });

    it('a failed export shows the failure copy', async () => {
      native.shareExport.mockRejectedValue(new Error('boom'));
      render(Page);
      await fireEvent.click(screen.getByRole('button', { name: /export my data/i }));
      await screen.findByText("Couldn't export your data. Try again.");
    });

    it('a double tap starts one share', async () => {
      let release!: () => void;
      native.shareExport.mockImplementation(() => new Promise<void>((r) => { release = r; }));
      render(Page);
      const b = screen.getByRole('button', { name: /export my data/i });
      await fireEvent.click(b);
      await fireEvent.click(b);
      await waitFor(() => expect(native.shareExport).toHaveBeenCalledOnce());
      release();
      await waitFor(() => expect((b as HTMLButtonElement).disabled).toBe(false));
    });
  });

  it('shows no downloaded maps on the website, and lists them first in the app', async () => {
    const view = render(Page);
    expect(screen.queryByRole('heading', { name: 'Downloaded maps' })).toBeNull();
    const { configureRegionPacks, checkRegionPack } = await import('$lib/map/region-packs');
    const nothing = async () => null;
    configureRegionPacks(
      { exists: nothing, size: nothing, readText: nothing, download: async () => '', remove: async () => {}, toUrl: (u) => u, writeText: async () => {}, removeDir: async () => {}, moveDir: async () => {}, listDir: async () => [] },
      { regions: [{ id: 'cederberg', bytes: 29_426_618, version: 'v', files: [] }] }
    );
    await checkRegionPack('cederberg');
    const maps = await screen.findByRole('heading', { name: 'Downloaded maps' });
    const headings = screen.getAllByRole('heading', { level: 2 });
    expect(headings[0]).toBe(maps);
    expect(screen.getByRole('button', { name: 'Download (29 MB)' })).toBeTruthy();
    view.unmount();
  });

  it('shows "Send crash reports", on by default, and the switch turns them off', async () => {
    const { errorReports } = await import('$lib/errors/report');
    errorReports.set(true);
    render(Page);
    const sw = screen.getByRole('switch', { name: 'Send crash reports' }) as HTMLInputElement;
    expect(sw.checked).toBe(true);
    expect(screen.getByText('Sends what went wrong, with no position, hike or route line, or account details.')).toBeTruthy();
    await fireEvent.click(sw);
    expect(get(errorReports)).toBe(false);
    expect(localStorage.getItem('ks-error-reports')).toBe('0');
    errorReports.set(true);
  });

  it('signed out, there is no choice of who sees new hikes', () => {
    render(Page);
    expect(screen.queryByLabelText('Share new hikes with')).toBeNull();
  });

  it('signed in, "Share new hikes with" shows the default and saves a change', async () => {
    const patches = signedIn((vis) => json({ id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER', defaultHikeVisibility: vis }));
    render(Page);
    const select = screen.getByLabelText('Share new hikes with') as HTMLSelectElement;
    expect([...select.options].map((o) => [o.value, o.text])).toEqual([
      ['PRIVATE', 'Just me'], ['FRIENDS', 'Friends'], ['PUBLIC', 'Everyone']
    ]);
    expect(select.value).toBe('FRIENDS');
    await fireEvent.change(select, { target: { value: 'PUBLIC' } });
    await waitFor(() => expect(get(defaultHikeVisibility)).toBe('PUBLIC'));
    expect(patches).toEqual([{ defaultHikeVisibility: 'PUBLIC' }]);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a change the server refuses says so and goes back to the previous value', async () => {
    signedIn(() => json({ detail: 'Not now.' }, 500));
    render(Page);
    const select = screen.getByLabelText('Share new hikes with') as HTMLSelectElement;
    await fireEvent.change(select, { target: { value: 'PRIVATE' } });
    expect((await screen.findByRole('alert')).textContent).toBe('Not now.');
    expect(select.value).toBe('FRIENDS');
    expect(get(defaultHikeVisibility)).toBe('FRIENDS');
  });
});

describe('settings: friends and privacy', () => {
  interface Server { searchable: boolean; blocked: { id: string; displayName: string; initials: string }[]; patchAnswer: (() => Response) | null; calls: string[]; patches: unknown[]; online: boolean }
  let server: Server;

  function signIn() {
    const s: StoredSession = {
      accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r',
      user: { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' }
    };
    const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = input instanceof Request ? input : new Request(input, init);
      if (!server.online) throw new TypeError('offline');
      const p = new URL(req.url).pathname;
      server.calls.push(`${req.method} ${p}`);
      if (p === '/api/v1/me') {
        const me = () => ({ id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER', defaultHikeVisibility: 'FRIENDS', searchable: server.searchable, friendsIntroSeen: true });
        if (req.method === 'PATCH') {
          const body = await req.json();
          server.patches.push(body);
          if (server.patchAnswer) return server.patchAnswer();
          server.searchable = body.searchable ?? server.searchable;
        }
        return json(me());
      }
      if (p === '/api/v1/blocks') return json(server.blocked);
      const one = p.match(/^\/api\/v1\/blocks\/([^/]+)$/);
      if (one && req.method === 'DELETE') {
        server.blocked = server.blocked.filter((b) => b.id !== one[1]);
        return new Response(null, { status: 204 });
      }
      return new Response(null, { status: 404 });
    }) as typeof fetch;
    configureSession({ storage: { load: () => s, save: () => {}, clear: () => {} }, fetch: f, baseUrl: 'http://srv' });
    restoreSession();
  }

  beforeEach(() => {
    server = { searchable: false, blocked: [], patchAnswer: null, calls: [], patches: [], online: true };
  });

  it('is not there when signed out', () => {
    render(Page);
    expect(screen.queryByRole('heading', { name: 'Friends and privacy' })).toBeNull();
    expect(screen.queryByRole('switch', { name: 'Let people find me by name' })).toBeNull();
  });

  it('comes directly after the setting for who sees new hikes', async () => {
    signIn();
    render(Page);
    const heading = await screen.findByRole('heading', { name: 'Friends and privacy' });
    const share = screen.getByLabelText('Share new hikes with').closest('section')!;
    expect(share.nextElementSibling).toBe(heading.closest('section'));
  });

  it('the switch shows what the server says, and saves a change', async () => {
    server.searchable = true;
    signIn();
    render(Page);
    const sw = (await screen.findByRole('switch', { name: 'Let people find me by name' })) as HTMLInputElement;
    await waitFor(() => expect(sw.checked).toBe(true));
    expect(screen.getByText('Off: only people with your invite link can add you.')).toBeTruthy();
    await fireEvent.click(sw);
    await waitFor(() => expect(server.patches).toEqual([{ searchable: false }]));
    expect(sw.checked).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a failed save puts the switch back and says why', async () => {
    signIn();
    render(Page);
    const sw = (await screen.findByRole('switch', { name: 'Let people find me by name' })) as HTMLInputElement;
    await waitFor(() => expect(server.calls).toContain('GET /api/v1/me'));
    server.patchAnswer = () => json({ detail: 'Not now.' }, 500);
    await fireEvent.click(sw);
    expect((await screen.findByRole('alert')).textContent).toBe('Not now.');
    expect(sw.checked).toBe(false);
  });

  it('with no signal, a failed save says so and leaves the switch as it was', async () => {
    signIn();
    render(Page);
    const sw = (await screen.findByRole('switch', { name: 'Let people find me by name' })) as HTMLInputElement;
    await waitFor(() => expect(server.calls).toContain('GET /api/v1/blocks'));
    server.online = false;
    await fireEvent.click(sw);
    expect((await screen.findByRole('alert')).textContent).toBe("Can't reach Spoorsny right now. Check your signal and try again.");
    expect(sw.checked).toBe(false);
  });

  it('says when nobody is blocked', async () => {
    signIn();
    render(Page);
    expect(await screen.findByText("You haven't blocked anyone.")).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Blocked people' })).toBeTruthy();
  });

  it('lists blocked people, and Unblock removes the row', async () => {
    server.blocked = [{ id: 'p1', displayName: 'Sam', initials: 'S' }, { id: 'p2', displayName: 'Zola', initials: 'Z' }];
    signIn();
    render(Page);
    const sam = (await screen.findByText('Sam')).closest('li') as HTMLElement;
    await fireEvent.click(screen.getByRole('button', { name: 'Unblock Sam' }));
    await waitFor(() => expect(screen.queryByText('Sam')).toBeNull());
    expect(server.calls).toContain('DELETE /api/v1/blocks/p1');
    expect(sam.isConnected).toBe(false);
    expect(screen.getByText('Zola')).toBeTruthy();
  });

  it('a failed Unblock keeps the row and says why', async () => {
    server.blocked = [{ id: 'p1', displayName: 'Sam', initials: 'S' }];
    signIn();
    render(Page);
    await screen.findByText('Sam');
    server.online = false;
    await fireEvent.click(screen.getByRole('button', { name: 'Unblock Sam' }));
    expect((await screen.findByRole('alert')).textContent).toBe("Can't reach Spoorsny right now. Check your signal and try again.");
    expect(screen.getByText('Sam')).toBeTruthy();
  });
});

describe('settings: the supporter badge', () => {
  const NAME = 'Show a supporter badge beside my name';
  const answer = (over: object) => ({
    premium: true, until: new Date(Date.now() + 86_400_000).toISOString(), state: 'ACTIVE', plan: 'YEARLY', source: 'PLAY', willRenew: true,
    limits: { photosPerHike: 100, photoBytes: 5_000_000_000 }, asOf: new Date().toISOString(), ...over
  });
  let stop: () => void = () => {};
  let shown: boolean[] = [];
  let up = true;
  afterEach(() => { stop(); localStorage.removeItem('spoorsny.premium:u1'); });

  async function signedInWith(over: object) {
    shown = [];
    up = true;
    const s: StoredSession = { accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r', user: { id: 'u1', displayName: 'T', initials: 'T', role: 'USER' } };
    configureSession({ storage: { load: () => s, save: () => {}, clear: () => {} }, baseUrl: 'http://srv',
      fetch: (async (r: Request) => {
        if (r.url.endsWith('/me/premium')) return json(answer(over));
        if (r.url.endsWith('/me/premium/supporter-badge')) {
          if (!up) throw new TypeError('offline');
          const { show } = await r.json();
          shown.push(show);
          return json(answer({ ...over, supporterBadge: show }));
        }
        return json({}, 404);
      }) as typeof fetch });
    restoreSession();
    const { premiumAnswer, startPremium } = await import('$lib/premium/entitlement');
    stop = startPremium();
    await waitFor(() => expect(get(premiumAnswer)).not.toBeNull());
    render(Page);
  }
  const badge = () => screen.queryByRole('switch', { name: NAME }) as HTMLInputElement | null;

  it('is offered to someone who pays, and saved on the server', async () => {
    await signedInWith({ supporterBadge: true });
    expect(badge()!.checked).toBe(true);
    await fireEvent.click(badge()!);
    await waitFor(() => expect(shown).toEqual([false]));
    await waitFor(() => expect(badge()!.disabled).toBe(false));
    expect(badge()!.checked).toBe(false);

    up = false;
    await fireEvent.click(badge()!);
    expect(await screen.findByText("Couldn't save that. Try again.")).toBeTruthy();
    expect(badge()!.checked).toBe(false);
  });

  it('is not there for anyone else', async () => {
    await signedInWith({ state: null, plan: null, source: null });
    expect(screen.getByRole('switch', { name: 'Let people find me by name' })).toBeTruthy();
    expect(badge()).toBeNull();
  });
});

describe('settings: larger text', () => {
  const norm = (s: string | null) => (s ?? '').replace(/\s+/g, ' ').trim();

  it('shows the row with its line, off by default, and the switch turns it on', async () => {
    const { largerText } = await import('$lib/text-scale');
    largerText.set(false);
    render(Page);
    const box = screen.getByRole('switch', { name: 'Larger text' }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(screen.getAllByText((_, el) => el?.tagName === 'P' &&
      norm(el.textContent) === "Makes the app's text bigger, on top of your phone's own size.")).toHaveLength(1);
    await fireEvent.click(box);
    expect(get(largerText)).toBe(true);
    largerText.set(false);
  });
});

describe('settings: alerts in your pocket', () => {
  const norm = (s: string | null) => (s ?? '').replace(/\s+/g, ' ').trim();

  it('is not offered on the website', () => {
    render(Page);
    expect(screen.queryByRole('switch', { name: 'Alerts in your pocket' })).toBeNull();
  });

  it('shows the row under Recording with its line, off by default, and the switch turns it on', async () => {
    native.on = true;
    const { pocketAlerts } = await import('$lib/hike/pocket');
    // Nothing was stored when the module was read, so it starts off.
    expect(localStorage.getItem('ks-pocket-alerts')).toBeNull();
    render(Page);
    const box = screen.getByRole('switch', { name: 'Alerts in your pocket' }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(screen.getAllByText((_, el) => el?.tagName === 'P' &&
      norm(el.textContent) === "Vibrates and shows a notification near a landmark or when you leave the route. Uses the recording's notification.")).toHaveLength(1);
    await fireEvent.click(box);
    expect(get(pocketAlerts)).toBe(true);
    expect(localStorage.getItem('ks-pocket-alerts')).toBe('1');
    pocketAlerts.set(false);
    localStorage.removeItem('ks-pocket-alerts');
  });
});

describe('settings: photos', () => {
  /** Signed in as u1; GET /me answers with these photo bytes. */
  function signedInWith(photoBytes: number) {
    const s: StoredSession = {
      accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r',
      user: { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' }
    };
    const f = (async () => json({
      id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER', defaultHikeVisibility: 'FRIENDS',
      searchable: false, friendsIntroSeen: true, photoBytes, photosPerHike: 20
    })) as typeof fetch;
    configureSession({ storage: { load: () => s, save: () => {}, clear: () => {} }, fetch: f, baseUrl: 'http://srv' });
    restoreSession();
  }

  beforeEach(() => localStorage.removeItem('spoorsny.photosWifiOnly'));

  it('the Wi-Fi only switch shows only in the app, and is kept', async () => {
    const { photosWifiOnly } = await import('$lib/photos/settings');
    photosWifiOnly.set(false);
    const web = render(Page);
    expect(screen.queryByRole('switch', { name: 'Upload photos on Wi-Fi only' })).toBeNull();
    web.unmount();
    native.on = true;
    render(Page);
    const sw = screen.getByRole('switch', { name: 'Upload photos on Wi-Fi only' }) as HTMLInputElement;
    expect(sw.checked).toBe(false);
    expect(screen.getByText("Photos wait on your phone until you're on Wi-Fi. Hikes and routes to follow still go up on mobile data.")).toBeTruthy();
    await fireEvent.click(sw);
    expect(localStorage.getItem('spoorsny.photosWifiOnly')).toBe('true');
    expect(get(photosWifiOnly)).toBe(true);
    photosWifiOnly.set(false);
  });

  it('says how much space the photos use', async () => {
    signedInWith(12_400_000);
    render(Page);
    expect(await screen.findByText('Your photos use 12.4 MB of your account.')).toBeTruthy();
  });

  it('says less than 1 MB', async () => {
    signedInWith(440_000);
    render(Page);
    expect(await screen.findByText('Your photos use less than 1 MB of your account.')).toBeTruthy();
  });

  it('says when there are none yet', async () => {
    signedInWith(0);
    render(Page);
    expect(await screen.findByText("You haven't added any photos yet.")).toBeTruthy();
  });
});

describe('settings: export photos', () => {
  const jpeg = () => new Blob([new Uint8Array([1, 2])], { type: 'image/jpeg' });
  const ready = { full: jpeg(), thumb: jpeg(), width: 2, height: 1, takenAt: null, place: null };

  beforeEach(async () => {
    const photos = await import('$lib/photos/store');
    await photos.loadPhotos();
    for (const p of get(photos.photoRecords)) await photos.applyServerPhoto(p.id, () => null);
    viewer.set(null);
  });

  it('is disabled with no photos', async () => {
    render(Page);
    const button = await screen.findByRole('button', { name: 'Export photos' });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(true));
    expect(screen.getByText('No photos to export yet.')).toBeTruthy();
  });

  it('in the app, opens the share sheet on a dated zip', async () => {
    const photos = await import('$lib/photos/store');
    await photos.addPhoto('h1', ready, null);
    native.on = true;
    render(Page);
    const button = screen.getByRole('button', { name: 'Export photos' }) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    await fireEvent.click(button);
    await waitFor(() => expect(native.shareBlob).toHaveBeenCalledTimes(1));
    const [name, blob, title] = native.shareBlob.mock.calls[0];
    expect(name).toMatch(/^spoorsny-photos-\d{4}-\d{2}-\d{2}\.zip$/);
    expect((blob as Blob).type).toBe('application/zip');
    expect(title).toBe('Spoorsny photos');
  });

  it('says how many were left out', async () => {
    const photos = await import('$lib/photos/store');
    for (let i = 0; i < 3; i++) {
      const p = await photos.addPhoto('h1', ready, null);
      await photos.applyServerPhoto(p.id, (c) => c && { ...c, hasFull: false });
    }
    native.on = true;
    render(Page);
    const button = screen.getByRole('button', { name: 'Export photos' }) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    await fireEvent.click(button);
    expect(await screen.findByText("3 photos weren't on this device and couldn't be downloaded. Try again with signal.")).toBeTruthy();
  });
});

describe('settings: comments and reactions in the export', () => {
  const words = {
    comments: [{ id: 'c1', hikeId: 'h1', hikeTitle: 'Tokai loop', hikeBy: 'Sam', body: 'Lovely day', writtenAt: '2026-07-14T09:20:00Z', editedAt: null }],
    reactions: [{ hikeId: 'h1', hikeTitle: 'Tokai loop', hikeBy: 'Sam', kind: 'WELL_DONE', at: '2026-07-14T09:20:00Z' }]
  };
  async function exported(ok: boolean) {
    const s: StoredSession = { accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r', user: { id: 'u1', displayName: 'T', initials: 'T', role: 'USER' } };
    configureSession({ storage: { load: () => s, save: () => {}, clear: () => {} }, baseUrl: 'http://srv',
      fetch: (async (r: Request) => {
        if (!r.url.endsWith('/me/reactions-and-comments')) return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
        if (!ok) throw new TypeError('offline');
        return new Response(JSON.stringify(words), { headers: { 'content-type': 'application/json' } });
      }) as typeof fetch });
    restoreSession();
    let blob: Blob | undefined;
    URL.createObjectURL = vi.fn((b: Blob) => { blob = b; return 'blob:x'; });
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    render(Page);
    await fireEvent.click(screen.getByRole('button', { name: /export my data/i }));
    await waitFor(() => expect(blob).toBeTruthy());
    const text = await new Promise<string>((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result as string);
      r.readAsText(blob!);
    });
    return JSON.parse(text);
  }

  it('holds what you wrote and what you said well done on', async () => {
    const out = await exported(true);
    expect(out.comments).toEqual(words.comments);
    expect(out.reactions).toEqual(words.reactions);
    expect(screen.queryByText(/Your comments and reactions couldn't be downloaded/)).toBeNull();
  });

  it('with no signal still saves the rest, and says what is missing', async () => {
    const out = await exported(false);
    expect(out.version).toBe(5);
    expect(out.comments).toEqual([]);
    expect(await screen.findByText("Your comments and reactions couldn't be downloaded, so they're not in this file. Try again with signal.")).toBeTruthy();
  });
});

describe('settings: Premium in the export', () => {
  const nothing = {
    foundingTester: false, trialUsedAt: null, freeRegionGroup: null, freeRegionChosenAt: null, showSupporterBadge: true,
    subscriptions: [], grants: [], testerCodes: [], billingEvents: []
  };
  const NOTE = "What we keep about your Premium couldn't be downloaded, so it's not in this file. Try again with signal.";
  let stopPremium: () => void = () => {};
  afterEach(() => { stopPremium(); localStorage.removeItem('spoorsny.premium:u1'); });

  async function exported(record: unknown, answer: unknown = null) {
    const s: StoredSession = { accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r', user: { id: 'u1', displayName: 'T', initials: 'T', role: 'USER' } };
    configureSession({ storage: { load: () => s, save: () => {}, clear: () => {} }, baseUrl: 'http://srv',
      fetch: (async (r: Request) => {
        const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
        if (r.url.endsWith('/me/premium/record')) {
          if (!record) throw new TypeError('offline');
          return json(record);
        }
        if (r.url.endsWith('/me/reactions-and-comments')) return json({ comments: [], reactions: [] });
        return json({}, 404);
      }) as typeof fetch });
    if (answer) localStorage.setItem('spoorsny.premium:u1', JSON.stringify({ answer, heardAt: Date.now() }));
    restoreSession();
    stopPremium = (await import('$lib/premium/entitlement')).startPremium();
    let blob: Blob | undefined;
    URL.createObjectURL = vi.fn((b: Blob) => { blob = b; return 'blob:x'; });
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    render(Page);
    await fireEvent.click(screen.getByRole('button', { name: /export my data/i }));
    await waitFor(() => expect(blob).toBeTruthy());
    const text = await new Promise<string>((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result as string);
      r.readAsText(blob!);
    });
    return JSON.parse(text);
  }

  it("holds what the account keeps about a tester's Premium", async () => {
    const record = { ...nothing, foundingTester: true, testerCodes: [{ code: 'ABCDEFGHJK', usedAt: '2027-01-02T08:00:00Z' }] };
    const out = await exported(record);
    expect(out.premium).toEqual(record);
    expect(screen.queryByText(NOTE)).toBeNull();
  });

  it('says nothing of Premium to someone who never had any', async () => {
    expect(await exported(nothing)).not.toHaveProperty('premium');
    expect(screen.queryByText(NOTE)).toBeNull();
  });

  it('says it is missing only to someone who has some', async () => {
    const answer = { premium: true, until: null, foundingTester: true, trialAvailable: true, asOf: new Date().toISOString() };
    expect(await exported(null, answer)).not.toHaveProperty('premium');
    expect(await screen.findByText(NOTE)).toBeTruthy();
  });

  it('with no signal, someone with none is not told of it', async () => {
    await exported(null);
    expect(screen.queryByText(NOTE)).toBeNull();
  });
});

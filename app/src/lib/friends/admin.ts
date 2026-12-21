import type { components } from '$lib/api/schema';
import { ask } from '$lib/friends/friends';

export type AdminReport = components['schemas']['AdminReport'];

/** Reports waiting for an answer (`open`), or the ones already answered. A non-admin is refused. */
export async function loadReports(open: boolean): Promise<AdminReport[]> {
	return (await ask((c) => c.GET('/api/v1/admin/content-reports', { params: { query: { open } } }))) as AdminReport[];
}

/** Hides what was reported, turns the report down, or puts a hidden thing back. */
export async function resolveReport(id: string, action: 'hide' | 'dismiss' | 'unhide'): Promise<void> {
	const path = `/api/v1/admin/content-reports/{id}/${action}` as const;
	await ask((c) => c.POST(path, { params: { path: { id } } }));
}

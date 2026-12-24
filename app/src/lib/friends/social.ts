/**
 * What people say on each other's hikes: "Well done", and comments. Both need signal, and are held in memory
 * only. Only the hike's owner and their friends can read it or add to it, on an Everyone hike too; the server
 * decides, and says so.
 */
import { ask, type Person } from './friends';

/** What is being talked about. */
export type SocialTarget = { type: 'HIKE'; id: string };
export const COMMENT_MAX = 1000;

/** `count` includes the reader; `people` (at most 50) does not: `mine` says it for them. */
export interface Reactions { count: number; mine: boolean; people: Person[] }
/** `date` is the day it was written ("2026-07-14"): nobody is told the time. `hidden` is one of the reader's own that an admin hid. */
export interface Comment {
	id: string; person: Person; body: string; date: string; edited: boolean; mine: boolean; canDelete: boolean; hidden: boolean;
}

export async function loadReactions(t: SocialTarget): Promise<Reactions> {
	return (await ask((c) => c.GET('/api/v1/hikes/{id}/reactions', { params: { path: { id: t.id } } }))) as Reactions;
}

/** Says well done, or takes it back. Doing either twice is fine. */
export async function setReaction(t: SocialTarget, on: boolean): Promise<void> {
	const at = { params: { path: { id: t.id } } };
	await ask((c) => (on ? c.PUT('/api/v1/hikes/{id}/reaction', at) : c.DELETE('/api/v1/hikes/{id}/reaction', at)));
}

/** Oldest first. */
export async function loadComments(t: SocialTarget): Promise<Comment[]> {
	return (await ask((c) => c.GET('/api/v1/hikes/{id}/comments', { params: { path: { id: t.id } } }))) as Comment[];
}

export async function addComment(t: SocialTarget, body: string): Promise<Comment> {
	return (await ask((c) => c.POST('/api/v1/hikes/{id}/comments', { params: { path: { id: t.id } }, body: { body } }))) as Comment;
}

export async function editComment(id: string, body: string): Promise<Comment> {
	return (await ask((c) => c.PATCH('/api/v1/comments/{id}', { params: { path: { id } }, body: { body } }))) as Comment;
}

export async function deleteComment(id: string): Promise<void> {
	await ask((c) => c.DELETE('/api/v1/comments/{id}', { params: { path: { id } } }));
}

export const firstName = (displayName: string): string => displayName.trim().split(/\s+/)[0];

/** "Sam", "Sam and Thandi", "Sam and 2 others", "Sam, Thandi and 2 others": never "1 other", who can be named. */
export function nameList(names: string[], total: number): string {
	if (total <= 1) return names[0] ?? '';
	if (total === 2 && names.length >= 2) return `${names[0]} and ${names[1]}`;
	const shown = names.slice(0, total === 3 ? 1 : 2);
	const others = total - shown.length;
	return `${shown.join(', ')} and ${others} ${others === 1 ? 'other' : 'others'}`;
}

/** "Sam said well done", "You and Sam said well done", "Sam and 2 others said well done"; '' when nobody has. */
export function wellDoneLine(r: Reactions): string {
	if (r.count <= 0) return '';
	const names = [...(r.mine ? ['You'] : []), ...r.people.map((p) => firstName(p.displayName))];
	return `${nameList(names, r.count)} said well done`;
}

/** The length the server counts: an emoji is one, not two. */
export function countCodePoints(s: string): number {
	return [...s].length;
}

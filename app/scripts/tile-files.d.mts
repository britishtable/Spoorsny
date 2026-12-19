import type { TileList } from './tile-manifest.mjs';
export interface Archive { local: string; remote: string; bytes: number; sha256: string }
export const LIST_PATH: string;
export const TILES_DIR: string;
export const PUBLIC_HOST: string;
export function sha256(path: string): Promise<string>;
export function readList(): TileList;
export function archivesOf(list: TileList): Archive[];
export function localProblems(list: TileList, dir: string): Promise<string[]>;
export function remoteProblem(a: Archive, host: string, fetcher?: typeof fetch): Promise<string | null>;
export function remoteProblems(list: TileList, host: string, fetcher?: typeof fetch): Promise<string[]>;

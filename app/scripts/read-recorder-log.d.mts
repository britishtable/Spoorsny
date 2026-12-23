export interface Battery {
	perHour: number;
	onBatteryMs: number;
	drop: number;
}
export interface Analysis {
	recordings: { from: string; to: string; lengthMs: number; battery: Battery | null }[];
	battery: Battery | null;
	gaps: { from: string; seconds: number }[] | null;
	maxBatchDelayMs: number | null;
	marks: Record<string, { cold: number[]; warm: number[] }>;
	saverEvents: string[];
	saverSpans: { from: string; to: string; open: boolean }[];
}
export function analyse(input: string | string[], gpx?: string): Analysis;
export function format(result: Analysis): string;

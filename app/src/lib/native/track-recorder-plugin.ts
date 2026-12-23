import { registerPlugin } from '@capacitor/core';

/** A point as the Android recorder stored it. `seq` counts from 1 in the order they were stored. */
export interface StoredPoint {
	seq: number;
	at: number;
	lat: number;
	lon: number;
	accuracy: number;
	alt?: number;
}

/** What on the phone could disturb a recording. */
export interface RecorderHealth {
	notifications: boolean;
	batteryUnrestricted: boolean;
	powerSave: boolean;
	location: 'granted' | 'denied';
}

/** A landmark for the recorder's close-to alerts. `side` is as the line is drawn; `rank` lower is better. */
export interface AlertItem {
	id: string;
	name: string;
	alongM: number;
	side: 'left' | 'right';
	rank: number;
}

/** The distances the recorder's alerts go by: the same as hiking mode's on screen. */
export interface AlertSettings {
	noticeNearM: number;
	noticeFarM: number;
	spacingM: number;
	offRouteM: number;
	backOnM: number;
	turnEndM: number;
	turnFallM: number;
}

/** One hike's pocket alerts. `line` is [lon, lat], two points or more. Every key is needed. */
export interface AlertsPayload {
	hikeId: string;
	line: [number, number][];
	outAndBack: boolean;
	items: AlertItem[];
	settings: AlertSettings;
}

interface Handle {
	remove: () => Promise<void>;
}

/**
 * The app's own Android plugin (android/app/src/main/java/za/spoorsny/app/track): a service
 * that records the track and writes every point itself, whatever this page is doing.
 */
export interface TrackRecorderPlugin {
	start(options: { stepM: number }): Promise<void>;
	stop(): Promise<void>;
	setStep(options: { stepM: number }): Promise<void>;
	status(): Promise<{ recording: boolean; count: number; lastSeq: number }>;
	pointsAfter(options: { seq: number }): Promise<{ points: StoredPoint[] }>;
	clear(): Promise<void>;
	health(): Promise<RecorderHealth>;
	/** `level` in percent. */
	battery(): Promise<{ level: number; charging: boolean }>;
	requestNotifications(): Promise<void>;
	openBatterySettings(): Promise<void>;
	shareLog(): Promise<void>;
	mark(options: { name: string; ms: number }): Promise<void>;
	/** Rejects with BAD_ALERTS for a payload it cannot read. The service raises the alerts itself. */
	setAlerts(options: AlertsPayload): Promise<void>;
	clearAlerts(): Promise<void>;
	addListener(event: 'points', fn: (data: { lastSeq: number }) => void): Promise<Handle>;
	addListener(event: 'problem', fn: (data: { message: string }) => void): Promise<Handle>;
	addListener(event: 'stopped', fn: () => void): Promise<Handle>;
}

export const TrackRecorder = registerPlugin<TrackRecorderPlugin>('TrackRecorder');

import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

const FILE = 'spoorsny-data.json';

/**
 * Writes the export to the app's cache directory and opens the phone's share sheet on it.
 * Closing the sheet without sharing is not a failure; anything else is.
 */
export async function shareExport(json: string): Promise<void> {
	await shareFile(FILE, json, 'Spoorsny data');
}

/** Writes `data` to the cache as `name` and opens the share sheet on it. */
export async function shareFile(name: string, data: string, title: string): Promise<void> {
	const { uri } = await Filesystem.writeFile({
		path: name,
		data,
		directory: Directory.Cache,
		encoding: Encoding.UTF8
	});
	await shareSheet(uri, title);
}

/** The same for an image: `base64` is written as bytes. */
export async function shareImage(name: string, base64: string, title: string): Promise<void> {
	const { uri } = await Filesystem.writeFile({ path: name, data: base64, directory: Directory.Cache });
	await shareSheet(uri, title);
}

/** Writes a binary file (a zip of photos, say) to the cache as `name` and opens the share sheet on it. */
export async function shareBlob(name: string, blob: Blob, title: string): Promise<void> {
	const bytes = new Uint8Array(await blob.arrayBuffer());
	let binary = '';
	for (let i = 0; i < bytes.length; i += 0x8000) {
		binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	}
	// Without an encoding, Filesystem takes the data as base64.
	const { uri } = await Filesystem.writeFile({ path: name, data: btoa(binary), directory: Directory.Cache });
	await shareSheet(uri, title);
}

async function shareSheet(uri: string, title: string): Promise<void> {
	try {
		await Share.share({ title, files: [uri] });
	} catch (e) {
		// Android rejects a dismissed sheet with "Share canceled".
		const message = e instanceof Error ? e.message : String(e);
		if (/cancel/i.test(message)) return;
		throw e;
	}
}

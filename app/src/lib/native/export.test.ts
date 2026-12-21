import { beforeEach, expect, it, vi } from 'vitest';

const fs = vi.hoisted(() => ({ writeFile: vi.fn() }));
const share = vi.hoisted(() => ({ share: vi.fn() }));
vi.mock('@capacitor/filesystem', () => ({
	Filesystem: { writeFile: fs.writeFile },
	Directory: { Cache: 'CACHE' },
	Encoding: { UTF8: 'utf8' }
}));
vi.mock('@capacitor/share', () => ({ Share: { share: share.share } }));

import { shareExport, shareFile } from './export';

beforeEach(() => {
	fs.writeFile.mockReset().mockResolvedValue({ uri: 'file:///cache/spoorsny-data.json' });
	share.share.mockReset().mockResolvedValue({});
});

it('writes the text as UTF-8 to the cache directory and shares that file', async () => {
	await shareExport('{"a":"é"}');
	expect(fs.writeFile).toHaveBeenCalledWith({
		path: 'spoorsny-data.json',
		data: '{"a":"é"}',
		directory: 'CACHE',
		encoding: 'utf8'
	});
	expect(share.share).toHaveBeenCalledWith(
		expect.objectContaining({ files: ['file:///cache/spoorsny-data.json'] })
	);
});

it('a cancelled share resolves', async () => {
	share.share.mockRejectedValue(new Error('Share canceled'));
	await expect(shareExport('{}')).resolves.toBeUndefined();
});

it('any other share failure rejects', async () => {
	share.share.mockRejectedValue(new Error('No activity found'));
	await expect(shareExport('{}')).rejects.toThrow('No activity found');
});

it('a write failure rejects and shares nothing', async () => {
	fs.writeFile.mockRejectedValue(new Error('disk full'));
	await expect(shareExport('{}')).rejects.toThrow('disk full');
	expect(share.share).not.toHaveBeenCalled();
});

it('shares any named file, such as a GPX track', async () => {
	fs.writeFile.mockResolvedValue({ uri: 'file:///cache/track.gpx' });
	await shareFile('track.gpx', '<gpx/>', 'Spoorsny track');
	expect(fs.writeFile).toHaveBeenCalledWith(expect.objectContaining({ path: 'track.gpx', data: '<gpx/>' }));
	expect(share.share).toHaveBeenCalledWith({ title: 'Spoorsny track', files: ['file:///cache/track.gpx'] });
});

it('shareBlob writes the bytes as base64 to the cache and shares that file', async () => {
	const { shareBlob } = await import('./export');
	fs.writeFile.mockResolvedValue({ uri: 'file:///cache/spoorsny-photos-2026-12-21.zip' });
	await shareBlob('spoorsny-photos-2026-12-21.zip', new Blob([new Uint8Array([0, 1, 2, 250])]), 'Spoorsny photos');
	expect(fs.writeFile).toHaveBeenCalledWith({
		path: 'spoorsny-photos-2026-12-21.zip',
		data: 'AAEC+g==',
		directory: 'CACHE'
	});
	expect(share.share).toHaveBeenCalledWith({ title: 'Spoorsny photos', files: ['file:///cache/spoorsny-photos-2026-12-21.zip'] });
});

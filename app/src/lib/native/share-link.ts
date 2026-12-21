import { Share } from '@capacitor/share';

/** Opens the phone's share sheet on some text. */
export async function shareText(text: string, title: string): Promise<void> {
	await Share.share({ text, dialogTitle: title });
}

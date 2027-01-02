import { NATIVE } from './flag';

/**
 * What a sentence calls the thing the app is on: the Android app is on a phone, and the website may be on anything.
 * For the sentences that tell one of the hiker's own from another; read when the sentence is made.
 */
export const deviceWord = (): 'phone' | 'device' => (NATIVE ? 'phone' : 'device');

export const SENTRY_ORG: string;
export const SENTRY_PROJECT: string;
export const SENTRY_URL: string;
export const WEB_RELEASE: string;
export const APP_ID: string;
/** The release the Android app reports for a build number: za.spoorsny.app@0.1.<n>+<n>. */
export function nativeRelease(buildNumber: number): string;
/** The upload this build makes, or null when it makes none. */
export function sentryUpload(env: Record<string, string | undefined>): { token: string; release: string } | null;

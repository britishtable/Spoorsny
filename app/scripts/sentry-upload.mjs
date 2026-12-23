// When a build uploads its source maps to Sentry, and under which release.
// vite.config.ts reads this; scripts/build-native.mjs gives the Android build its release.
//
// Only a build that has SENTRY_AUTH_TOKEN uploads: deploy.yml passes it to the published site's
// build, and a developer sets it by hand for an Android build meant for Sentry. Without it nothing
// changes, so a local build never uploads.

export const SENTRY_ORG = 'student-trove';
export const SENTRY_PROJECT = 'spoorsny';
export const SENTRY_URL = 'https://de.sentry.io';

/** The website's release (src/lib/errors/report.ts). */
export const WEB_RELEASE = 'spoorsny-web';
/** The Android app's id (android/app/build.gradle, applicationId). */
export const APP_ID = 'za.spoorsny.app';

/**
 * The release the Android app reports, for a build number: report.ts names it
 * `${App.getInfo().id}@${version}+${build}`, and android/app/build.gradle makes the version
 * "0.1.<n>" and the build <n>, where <n> is the commit count.
 * @param {number} buildNumber
 */
export function nativeRelease(buildNumber) {
  if (!Number.isInteger(buildNumber) || buildNumber < 1) throw new Error(`Not a build number: ${buildNumber}`);
  return `${APP_ID}@0.1.${buildNumber}+${buildNumber}`;
}

/**
 * The upload this build makes, or null when it makes none.
 * The Android build (VITE_KS_NATIVE=1) uploads only under the release build-native.mjs gives it
 * (KS_SENTRY_RELEASE): a map under any other name would never be matched to the app's crashes.
 * @param {Record<string, string | undefined>} env
 * @returns {{ token: string, release: string } | null}
 */
export function sentryUpload(env) {
  const token = env.SENTRY_AUTH_TOKEN?.trim();
  if (!token) return null;
  if (env.VITE_KS_NATIVE === '1') {
    const release = env.KS_SENTRY_RELEASE?.trim();
    return release ? { token, release } : null;
  }
  return { token, release: WEB_RELEASE };
}

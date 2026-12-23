import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { APP_ID, nativeRelease, sentryUpload, WEB_RELEASE } from './sentry-upload.mjs';

describe('sentryUpload', () => {
  it('makes no upload without SENTRY_AUTH_TOKEN, so a local build never uploads', () => {
    expect(sentryUpload({})).toBeNull();
    expect(sentryUpload({ SENTRY_AUTH_TOKEN: '  ' })).toBeNull();
    expect(sentryUpload({ VITE_KS_NATIVE: '1', KS_SENTRY_RELEASE: 'za.spoorsny.app@0.1.5+5' })).toBeNull();
  });

  it("uploads the website's maps under the website's release", () => {
    expect(sentryUpload({ SENTRY_AUTH_TOKEN: 't' })).toEqual({ token: 't', release: 'spoorsny-web' });
  });

  it("uploads the Android build's maps under the release the app reports, and not at all without one", () => {
    expect(sentryUpload({ SENTRY_AUTH_TOKEN: 't', VITE_KS_NATIVE: '1', KS_SENTRY_RELEASE: 'za.spoorsny.app@0.1.5+5' }))
      .toEqual({ token: 't', release: 'za.spoorsny.app@0.1.5+5' });
    expect(sentryUpload({ SENTRY_AUTH_TOKEN: 't', VITE_KS_NATIVE: '1' })).toBeNull();
  });
});

describe('the release names', () => {
  it("names the phone's release as report.ts does: id@version+build", () => {
    expect(nativeRelease(1063)).toBe('za.spoorsny.app@0.1.1063+1063');
    expect(() => nativeRelease(0)).toThrow();
    expect(() => nativeRelease(Number.NaN)).toThrow();
  });

  it('agrees with report.ts and build.gradle, so the uploaded maps match the crashes', () => {
    const report = readFileSync('src/lib/errors/report.ts', 'utf-8');
    expect(report).toContain(`return '${WEB_RELEASE}'`);
    expect(report).toContain('return `${info.id}@${info.version}+${info.build}`');
    const gradle = readFileSync('android/app/build.gradle', 'utf-8');
    expect(gradle).toContain(`applicationId "${APP_ID}"`);
    expect(gradle).toContain('versionCode buildNumber');
    expect(gradle).toContain('versionName "0.1.${buildNumber}"');
    expect(gradle).toMatch(/commandLine 'git', 'rev-list', '--count', 'HEAD'/);
  });
});

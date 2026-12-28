import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { writeForwardingPages } from './scripts/forwarding.mjs';

// The Android build (scripts/build-native.mjs): a single page app that loads
// route data from bundled JSON at run time, with no base path.
const native = process.env.VITE_KS_NATIVE === '1';
// The browser tests of the app build into a folder of their own: build-native/ is what goes on phones.
const out = process.env.KS_NATIVE_OUT || 'build-native';
const base = native ? '' : (process.env.BASE_PATH ?? '');

/** The website: adapter-static, once each old address says where its route has gone (scripts/forwarding.mjs). */
function website() {
  const site = adapter({ fallback: undefined, strict: false });
  return {
    ...site,
    async adapt(builder) {
      const n = writeForwardingPages(`${builder.config.kit.outDir}/output/prerendered/pages`, builder.prerendered.redirects, base);
      builder.log.minor(`${n} old addresses forward to new ones`);
      await site.adapt(builder);
    }
  };
}

export default {
  preprocess: vitePreprocess(),
  kit: {
    // strict: false lets a route opt out of prerendering and simply not be
    // emitted — which is how /draw stays out of the built site. The adapter's
    // own error text describes this exact use. It does weaken a safety net for
    // OTHER routes, so build-output.test.ts asserts what the build contains.
    adapter: native
      ? adapter({ pages: out, assets: out, fallback: 'index.html', strict: false })
      : website(),
    paths: { base },
    prerender: { handleHttpError: 'fail' }
  }
};

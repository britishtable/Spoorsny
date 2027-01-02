import '@testing-library/jest-dom/vitest';

// jsdom's Blob/File implementation does not provide `.text()` (or
// `.arrayBuffer()`/`.stream()`); polyfill it via FileReader so tests can
// call and/or spy on `file.text()` as they would in a real browser.
if (typeof Blob !== 'undefined' && typeof Blob.prototype.text !== 'function') {
  Blob.prototype.text = function (this: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(this);
    });
  };
}

if (typeof Blob !== 'undefined' && typeof Blob.prototype.arrayBuffer !== 'function') {
  Blob.prototype.arrayBuffer = function (this: Blob): Promise<ArrayBuffer> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(this);
    });
  };
}

// SvelteKit's client reads this as it loads; a test that loads the app's modules again under load can find it gone.
(globalThis as { __SVELTEKIT_PAYLOAD__?: unknown }).__SVELTEKIT_PAYLOAD__ ??= {};

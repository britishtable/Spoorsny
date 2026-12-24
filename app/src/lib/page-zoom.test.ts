import { beforeEach, describe, expect, it } from 'vitest';
import { holdPageZoom } from './page-zoom';

const content = () => document.querySelector('meta[name="viewport"]')!.getAttribute('content');

describe('holdPageZoom', () => {
  beforeEach(() => {
    document.head.innerHTML = '<meta name="viewport" content="width=device-width, initial-scale=1">';
  });

  it('stops the page zooming while held, and lets it zoom again after', () => {
    const release = holdPageZoom();
    expect(content()).toBe('width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no');
    release();
    expect(content()).toBe('width=device-width, initial-scale=1');
  });

  it('keeps what the Android app adds to the viewport meanwhile', () => {
    const release = holdPageZoom();
    const meta = document.querySelector('meta[name="viewport"]')!;
    meta.setAttribute('content', `${content()}, viewport-fit=cover`);
    release();
    expect(content()).toBe('width=device-width, initial-scale=1, viewport-fit=cover');
  });

  it('does nothing on a page without a viewport', () => {
    document.head.innerHTML = '';
    expect(() => holdPageZoom()()).not.toThrow();
  });
});

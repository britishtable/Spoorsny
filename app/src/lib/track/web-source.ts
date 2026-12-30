import type { TrackSource } from './recorder';

/** The browser's geolocation: records only while the page is open and visible. */
export const webTrackSource: TrackSource = {
  async start(onFix, onError) {
    if (!('geolocation' in navigator)) {
      onError("This browser can't record a hike.");
      return async () => {};
    }
    const id = navigator.geolocation.watchPosition(
      (p) => onFix({ lon: p.coords.longitude, lat: p.coords.latitude, at: p.timestamp, accuracy: p.coords.accuracy, alt: p.coords.altitude ?? undefined }),
      (e) => onError(e.code === 1 ? 'Location is off for this site.' : "Couldn't get a fix just now."),
      { enableHighAccuracy: true, maximumAge: 5000 }
    );
    return async () => navigator.geolocation.clearWatch(id);
  }
};

type MediaWindow = { matchMedia?: unknown };

/** A matchMedia stand-in whose queries never match: a narrow (phone-sized) viewport. */
export function narrowMatchMedia(q: string) {
  return {
    matches: false, media: q, onchange: null, addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  };
}

/**
 * Replaces window.matchMedia (undefined removes it) and returns a function that puts the
 * original back. Tests must not rely on the environment's own matchMedia: jsdom 31.3 added one,
 * and its 1024px window matches desktop media queries.
 */
export function replaceMatchMedia(impl: ((q: string) => unknown) | undefined): () => void {
  const win = window as unknown as MediaWindow;
  const had = 'matchMedia' in win;
  const original = win.matchMedia;
  if (impl) win.matchMedia = impl;
  else delete win.matchMedia;
  return () => {
    if (had) win.matchMedia = original;
    else delete win.matchMedia;
  };
}

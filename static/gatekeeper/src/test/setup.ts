import '@testing-library/jest-dom/vitest';

// jsdom does not implement scrolling; navigation calls it after route changes.
window.scrollTo = () => undefined;

// axe probes canvas support even when colour-contrast checks are disabled.
Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
  configurable: true,
  value: () => null,
});

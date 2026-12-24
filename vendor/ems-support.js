// Copyright (c) 2026 cityedge. MIT, see EMS-LICENSE.
export const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
export const gainToDb = gain => gain > 0 ? 20 * Math.log10(gain) : -120;
export const dbToGain = db => 10 ** (db / 20);
// The standalone engine does not depend on the animation frame scheduler.
export const nextFrame = () => typeof globalThis.scheduler?.yield === "function"
  ? globalThis.scheduler.yield()
  : new Promise(resolve => setTimeout(resolve, 0));

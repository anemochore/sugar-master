import { floorDb, quantile } from "../core/math.js";

export const EQ_PEAK_REVIEW = Object.freeze({
  windowSec: 2,
  minimumWindows: 4,
  minimumProminenceDb: 5,
  minimumWindowShare: .7,
  suggestedGainDb: -.8,
});

export function analyzePersistentPeaks(
  { frames, octave, hopSec },
  displayBands,
) {
  const windowFrames = Math.max(
    1,
    Math.round(EQ_PEAK_REVIEW.windowSec / hopSec),
  );
  if (frames.length < EQ_PEAK_REVIEW.minimumWindows * windowFrames) return [];

  const activeFloor = Math.max(
    1e-5,
    quantile(frames.map((frame) => frame.level), .9) * .01,
  );
  const widths = octave.map(([, lowHz, highHz]) => highHz - lowHz);
  const matches = new Uint32Array(octave.length);
  const prominenceSums = new Float64Array(octave.length);
  let activeWindows = 0;

  for (
    let start = 0;
    start + windowFrames <= frames.length;
    start += windowFrames
  ) {
    const power = new Float64Array(octave.length);
    let level = 0, activeFrames = 0;
    for (let i = start; i < start + windowFrames; i++) {
      const frame = frames[i];
      if (frame.level < activeFloor) continue;
      activeFrames++;
      level += frame.level;
      for (let k = 0; k < power.length; k++) power[k] += frame.bands[k];
    }
    if (activeFrames * 2 < windowFrames) continue;
    activeWindows++;

    // Compare density on both sides so a broad tilt does not score as a peak.
    // Ignore the final, potentially truncated octave band as a comparison band.
    for (let k = 1; k < octave.length - 2; k++) {
      if (
        octave[k][1] < 250 || power[k] < level * .01 ||
        Math.min(power[k - 1], power[k + 1]) < level * .001
      ) continue;
      const center = floorDb(power[k] / widths[k]);
      const shoulder = Math.max(
        floorDb(power[k - 1] / widths[k - 1]),
        floorDb(power[k + 1] / widths[k + 1]),
      );
      const prominenceDb = center - shoulder;
      if (prominenceDb < EQ_PEAK_REVIEW.minimumProminenceDb) continue;
      matches[k]++;
      prominenceSums[k] += prominenceDb;
    }
  }

  if (activeWindows < EQ_PEAK_REVIEW.minimumWindows) return [];
  const peaks = octave.flatMap(([, lowHz, highHz], k) => {
    const matchingWindows = matches[k];
    if (matchingWindows / activeWindows < EQ_PEAK_REVIEW.minimumWindowShare) {
      return [];
    }
    return [{
      lowHz,
      highHz,
      centerHz: Math.sqrt(lowHz * highHz),
      matchingWindows,
      activeWindows,
      meanProminenceDb: prominenceSums[k] / matchingWindows,
      suggestedGainDb: EQ_PEAK_REVIEW.suggestedGainDb,
    }];
  }).sort((a, b) =>
    b.matchingWindows - a.matchingWindows ||
    b.meanProminenceDb - a.meanProminenceDb
  );

  return displayBands.flatMap((band) => {
    if (band.id === "bass" || band.status !== "measured") return [];
    const peak = peaks.find(({ centerHz }) =>
      centerHz >= band.lowHz && centerHz < band.effectiveHighHz
    );
    return peak ? [{ bandId: band.id, ...peak }] : [];
  });
}

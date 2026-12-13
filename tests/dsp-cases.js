import { tone, near, ok } from "./fixtures.js";
import { applyBurst, applyCompressor, applySpectral } from "../src/mastering/dsp.js";
import { analyze, applyMastering, createAudio, proposeMastering, runMastering, validatePlan } from "../src/index.js";
import { noiseDefaults } from "../src/analyzers/noise.js";
import { renderAdaptiveDenoiseSpectral } from "../vendor/ems-repair.js";

export const dspCases = {
  async boundedEqAndStereoKeepTimeAxis() {
    const source = tone({ stereo: true, frequency: 707.1, seconds: 1.3 });
    const before = await analyze(source, { noise: false });
    const proposal = await proposeMastering(source, before, null, { eqGains: { lowMid: 1 }, stereoWidthScale: .9 });
    const plan = validatePlan(proposal, ["eq-lowMid", "stereo-width"]);
    const rendered = await applyMastering(source, plan);
    const after = await analyze(rendered.audio, { noise: false });
    near(after.loudness.rmsDbfs - before.loudness.rmsDbfs, 1, .04);
    near(after.stereo.width, 0, .0001);
    ok(rendered.audio.length === source.length && rendered.audio.sampleRate === source.sampleRate);
  },
  async emsDetectorCompressorHasBoundedReductionAndNoMakeup() {
    const source = tone({ stereo: true, seconds: 1.2, amplitude: .6 });
    const channels = source.channels.map(channel => channel.slice());
    const r = await applyCompressor(source, channels,
      { strength: "weak", range: { startSec: 0, endSec: source.duration } }, {});
    ok(r.applied && r.maximumCutDb < 0 && r.maximumCutDb >= -1.25 && r.makeupGainDb === 0);
    near(r.averageReductionDb, .5, .035);
  },
  async burstRepairConfinesChangesAndProtectsLongTransients() {
    const rate = 48000, start = 22000, end = 22400;
    const base = tone({ rate, seconds: 1, frequency: 410 });
    const samples = base.channels[0].map((value, i) =>
      value + (start <= i && i < end ? .042 * Math.sin(2 * Math.PI * 7750 * i / rate) : 0));
    const audio = createAudio(rate, [samples]), channels = [samples.slice()];
    const result = applyBurst(audio, channels, {
      strength: "medium", range: { startSec: start / rate, endSec: end / rate },
      parameters: { regions: [{ start, end, channel: 0, score: .95 }] },
    });
    ok(result.applied, JSON.stringify(result));
    ok(channels[0].every((x, i) => i >= start && i < end || x === samples[i]));
    const long = start + 1700;
    const protection = applyBurst(audio, [samples.slice()], {
      strength: "strong", range: { startSec: start / rate, endSec: long / rate },
      parameters: { regions: [{ start, end: long, channel: 0, score: .99 }] },
    });
    ok(!protection.applied && protection.reason === "musical-transient-duration", JSON.stringify(protection));
  },
  async spectralUnityAndTonalProtection() {
    const source = tone({ stereo: true, seconds: 1.1 });
    const settings = { ...noiseDefaults().spectralDenoise, enabled: true };
    const unity = await renderAdaptiveDenoiseSpectral(source, {}, settings, () => {}, { unityMask: true });
    for (let i = 0; i < source.length; i += 107) near(unity.audio.channels[0][i], source.channels[0][i], 5e-8);
    const channels = source.channels.map(channel => channel.slice());
    const processed = await applySpectral(source, channels,
      { strength: "weak", range: { startSec: 0, endSec: source.duration } }, {});
    ok(!processed.applied, JSON.stringify(processed));
    ok(channels[0].every((x, i) => x === source.channels[0][i]));
  },
  async localEqNeedsAnExplicitRangeAndPreservesOtherFrames() {
    const rate = 48000, n = 6 * rate, data = new Float64Array(n);
    for (let bin = 0; bin < 30; bin++) {
      const hz = 20 * 2 ** ((bin + .5) / 3);
      for (let i = 0; i < n; i++) data[i] += .011 * Math.sin(2 * Math.PI * i * hz / rate) *
        (bin >= 10 && i >= n / 2 ? .18 : 1);
    }
    const audio = createAudio(rate, [data]);
    const before = await analyze(audio, { noise: false });
    const event = before.discontinuities[0];
    ok(event, "expected a tonal step");
    const range = event.rangeSuggestion?.range;
    ok(range && range.startSec === event.timeSec && range.endSec > range.startSec + 1 &&
      range.endSec <= audio.duration, "expected a bounded listening suggestion");
    ok(event.affectedRange === null && event.rangeStatus === "unconfirmed");
    const draft = await proposeMastering(audio, before);
    const pending = draft.operations.find(x => x.type === "local_spectral_correction");
    ok(pending.requiresReview && pending.range === null && !pending.selectedByDefault);
    const proposal = await proposeMastering(audio, before, null, { repairRanges: { [event.id]: range } });
    const selection = proposal.operations.find(x => x.type === "local_spectral_correction");
    const result = await applyMastering(audio, validatePlan(proposal, [selection.id]));
    ok(result.appliedOperations[0].applied);
    const first = Math.round(selection.range.startSec * rate), end = Math.round(selection.range.endSec * rate);
    ok(result.audio.channels[0].every((x, i) => i >= first && i < end || x === data[i]));
  },
  async explicitLimiterRespectsTruePeakWithoutMakeup() {
    const quiet = tone({ stereo: true, seconds: .9, amplitude: .08 });
    const source = createAudio(quiet.sampleRate, quiet.channels.map(channel => {
      const samples = channel.slice();
      samples[24000] = .88;
      return samples;
    }));
    const result = await runMastering(source, { analysisOptions: { noise: false },
      policyOptions: { targetLufs: -6, truePeakCeilingDbtp: -2, allowLimiting: true },
      selections: ["normalize", "limiter"],
    });
    ok(result.wav && result.report.verification.status === "review", result.log);
    const limiter = result.report.appliedOperations.at(-1);
    ok(limiter.type === "limiter" && limiter.applied && limiter.actualSettings.makeupGainDb === 0);
    ok(result.report.after.loudness.truePeakDbtp <= -1.99);
  },
};

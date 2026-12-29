import { near, ok, rejects, tone } from "./fixtures.js";
import {
  analyze, applyMastering, assessFeasibility, createAudio, createComparisonAudio, decodeWav,
  createReport, formatLog, extractSegment, proposeMastering, runMastering, validatePlan,
} from "../src/index.js";
import { analyzeEnvelope, applyGainEnvelope, computeShapedGainForBatch } from "../vendor/ems-leveler.js";
import { exportName } from "../src/reports/filename.js";
import { applyCurve } from "../src/mastering/dsp.js";
import { sampleRange, withChannels } from "../src/core/audio.js";

function changingTone() {
  const rate = 48000;
  return createAudio(rate, [Float64Array.from({ length: rate * 11 }, (_, i) =>
    Math.sin(i * 2 * Math.PI * 385 / rate) *
      ((i >= rate && i < 2.5 * rate) || (i >= 6 * rate && i < 7.5 * rate) ? .55 : .09))]);
}

export const masteringCases = {
  differenceSubtractsProcessedFromOriginal() {
    const a = createAudio(48000, [new Float64Array([.5, -.25])]);
    const b = createAudio(48000, [new Float64Array([.125, -.125])]);
    const level = integratedLufs => ({ loudness: { integratedLufs } });
    const result = createComparisonAudio(a, b, level(-18), level(-12));
    ok(result.differenceConvention === "A minus B");
    near(result.rawDifference.channels[0][0], .375, 1e-9);
    near(result.rawDifference.channels[0][1], -.125, 1e-9);
    near(result.loudnessMatchedDifference.channels[0][0], .5 - .125 * 10 ** (-6 / 20), 1e-9);
  },
  exportNames() {
    const input = "songs/추재 [clarity].WAV";
    ok(exportName(input, "before", "log") === "songs/추재 [clarity].sugar-master.analysis.log");
    ok(exportName(input, "before", "log", 2) === "songs/추재 [clarity].sugar-master.analysis.2.log");
    ok(exportName(input, "master", "json") === "songs/추재 [clarity].sugar-master.result.json");
    ok(exportName(input, "after", "log") === "songs/추재 [clarity].sugar-master.output.log");
    ok(exportName(input, "master", "wav") === "songs/추재 [clarity].sugar-master.wav");
  },
  async limiterProposalReasons() {
    const audio = tone({ seconds: 1 });
    const before = await analyze(audio, { noise: false });
    const test = async (status, options = {}, findings = [], integratedLufs = -16) => {
      const loudness = { ...before.loudness, integratedLufs, truePeakDbtp: -4 };
      const proposal = await proposeMastering(audio, { ...before, loudness, findings }, null,
        { allowLimiting: true, targetLufs: -10, ...options });
      ok(proposal.limiterStatus === status, proposal.limiterStatus);
      const limiter = proposal.operations.find(op => op.type === "limiter");
      ok(!!limiter === (status === "offered") && !limiter?.selectedByDefault);
    };
    await test("disabled", { allowLimiting: false });
    await test("keep", { targetLufs: null });
    await test("unmeasured", {}, [], null);
    await test("unneeded", { targetLufs: -14 });
    await test("source", {}, [{ id: "printed_clipping", severity: "severe", confidence: "measured", repairability: "notRepairable" }]);
    await test("dynamics", {}, [{ id: "restricted_dynamics", severity: "moderate", repairability: "notRepairable" }]);
    await test("offered");
  },
  async reportUsesSameLevelerPolicy() {
    const source = changingTone();
    const analysis = await analyze(source, { noise: false });
    const proposal = await proposeMastering(source, analysis, null, { sourceType: "mastered" });
    const count = proposal.operations.filter(op => op.type === "leveler").length;
    const summary = "레벨러: 보정 후보 " + count + "개";
    const log = formatLog(createReport({ before: analysis, after: analysis, proposal }));
    ok(log.split(summary).length === 3, log);
    const output = formatLog(createReport({ after: analysis, outputPolicy: proposal.policy }));
    ok(output.includes(summary) && !output.includes("보정 제안"));
  },
  async selectedNormalizationAndReanalysis() {
    const original = tone({ seconds: 3.2, stereo: true });
    const result = await runMastering(original, {
      selections: ["normalize"], analysisOptions: { noise: false },
      policyOptions: { sourceType: "suno_original" },
    });
    ok(result.report.verification.status === "pass", result.log);
    ok(result.report.appliedOperations.length === 1 && result.report.appliedOperations[0].applied);
    near(result.report.after.loudness.integratedLufs, -14, .02);
    ok(result.report.after.loudness.truePeakDbtp < -1 && result.wav.bitDepth === 24);
    const copy = JSON.parse(result.json);
    ok(copy.schemaVersion === 1 && result.log.includes("실제 적용"));
    ok(result.log.includes("최종 게인") && result.log.includes("적용 게인") && result.log.includes("검증 통과"));
    ok(!/SUNO_ORIGINAL_SUGGESTION|\bnormalize\b|\bweak\b|withinCeiling/.test(result.log));
    ok(copy.appliedOperations[0].type === "normalize" && copy.verification.status === "pass");
    near(original.channels[0][12], .1, 1e-10, "source preserved");
    const compare = createComparisonAudio(original, result.audio, result.report.before, result.report.after);
    ok(compare.loudnessMatched && compare.gainA === 0 && compare.gainB < 0);
    near(compare.loudnessMatchedDifference.channels[0][12], 0, .000002);
    ok(extractSegment(compare.rawDifference, { startSec: .5, endSec: .75 }).length === 12000);
  },
  async impossibleTargetUsesHeadroomAndReportsReview() {
    const src = tone({ seconds: 3.2, amplitude: .84, stereo: true });
    const result = await runMastering(src, {
      selections: ["normalize"], analysisOptions: { noise: false },
      policyOptions: { targetLufs: -6, truePeakCeilingDbtp: -8 },
    });
    ok(result.report.verification.status === "review", result.log);
    ok(result.report.verification.target.targetStatus === "belowTarget");
    ok(result.log.includes("목표 미달") && result.log.includes("검토 필요"));
    ok(!/belowTarget|SAFE_GAIN_LIMITED_TARGET|PEAK_LIMITS_GAIN/.test(result.log));
    near(result.report.after.loudness.truePeakDbtp, -8, .01);
    ok(result.report.appliedOperations.every(x => x.type !== "limiter"));
  },
  async noSelectionPreservesExactPcmAndNoHiddenGain() {
    const src = tone({ seconds: .8 });
    const analysis = await analyze(src, { noise: false });
    const proposal = await proposeMastering(src, analysis, assessFeasibility(analysis), { sourceType: "suno_original" });
    const result = await applyMastering(src, validatePlan(proposal));
    ok(result.audio === src && result.appliedOperations.length === 0);
    const rendered = await runMastering(src, { analysisOptions: { noise: false }, outputOptions: { bitDepth: 32 } });
    const output = await decodeWav(rendered.wav);
    near(output.channels[0][7], Math.fround(src.channels[0][7]), 0);
  },
  async envelopeTimingAndSelectiveLeveler() {
    const src = changingTone();
    const analysis = await analyze(src, { noise: false });
    const proposal = await proposeMastering(src, analysis, null, { sourceType: "suno_original" });
    const selectable = proposal.operations.filter(x => x.type === "leveler");
    ok(selectable.length >= 2, JSON.stringify(selectable.map(x => x.range)));
    const op = selectable[0];
    const plan = validatePlan(proposal, [op.id]);
    const result = await applyMastering(src, plan);
    const range = sampleRange(src, plan.operations[0].range), processed = result.audio.channels[0];
    const original = src.channels[0];
    ok(result.appliedOperations[0].applied);
    for (let i = 0; i < src.length; i++) {
      if (i <= range.start || i >= range.end - 1) near(processed[i], original[i], 0, "unchosen samples remain exact");
    }
    ok(processed.slice(range.start + 100, range.end).some((x, i) => x !== original[range.start + 100 + i]));
    const base = { targetDb: analysis.leveler.targetDb, windowSec: analysis.leveler.windowSec, hopSec: analysis.leveler.hopSec };
    const frames = await analyzeEnvelope(src, base);
    const curve = computeShapedGainForBatch(frames, analysis.leveler.rawGainDb, base, {
      ...analysis.leveler.shape, shapeAmountPct: 100,
    });
    ok(curve.every((db, i) => db === analysis.leveler.curves.strong[i]));
    const vendor = await applyGainEnvelope(src, curve, base.hopSec);
    const channels = [src.channels[0].slice()];
    await applyCurve(src, channels, { startSec: 0, endSec: src.duration }, curve, base.hopSec, 0);
    for (let i = 0; i < src.length; i += 521) near(channels[0][i], vendor.channels[0][i], 5e-8);
    await rejects(() => validatePlan(proposal, [op.id, op.id]), /duplicate/);
    await rejects(() => validatePlan(proposal, [{ id: op.id, range: { startSec: 0, endSec: src.duration } }]), /range/);
  },
  async levelerIgnoresSustainedChangesAndDefersToWideSpectralSteps() {
    const input = changingTone();
    const options = { sourceType: "suno_original" };
    const analysis = await analyze(input, { noise: false });
    const baseline = await proposeMastering(input, analysis, null, options);
    const bumps = baseline.operations.filter(item => item.type === "leveler");
    ok(bumps.length >= 2 && bumps[0].parameters.evidence[bumps[0].recommendedStrength].contrastDb >= 3);
    const { startSec, endSec } = bumps[0].range;
    const discontinuity = {
      id: "test-spectral-step", timeSec: startSec - .5,
      anomalyLevel: "high", detailBands: [],
      rangeSuggestion: { range: { startSec: startSec - .5, endSec: (startSec + endSec) / 2 } },
    };
    const withStep = await proposeMastering(input, {
      ...analysis, discontinuities: [...analysis.discontinuities, discontinuity],
    }, null, options);
    ok(!withStep.operations.some(item => item.id === bumps[0].id));
    ok(withStep.operations.some(item => item.id === bumps[1].id));
    ok(withStep.operations.some(item => item.type === "local_spectral_correction"));

    const rate = input.sampleRate;
    const sustained = createAudio(rate, [Float64Array.from({ length: rate * 8 }, (_, i) =>
      Math.sin(i * 2 * Math.PI * 385 / rate) * (i < rate * 4 ? .09 : .55))]);
    const transition = await analyze(sustained, { noise: false, includeTransitions: true });
    ok(transition.discontinuities.length === 0, "a gain step alone should not appear as a tone change");
    ok(transition.leveler.segments.strong.length > 0, "the preview still shows gain changes");
    const proposed = await proposeMastering(sustained, transition, null, options);
    ok(!proposed.operations.some(item => item.type === "leveler"));
    ok(!transition.findings.some(item => item.type === "level_variation"));
  },
  async declickChangesOnlyTheSelectedChannelAndRange() {
    const src = tone({ stereo: true, seconds: 1.3, frequency: 417 });
    const p = src.channels[0].slice();
    p[24000] = .98; p[48000] = -.98;
    const input = withChannels(src, [p, src.channels[1]]);
    const analysis = await analyze(input);
    const proposal = await proposeMastering(input, analysis, null, { sourceType: "suno_original" });
    const clicks = proposal.operations.filter(op => op.type === "declick" && op.selectedByDefault);
    ok(clicks.length >= 2, JSON.stringify(analysis.noise.clicks));
    const result = await applyMastering(input, validatePlan(proposal, [clicks[0].id]));
    ok(result.appliedOperations[0].applied, JSON.stringify(result.appliedOperations));
    ok(Math.abs(result.audio.channels[0][24000]) < .25);
    ok(result.audio.channels[0][48000] === -.98 && result.audio.channels[1].every((x, i) => x === src.channels[1][i]));
  },
  async exportFailurePreservesSourceAndVerificationDetectsNewClipping() {
    const source = tone({ seconds: .55, amplitude: 1.1 });
    const result = await runMastering(source, { analysisOptions: { noise: false } });
    ok(result.audio === source && result.wav === null && result.report.verification.status === "failed");
    ok(result.report.verification.issues.some(x => x.code === "RENDER_OR_EXPORT_FAILED"));
  },
};

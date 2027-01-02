import { analyzeDynamicEq, renderDynamicEq } from "../src/analyzers/deq.js";
import { advice, dynamicEqText, ui } from "../src/i18n/index.js";
import { dynamicEqEvidence, noiseEvidence, sunoNoiseAdvice } from "../src/i18n/format.js";
import { tone, ok, rejects } from "./fixtures.js";
import { createAudio, withChannels } from "../src/core/audio.js";
import { analyze } from "../src/analyzers/index.js";
import { analyzeBursts, analyzeNoise, burstReviewLimit, meetsBurstReviewLimits, screenClicks, spectralPersistence } from "../src/analyzers/noise.js";
import { proposeMastering } from "../src/mastering/advisor.js";
import { validatePlan } from "../src/mastering/plan.js";
import { applyMastering } from "../src/mastering/processor.js";
import { assessFeasibility, makeFindings } from "../src/diagnostics/findings.js";
import { auditTexture } from "../tools/texture-audit.js";

// Non-musical tones near both taper edges and across the full measured band.
// Short level changes activate dynamic EQ without needing copyrighted recordings.
function textureProbe(rate, edge, stereo) {
  const mk = phase => Float64Array.from({ length: 4 * rate }, (_, i) => {
    const t = i / rate;
    const pulse = ((t + .05) % .7) < .18 ? .34 : .035;
    const high = edge === "broad" ?
      .5 * (Math.sin(2 * Math.PI * 6100 * t + phase) + Math.sin(2 * Math.PI * 8500 * t + phase) +
        Math.sin(2 * Math.PI * 11700 * t + phase)) : Math.sin(2 * Math.PI * edge * t + phase);
    const carpet = .016 * (Math.sin(2 * Math.PI * 7200 * t + phase) + Math.sin(2 * Math.PI * 9300 * t + phase));
    return .09 * Math.sin(2 * Math.PI * 410 * t) + pulse * high + carpet;
  });
  return createAudio(rate, stereo ? [mk(0), mk(.7)] : [mk(0)]);
}

export const analysisCases = {
  spectralPersistenceRequiresTheSameBand() {
    const band = (lowHz, db, flatness = .55) => ({
      lowHz, highHz: lowHz + 4000, flatness, noiseFloor: 10 ** (db / 10) * 2048 ** 2 / (4 * 171),
    });
    const screen = (frames, estimationConfidence = .7) => spectralPersistence({
      segments: frames.map(bands => ({ bands })), estimationConfidence, recommendedBypass: true,
    }, 48000, 2048);
    const stable = Array.from({ length: 8 }, (_, i) => [band(4000, i < 3 ? -64 : -60)]);
    ok(screen(stable).candidate);
    ok(!screen(stable, .69).sufficient && !screen(stable.slice(0, 5)).candidate);
    ok(!screen(stable.map((_, i) => [band(4000, i < 3 ? -64 : -59)])).candidate);
    ok(!screen(stable.map(() => [band(4000, -65)])).candidate);
    ok(!screen(stable.map(() => [band(4000, -50, .54)])).candidate);
    ok(!screen(stable.map((_, i) => [band(4000, i % 2 ? -50 : -80),
      band(8000, i % 2 ? -80 : -50)])).candidate);
  },
  async clickDeviationFloor() {
    const step = 1 / 32768;
    const samples = new Float32Array(48000);
    samples[3746] = step;
    samples[3778] = step;
    samples[3794] = step;
    samples[3834] = step;
    samples[12000] = -step;
    samples[24000] = .1;
    const input = withChannels(tone({ seconds: 1 }), [samples]);
    const { clicks } = await analyzeNoise(input);
    ok(clicks.length === 1 && clicks[0].startSample === 24000, JSON.stringify(clicks));
    const candidates = [100, 200].map(startSample => ({
      channel: 0, startSample, endSample: startSample + 1,
    }));
    samples.fill(.125, 0, 300);
    samples[100] -= step;
    samples[200] += 2 * step;
    const retained = screenClicks(input, candidates);
    ok(retained.length === 1 && retained[0].startSample === 200);
  },
  sunoNoiseAdviceFollowsJudgment() {
    const sourceType = "suno_original";
    const click = { id: "click-1", type: "impulse", confidence: "high", repairability: "repairable" };
    const burst = { id: "burst-1", type: "microburst", confidence: "review", repairability: "partial" };
    const sub = { ...click, id: "subsonic_energy", type: "subsonic_energy", confidence: "measured" };
    const analysis = { findings: [click] };
    const overall = () => sunoNoiseAdvice(analysis, sourceType, assessFeasibility(analysis, { sourceType }));
    ok(overall() === advice.sunoRemaster);
    for (const source of ["unknown", "mastered", "suno_remastered"]) {
      ok(sunoNoiseAdvice(analysis, source) === null);
    }
    analysis.findings = [burst];
    ok(sunoNoiseAdvice(analysis, sourceType) === advice.sunoRemaster && overall() === null);
    analysis.findings = [burst, sub];
    ok(assessFeasibility(analysis).status === "mastering_recommended" && overall() === null);
    analysis.findings = [{ ...burst, type: "spectral_noise" }];
    ok(sunoNoiseAdvice(analysis, sourceType) === null);
  },
  clickLabels() {
    ok(ui.selection("클릭음 제거", 5, 5) === "클릭음 제거: 5 / 5 선택");
    ok(noiseEvidence({ channel: 0, confidence: .81 }, 2).join(" / ") === "왼쪽 채널: 신뢰도 0.81");
  },
  async noiseAnalysisDoesNotChangeAudio() {
    const src = tone({ frequency: 420, seconds: 1.2, stereo: true });
    const left = src.channels[0].slice();
    const at = 24000;
    left[at] = .91;
    const click = withChannels(src, [left, src.channels[1]]);
    const analysis = await analyze(click);
    ok(left[at] === .91, "analysis changed the source");
    ok(analysis.noise.clicks.some(candidate => candidate.channel === 0 &&
      Math.abs(candidate.timeSec - .5) < .01), JSON.stringify(analysis.noise.clicks));
    ok(analysis.noise.spectral.status === "measured");
    ok(!analysis.findings.some(f => f.type === "spectral_noise"));
    const proposal = await proposeMastering(click, analysis);
    const manual = proposal.manualOperations[0];
    ok(manual.type === "dynamic_eq" && !manual.recommended && !manual.selectedByDefault);
    ok(!proposal.operations.some(op => op.type === manual.type));
    ok(!validatePlan(proposal, "defaults").operations.some(op => op.type === manual.type));
    ok(validatePlan(proposal, [manual.id]).operations[0].type === manual.type);
    ok(manual.allowedStrengths.join() === "weak");
    const comparison = await proposeMastering(click, analysis, null, { compareDenoise: true });
    ok(!proposal.manualOperations.some(op => op.type === "spectral_denoise"));
    for (const strength of ["weak", "medium", "strong"]) {
      const plan = validatePlan(comparison, [{ id: "spectral-denoise", strength }]);
      ok(plan.operations.length === 1 && plan.operations[0].strength === strength);
    }
    ok(!comparison.operations.some(op => op.allowedStrengths.includes("strong")));
  },
  async textureAvailabilityMessages() {
    const message = eq => dynamicEqEvidence(eq)[0];
    ok(message(await analyzeDynamicEq(tone({ rate: 22050 }))) === dynamicEqText.lowSampleRate);
    for (const rate of [24000, 48000]) {
      ok(message(await analyzeDynamicEq(tone({ rate, amplitude: 0 }))) === dynamicEqText.inactive);
    }
    const skipped = await analyze(tone({ rate: 48000 }), { noise: false });
    ok(message(skipped.noise.dynamicEq) === dynamicEqText.disabled);
    ok(message(undefined) === dynamicEqText.unavailable);
    ok(!message({ status: "unavailable" }).includes("24 kHz"));
  },
  async dynamicEqTracksLocalRisesAndMatchesPreview() {
    const quiet = await analyzeDynamicEq(tone({ amplitude: 0 }));
    ok(!quiet.range && !quiet.listenRecommended && quiet.maximumReductionDb === 0);
    ok((await analyzeDynamicEq(tone({ rate: 22050 }))).status === "unavailable");
    const steady = await analyzeDynamicEq(tone({ frequency: 8000, seconds: 2 }));
    ok(!steady.listenRecommended && steady.activePercent < 1);
    const src = tone({ stereo: true, seconds: 8 });
    for (let i = 48000; i < src.length; i++) {
      if (i % 24000 < 9600) src.channels[0][i] += .3 * Math.sin(2 * Math.PI * 8000 * i / 48000);
    }
    const original = src.channels[0].slice();
    const before = await analyze(src, { spectral: false });
    ok(before.noise.spectral.reason === "disabled");
    const eq = before.noise.dynamicEq;
    ok(eq.listenRecommended && eq.activePercent >= 10 && eq.bestAverageDb >= 1);
    ok(eq.maximumReductionDb <= 2.69 && eq.range.startSec > 0);
    const proposal = await proposeMastering(src, before);
    ok(!validatePlan(proposal, "defaults").operations.some(op => op.type === "dynamic_eq"));
    const plan = validatePlan(proposal, ["dynamic-eq"]);
    const { audio, appliedOperations } = await applyMastering(src, plan);
    ok(appliedOperations[0].actualSettings.averageReductionDb === eq.averageReductionDb);
    ok(original.every((v, i) => src.channels[0][i] === v));
    ok(audio.channels[0].some((v, i) => Math.abs(v - original[i]) > .03));
    const clip = await renderDynamicEq(src, eq.range);
    const start = Math.round(eq.range.startSec * src.sampleRate);
    ok(clip.length === 6 * src.sampleRate);
    ok(clip.channels.every((ch, c) => ch.every((v, i) => v === audio.channels[c][start + i])));
  },
  async textureMethodsShareRangeButUseIndependentMasks() {
    const src = tone({ rate: 44100, seconds: 2 });
    let seed = 17;
    const ch = src.channels[0];
    for (let i = 0; i < ch.length; i++) {
      seed = Math.imul(seed, 1664525) + 1013904223 >>> 0;
      ch[i] += (seed / 2 ** 32 - .5) * (i % 7000 < 1400 ? .25 : .035);
    }
    const before = await analyze(src, { spectral: false });
    const range = { startSec: .275, endSec: .87 };
    const outputs = [];
    for (const method of ["dynamic", "wiener", "subtract", "static"]) {
      const proposal = await proposeMastering(src, before, null, { textureMethod: method });
      const plan = validatePlan(proposal, ["dynamic-eq"]);
      const { audio, appliedOperations } = await applyMastering(src, plan);
      ok(appliedOperations[0].actualSettings.method === method);
      const stats = before.noise.dynamicEq.methods[method];
      ok(stats.maximumReductionDb <= 3 && stats.bandReductionDb > 0);
      const clip = await renderDynamicEq(src, range, {}, method);
      const start = Math.round(range.startSec * src.sampleRate);
      ok(clip.channels[0].every((v, i) => v === audio.channels[0][start + i]));
      ok(outputs.every(other => other.some((v, i) => Math.abs(v - clip.channels[0][i]) > 1e-6)));
      outputs.push(clip.channels[0]);
    }
    await rejects(() => proposeMastering(src, before, null, { textureMethod: "bad" }), /Unknown/);
  },
  async textureEstimatedReductionAgreesWithRenderedPcm() {
    for (const [rate, edge, stereo] of [[44100, 6050, false], [48000, 11900, true],
      [96000, "broad", false], [48000, "broad", true]]) {
      const rows = await auditTexture(textureProbe(rate, edge, stereo));
      ok(rows.length === 4 && rows.every(row => row.available), JSON.stringify(rows));
      for (const row of rows) {
        ok(row.estimatedDb > 0 && Math.abs(row.errorDb) < .05, JSON.stringify({ rate, edge, ...row }));
      }
      // An output may be accurately predicted while falling short of the target.
      // The bounded noise estimate must not be exaggerated to force a match.
      ok(rows.find(row => row.method === "subtract").targetGapDb < -.1, JSON.stringify(rows));
      ok(Math.abs(rows.find(row => row.method === "static").targetGapDb) < .05, JSON.stringify(rows));
    }
    // With a sufficiently measurable noise floor all four targets are reachable.
    const rate = 48000;
    let seed = 19;
    const noisy = createAudio(rate, [Float64Array.from({ length: 4 * rate }, (_, i) => {
      const t = i / rate;
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const pulse = ((t + .05) % .7) < .18 ? .22 : .035;
      return .07 * Math.sin(2 * Math.PI * 410 * t) + pulse * Math.sin(2 * Math.PI * 6050 * t) +
        .18 * (seed / 2 ** 32 - .5);
    })]);
    const matched = await auditTexture(noisy);
    ok(matched.length === 4 && matched.every(row => row.available && Math.abs(row.errorDb) < .05 &&
      Math.abs(row.targetGapDb) < .05), JSON.stringify(matched));
    ok((await auditTexture(tone({ amplitude: 0 }))).length === 0);
  },
  async predictableHighNoteIsNotABurst() {
    const input = tone({ frequency: 410, seconds: 1.5, amplitude: .05 });
    for (let i = 0; i < 480; i++) {
      input.channels[0][24000 + i] += .5 * Math.sin(2 * Math.PI * 7400 * i / 48000) * Math.exp(-i / 160);
    }
    const result = await analyzeNoise(input);
    ok(result.burstReview.detectedCount > 0 && !result.bursts.length);
  },
  async microburstBudgetAppliesAfterReviewAcrossBlocks() {
    ok(burstReviewLimit(30) === 200 && burstReviewLimit(180) === 1200);
    ok(burstReviewLimit(300) === 2000 && burstReviewLimit(60.01) === 401);
    // 60 raw events in six seconds. Short impulses must not consume the 40 slots.
    for (const count of [1, 40, 60]) {
      const audio = tone({ rate: 24000, seconds: 6, amplitude: 0, stereo: true });
      const x = audio.channels[0];
      let seed = 5;
      for (let n = 0; n < 60; n++) {
        const start = n * 2400 + 1000;
        for (let j = 0; j < 420; j++) {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          if (n >= 60 - count || j < 30) {
            x[start + j] = j % 115 === 0 ? .76 : (seed / 2 ** 32 - .5) * .35;
          }
        }
      }
      for (let i = 0; i < x.length; i++) x[i] += .14 * Math.sin(i * .04);
      const result = await analyzeBursts(audio);
      ok(result.detectedCount === 60 && result.limit === 40);
      ok(result.limitReached === (count > 40));
      ok(result.bursts.length === Math.min(count, 40));
      ok(result.bursts.at(-1).timeSec > (count > 40 ? 3.9 : 5.9));
    }
  },
  microburstReviewRequiresAllThreeInclusiveLimits() {
    ok(meetsBurstReviewLimits(.90, 12, -30));
    ok(meetsBurstReviewLimits(.967655, 25.5, -25.754));
    ok(!meetsBurstReviewLimits(.899, 25, -20));
    ok(!meetsBurstReviewLimits(.96, 11.25, -25.862));
    ok(!meetsBurstReviewLimits(.952, 14.25, -30.69));
  },
  async microburstReviewRejectsShortNoiseAndPercussion() {
    const start = 24000;
    const noise = tone({ frequency: 410, seconds: 1.5, stereo: true, amplitude: .075 });
    const rate = noise.sampleRate;
    let sampleSeed = 41041, prior = 0;
    for (let i = start; i < start + Math.round(.003 * rate); i++) {
      sampleSeed = (Math.imul(sampleSeed, 1664525) + 1013904223) >>> 0;
      const next = sampleSeed / 2 ** 32 - .5;
      noise.channels[0][i] += .13 * (next - prior);
      prior = next;
    }
    const reviewed = await analyzeNoise(noise);
    ok(reviewed.burstReview.detectedCount > 0 && reviewed.bursts.length === 0);

    const percussion = tone({ frequency: 410, seconds: 1.5, stereo: true, amplitude: .075 });
    for (let i = start; i < start + Math.round(.08 * rate); i++) {
      const t = (i - start) / rate;
      const attack = .2 * Math.sin(2 * Math.PI * 135 * t) * Math.exp(-t / .015) +
        .11 * Math.sin(2 * Math.PI * 7350 * t) * Math.exp(-t / .024);
      for (const channel of percussion.channels) channel[i] += attack;
    }
    const protectedAttack = await analyzeNoise(percussion);
    ok(protectedAttack.burstReview.detectedCount > 0 && protectedAttack.bursts.length === 0);
  },
  async bassReviewIsStrictlyAboveSixtyPercentAndOptIn() {
    const audio = tone({ seconds: 2, frequency: 80 });
    const base = await analyze(audio, { noise: false });
    for (const lowEndReliance of [.35, .411, .60, .6001, .624]) {
      const analysis = { ...base, spectrum: { ...base.spectrum, lowEndReliance } };
      analysis.findings = makeFindings(analysis);
      const proposal = await proposeMastering(audio, analysis, null, { sourceType: "unknown" });
      const op = proposal.operations.find(x => x.id === "eq-bass");
      const review = analysis.findings.find(x => x.id === "bass_balance_review");
      ok(Boolean(op) === (lowEndReliance > .60) && Boolean(op) === Boolean(review));
      if (op) {
        ok(!op.selectedByDefault && op.requiresReview && op.parameters.gainDb === -1);
        ok(op.parameters.reviewRatio === .60 && review.message.includes("60% 초과"));
      }
      ok(!assessFeasibility(analysis).findingIds.includes("bass_balance_review"));
    }
    const manual = await proposeMastering(audio, base, null, { eqGains: { bass: .5 } });
    ok(manual.operations.find(x => x.id === "eq-bass").parameters.gainDb === .5);
  },
  async persistentNonBassPeaksAreOptionalTargetedCuts() {
    const source = tone({ seconds: 8.5 });
    const rate = source.sampleRate;
    let seed = 2027;
    const bed = source.channels[0].map(() => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return .16 * (seed / 2 ** 32 - .5);
    });
    const tones = bed.map((_, i) => [970, 3600, 9500].reduce((sum, frequency) =>
      sum + .09 * Math.sin(2 * Math.PI * frequency * i / rate), 0));
    const options = { noise: false };
    const short = withChannels(source, [bed.map((sample, i) =>
      sample + (i < rate * 2 ? tones[i] : 0))]);
    const brief = await analyze(short, options);
    ok(!brief.spectrum.eqPeakReviews.length, "a short change should not trigger a whole-track cut");

    const audio = withChannels(source, [bed.map((sample, i) => sample + tones[i])]);
    const measured = await analyze(audio, options);
    const proposal = await proposeMastering(audio, measured, null, { sourceType: "unknown" });
    const eqs = proposal.operations.filter(op => op.type === "equalizer");
    ok(eqs.length === 3 && eqs.every(op => !op.selectedByDefault && op.requiresReview));
    ok(eqs.map(op => op.parameters.bandId).join() === "lowMid,highMid,high");
    const lowMid = eqs[0];
    ok(lowMid.parameters.lowHz > 700 && lowMid.parameters.gainDb === -.8);
    const rendered = await applyMastering(audio, validatePlan(proposal, [lowMid.id]));
    ok(rendered.appliedOperations.length === 1);
    const filter = rendered.appliedOperations[0].actualSettings.filters[0];
    ok(Math.abs(filter.frequencyHz - 970) < 100 && filter.gainDb === -.8);

    const manual = await proposeMastering(audio, measured, null, { eqGains: { lowMid: -1.2 } });
    const override = manual.operations.find(op => op.id === lowMid.id);
    ok(override.parameters.lowHz === 250 && override.parameters.highHz === 2000 &&
      override.parameters.gainDb === -1.2);
  },
  async policyUsesTheSameMeasurementsAndAllowsNoOp() {
    const src = tone({ seconds: 3.5, stereo: true });
    const analysis = await analyze(src, { noise: false });
    const before = JSON.stringify(analysis);
    const unknown = await proposeMastering(src, analysis, null, { sourceType: "unknown" });
    const original = await proposeMastering(src, analysis, null, { sourceType: "suno_original" });
    ok(unknown.policy.targetLufs === null && original.policy.targetLufs === -14);
    ok(!unknown.operations.some(item => item.selectedByDefault));
    ok(original.operations.some(item => item.type === "normalize"));
    ok(before === JSON.stringify(analysis), "proposal mutated measurements");
  },
  async broadDropWithSparseEqTargetsPrioritizesSourceReview() {
    const audio = tone({ seconds: 2 });
    const base = await analyze(audio, { noise: false });
    function review(score, change, highHz) {
      const event = { id: "step", timeSec: 1, confidence: "singleScale", anomalyLevel: "high", rawScore: score,
        spectralStep: { lowHz: 500, highHz: 16000, medianChangeDb: change, direction: change < 0 ? "drop" : "rise" },
        detailBands: [{ lowHz: 500, highHz, afterDbfs: -40, changeDb: change }] };
      const analysis = { ...base, discontinuities: [event] };
      analysis.findings = makeFindings(analysis);
      return assessFeasibility(analysis);
    }
    const result = review(9.32, -18, 1000);
    ok(result.status === "source_revision_recommended" && result.findingIds.includes("step"));
    ok(result.findings.find(f => f.id === "step").confidence === "singleScale");
    ok(review(8, -18, 4000).status === "limited_improvement");
    ok(review(9, 18, 1000).status === "limited_improvement");
    ok(review(7.99, -18, 1000).status !== "source_revision_recommended");
  },
  async severeClippingIsNotTreatedAsARepairableGainIssue() {
    const src = tone({ seconds: 2 });
    const loud = withChannels(src, [src.channels[0].map((x, i) => i < 480 ? .996 + i / 300000 : x)]);
    const nearFullScale = await analyze(loud, { noise: false });
    ok(nearFullScale.qc.clipEvents === 1 && nearFullScale.qc.hardClipEvents === 0);
    ok(nearFullScale.findings.some(f => f.id === "near_full_scale"));
    ok(assessFeasibility(nearFullScale).status !== "source_revision_recommended");
    const clipped = withChannels(src, [src.channels[0].map((x, i) => i < 480 ? 1 : x)]);
    const analysis = await analyze(clipped, { noise: false });
    ok(analysis.qc.hardClipEvents === 1 && analysis.qc.longestHardClipRun === 480);
    ok(analysis.qc.hardClipExamples[0].channel === 0 && analysis.qc.hardClipExamples[0].samples === 480);
    ok(assessFeasibility(analysis).status === "source_revision_recommended");
    const proposal = await proposeMastering(clipped, analysis, null, { sourceType: "suno_original" });
    ok(!proposal.operations.some(item => item.type === "normalize" && item.selectedByDefault));
  },
};

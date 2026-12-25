import { advice, ui } from "../src/i18n/index.js";
import { noiseEvidence, sunoNoiseAdvice } from "../src/i18n/format.js";
import { tone, ok } from "./fixtures.js";
import { withChannels } from "../src/core/audio.js";
import { analyze } from "../src/analyzers/index.js";
import { analyzeNoise, screenClicks } from "../src/analyzers/noise.js";
import { proposeMastering } from "../src/mastering/advisor.js";
import { validatePlan } from "../src/mastering/plan.js";
import { applyMastering } from "../src/mastering/processor.js";
import { assessFeasibility } from "../src/diagnostics/findings.js";

export const analysisCases = {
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
  },
  async microburstReviewKeepsIsolatedNoiseAndRejectsPercussion() {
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
    const [candidate] = reviewed.bursts;
    ok(reviewed.bursts.length === 1 && candidate.confidence < .95);
    ok(candidate.channels.length === 1 && candidate.channels[0] === 0);
    ok(Math.abs(candidate.timeSec - .5) < .01);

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

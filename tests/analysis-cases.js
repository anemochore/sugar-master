import { tone, ok } from "./fixtures.js";
import { withChannels } from "../src/core/audio.js";
import { analyze } from "../src/analyzers/index.js";
import { proposeMastering } from "../src/mastering/advisor.js";
import { assessFeasibility } from "../src/diagnostics/findings.js";

export const analysisCases = {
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

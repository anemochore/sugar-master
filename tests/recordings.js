// Development only. Run with Deno file read permission for the reference WAV folder.
import { analyze, decodeWav, runMastering } from "../src/index.js";
import { near, ok } from "./fixtures.js";

const directory = Deno.args[0];
if (!directory) throw new Error("Pass the directory containing Meereslied.wav and Nachhall.wav");
const input = async name => decodeWav(await Deno.readFile(directory + "/" + name + ".wav"));
const summary = analysis => ({
  integratedLufs: analysis.loudness.integratedLufs,
  rmsDbfs: analysis.loudness.rmsDbfs,
  truePeakDbtp: analysis.loudness.truePeakDbtp,
  samplePeakDbfs: analysis.loudness.samplePeakDbfs,
  lraLu: analysis.loudness.loudnessRangeLu,
  dr: analysis.dynamics.dr,
  plrDb: analysis.dynamics.plrDb,
  stereoCorrelation: analysis.stereo.correlation,
  lowEndReliance: analysis.spectrum.lowEndReliance,
  highCandidates: analysis.discontinuities.filter(x => x.anomalyLevel === "high").map(x => ({ timeSec: x.timeSec, score: x.rawScore })),
  clicks: analysis.noise.clicks.length,
  bursts: analysis.noise.bursts.length,
});

const core = [
  ["Meereslied", { integratedLufs: -16, rmsDbfs: -18.6, truePeakDbtp: -3.9, dr: 9.1, stereoCorrelation: .7341 }],
  ["Nachhall", { integratedLufs: -15.8, rmsDbfs: -18.6, truePeakDbtp: -4.7, dr: 8.6, stereoCorrelation: .7086 }],
];
for (const [name, baseline] of core) {
  const source = await input(name), start = performance.now();
  let before, result = null;
  if (name === "Meereslied") {
    result = await runMastering(source, {
      selections: ["normalize"], policyOptions: { sourceType: "suno_original" },
    });
    before = result.report.before;
  } else {
    before = await analyze(source);
  }
  const measured = summary(before);
  console.log(JSON.stringify({ name, before: measured, after: result?.report.after ? summary(result.report.after) : null,
    verification: result?.report.verification.status, applied: result?.report.appliedOperations.map(x => ({ type: x.type,
      applied: x.applied, gainDb: x.actualSettings.gainDb })), elapsedSeconds: (performance.now() - start) / 1000,
    rssMiB: Deno.memoryUsage().rss / 2 ** 20 }));
  for (const [key, value] of Object.entries(baseline)) {
    near(measured[key], value, key === "truePeakDbtp" ? .2 : key === "stereoCorrelation" ? .01 : .1, name + " " + key);
  }
  if (name === "Meereslied") {
    ok(measured.highCandidates.length === 1 && Math.abs(measured.highCandidates[0].timeSec - 236.696) < .15,
      JSON.stringify(measured.highCandidates));
    ok(result.wav && result.report.verification.status !== "failed", result.log);
    near(result.report.after.loudness.integratedLufs, -14, .1);
    near(result.report.after.loudness.truePeakDbtp, -1.9, .2);
    near(result.report.after.dynamics.dr, before.dynamics.dr, .05);
  } else ok(!measured.highCandidates.length, JSON.stringify(measured.highCandidates));
}

import { localEqEvidence } from "../src/i18n/format.js";
import { burstGroups } from "../src/reports/burst-groups.js";
import { coreCases } from "./core-cases.js";
import { analysisCases } from "./analysis-cases.js";
import { masteringCases } from "./mastering-cases.js";
import { dspCases } from "./dsp-cases.js";
for (const [name, run] of Object.entries({ ...coreCases, ...analysisCases, ...masteringCases, ...dspCases })) Deno.test(name, run);

import { parseArgs } from "../tools/cli.js";
import { ok } from "./fixtures.js";

Deno.test("Listening groups respect inclusive 4 s gaps and 10 s spans without merging repairs", () => {
  const events = [12, 0, 4, 8, 10, 16.001].map((timeSec) =>
    ({ timeSec, range: { startSec: timeSec, endSec: timeSec + 0.01 } }));
  const before = JSON.stringify(events);
  const groups = burstGroups(events);
  ok(groups.length === 3 && groups[0].events.length === 4);
  ok(groups[0].range.endSec === 10.01 && groups[1].events[0] === events[0]);
  ok(JSON.stringify(events) === before && burstGroups([]).length === 0);
});

Deno.test("CLI supports independent denoise and default mastering modes", () => {
  const defaults = parseArgs("master", ["-s", "suno_original", "album", "*.flac"]);
  ok(defaults.denoise === undefined && defaults.paths.length === 2);
  const contrast = parseArgs("master", ["--denoise=all", "--out-dir", "A B", "--", "-song.wav"]);
  ok(contrast.denoise === "all" && contrast.outDir === "A B" && contrast.paths[0] === "-song.wav");
  for (const args of [["analyze", "--denoise", "weak"], ["master", "--denoise", "bad"],
    ["master", "--denoise", "all", "--denoise=weak"], ["master", "--out-dir", "-s"]]) {
    let rejected = false;
    try { parseArgs(args[0], [...args.slice(1), "a.wav"]); } catch { rejected = true; }
    ok(rejected, JSON.stringify(args));
  }
});

import { checkInput, combineSettings, selectOperations } from "../tools/master-options.js";
import { analyze, proposeMastering, renderMastering, createReport, formatLog } from "../src/index.js";
import { audioFingerprint } from "../src/core/audio.js";
import { tone, rejects } from "./fixtures.js";
import { cells } from "../src/reports/log.js";

function configured(args, doc) {
  return combineSettings(parseArgs("master", [...args, "track.wav"]), doc);
}

Deno.test("CLI validates options, JSON keys and experimental mode conflicts", async () => {
  for (const args of [["--target", "-45"], ["--width", "1.3"], ["--true-peak", "1"],
    ["--denoise", "weak", "--texture", "wiener"], ["--eq", "bass=-3"],
    ["--range", "1:2"], ["--compare", "raw", "--range", "4:2"], ["--bit-depth", "8"]]) {
    await rejects(() => configured(args), /./);
  }
  await rejects(() => configured([], { policy: { targetLUFS: -13 } }), /targetLUFS/);
  await rejects(() => configured([], { after: {} }), /원본/);
  const options = configured(["--target", "keep", "--limiter", "off", "--width", "0.9"],
    { policy: { targetLufs: -15, truePeakCeilingDbtp: -2 }, limiter: "auto" });
  const p = options.settings.policy;
  ok(p.targetLufs === null && !p.allowLimiting && p.truePeakCeilingDbtp === -2 && p.stereoWidthScale === .9);
});

Deno.test("Web analysis and result JSON replay exact choices using fresh proposals", async () => {
  const a = tone({ seconds: 3.5, stereo: true });
  const before = await analyze(a, { spectral: false });
  const first = configured(["--eq", "bass=-1", "--eq", "high=0.5", "--width", "1.1",
    "--target", "-18", "--bit-depth", "16", "--skip", "eq-high"]);
  const proposal = await proposeMastering(a, before, null, first.settings.policy);
  const selections = selectOperations(proposal, first.settings, first.overrides);
  ok(selections.map(s => s.id).sort().join() === "eq-bass,normalize,stereo-width");
  const web = createReport({ before, proposal });
  const old = configured([], web);
  ok(!selectOperations(proposal, old.settings, old.overrides).some(op => op.id === "eq-bass"));
  const empty = configured([], { ...web, masteringSettings: { policy: first.settings.policy, selections: [] } });
  ok(!selectOperations(proposal, empty.settings, empty.overrides).length);
  web.masteringSettings = { policy: first.settings.policy, selections, bitDepth: 16 };
  const original = await renderMastering(a, before, null, proposal, selections, { outputOptions: { bitDepth: 16 } });
  ok(original.wav);
  for (const doc of [web, original.report]) {
    const opts = configured([], JSON.parse(JSON.stringify(doc)));
    checkInput(a, opts);
    await rejects(() => checkInput(tone({ frequency: 300 }), opts), /일치/);
    const fresh = await proposeMastering(a, before, null, opts.settings.policy);
    const selected = selectOperations(fresh, opts.settings, opts.overrides);
    const replay = await renderMastering(a, before, null, fresh, selected, { outputOptions: opts.settings });
    ok(audioFingerprint(original.audio) === audioFingerprint(replay.audio));
  }
  const log = formatLog(original.report);
  ok(cells("한글 20 Hz") === 10 && log.includes("═".repeat(88)) && log.includes("음량 흐름"));
  ok(log.includes("█") && log.includes("── 주파수 밸런스"));
});

Deno.test("CLI distinguishes suggesting a limiter from applying it, and filters by operation", async () => {
  const a = tone({ seconds: 2 });
  const before = await analyze(a, { noise: false });
  before.loudness.truePeakDbtp = -1.5;
  before.findings = [];
  for (const mode of ["off", "suggest", "auto"]) {
    const o = configured(["--limiter", mode, "--target", "-14"]);
    const p = await proposeMastering(a, before, null, o.settings.policy);
    const ids = selectOperations(p, o.settings, o.overrides).map(s => s.id);
    ok(p.operations.some(op => op.id === "limiter") === (mode !== "off"));
    ok(ids.includes("limiter") === (mode === "auto"));
  }
});

Deno.test("Text reports keep long lines intact and align mixed Korean and ASCII columns", async () => {
  const before = await analyze(tone({ seconds: 1 }), { noise: false });
  const event = {
    id: "example", anomalyLevel: "high", timeSec: 236.696,
    changeScore: 3.4, rawScore: 9.32, scoreScale: [0, 10],
    types: [], displayBands: [], detectionRange: { startSec: 236, endSec: 237 },
  };
  const long = "긴 설명을 한 줄에 표시해. ".repeat(12).trim();
  const findings = [
    { id: "tone", sourceId: event.id, type: "spectral_discontinuity", severity: "moderate" },
    { id: "extra", type: "example", message: long, severity: "minor" },
  ];
  const assessment = { status: "limited_improvement", findingIds: ["tone", "extra"], cautions: [] };
  const verification = { status: "pass", issues: [], comparison: {
    integratedLufs: { before: -16, after: -12.57, delta: 3.43, status: "changed" },
    longestClipRun: { before: 0, after: 0, delta: 0, status: "unchanged" },
  } };
  const log = formatLog(createReport({
    before: { ...before, findings, discontinuities: [event] }, assessment, verification,
  }));
  ok(log.includes([
    "  검출 시점 3:56.696 / 구간 변화 점수 3.40점 / 음색 변화 점수 9.32점 (10점 만점)",
    "    ▸ 이 시점 전후로 음색 차이가 커. 원본을 들어 보고 변화가 이어지는 구간을 확인해.",
    "    ▸ 끊긴 악기 소리는 EQ로 되살릴 수 없어.",
    "    ▸ 주의",
  ].join("\n")));
  ok(log.includes(long));
  const rows = log.split("\n").filter(s => /^  (통합 음량 |최장 근접 구간 )/.test(s) && / (변화|유지)$/.test(s));
  ok(rows.length === 2 && rows[1].includes("0 샘플"));
  ok(cells(rows[0]) === cells(rows[1]));
});


Deno.test("Local EQ explains original levels for each eligible band", () => {
  const lines = localEqEvidence({ eventTimeSec: 236.696, bands: [
    { lowHz: 5120, highHz: 6450.8, afterDbfs: -58.90467 },
    { lowHz: 6450.8, highHz: 8127, afterDbfs: -61.999 },
  ] });
  ok(lines.length === 3 && lines[0].includes("3:56.696") && lines[0].includes("−62 dBFS 초과"));
  ok(lines[1].includes("5,120–6,451 Hz") && lines[1].includes("−58.90 dBFS"));
  ok(lines[2].includes("−61.999 dBFS"));
  ok(localEqEvidence({ bands: [] }).length === 0);
});

import { decodeInput } from "../src/io/input.js";

Deno.test("Lossless input handles ID3 wrappers without relaxing sample-count checks", async () => {
  const raw = new Uint8Array(42);
  raw.set([102, 76, 97, 67, 128, 0, 0, 34]);
  raw[25] = 1;
  let calls = 0;
  const codec = () => ({ FLACDecoder: class {
    decodeFile(bytes) {
      calls++;
      ok((bytes.length === raw.length || bytes.length === raw.length + 16) && raw.every((x, i) => x === bytes[i]));
      return { errors: [], samplesDecoded: 1, bitDepth: 16, sampleRate: 44100,
        channelData: [new Float32Array(1)] };
    }
    free() {}
  } });
  for (const footer of [false, true]) {
    const skip = 10 + 129 + (footer ? 10 : 0);
    const tagged = new Uint8Array(skip + raw.length + 128);
    tagged.set([73, 68, 51, footer ? 4 : 3, 0, footer ? 16 : 0, 0, 0, 1, 1]);
    if (footer) tagged.set([51, 68, 73], skip - 10);
    tagged.set(raw, skip);
    tagged.set([84, 65, 71], skip + raw.length);
    ok((await decodeInput(tagged, codec)).length === 1);
    tagged[6] = 128;
    await decodeInput(tagged, codec).then(() => ok(false), () => {});
  }
  ok(calls === 2);
  raw[25] = 2;
  await decodeInput(raw, codec).then(() => ok(false), () => {});
});

Deno.test("Large WavPack input rotates only between complete blocks and preserves PCM order", async () => {
  const block = 9 * 1024 * 1024;
  const bytes = new Uint8Array(2 * block);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < 2; i++) {
    const pos = i * block;
    view.setUint32(pos, 0x7776706b);
    view.setUint32(pos + 4, block - 8, true);
    view.setUint32(pos + 12, 2, true);
    view.setUint32(pos + 16, i, true);
    view.setUint32(pos + 20, 1, true);
    view.setUint32(pos + 24, 0x1801, true);
  }
  let opened = 0, freed = 0;
  const audio = await decodeInput(bytes, () => ({
    decoder() {
      ok(freed === opened);
      opened++;
      return {
        decode(part) {
          ok(part.length === block && part[16] === opened - 1);
          return { sampleRate: 44100, channelData: [Float32Array.of(part[16] / 2)] };
        },
        free() { freed++; },
      };
    },
  }));
  ok(opened === 2 && freed === 2 && audio.length === 2);
  ok(audio.channels[0][0] === 0 && audio.channels[0][1] === .5);
});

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

import { coreCases } from "./core-cases.js";
import { analysisCases } from "./analysis-cases.js";
import { masteringCases } from "./mastering-cases.js";
import { dspCases } from "./dsp-cases.js";
for (const [name, run] of Object.entries({ ...coreCases, ...analysisCases, ...masteringCases, ...dspCases })) Deno.test(name, run);

import { parseArgs } from "../tools/cli.js";
import { ok } from "./fixtures.js";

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

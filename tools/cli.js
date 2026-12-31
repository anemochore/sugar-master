import { audioExtension, decodeInput } from "./cli-audio.js";
import { exportName } from "../src/reports/filename.js";
import { cli, usage } from "../src/i18n/index.js";
import { join, parse, resolve } from "node:path";
import {
  analyze,
  assessFeasibility,
  createReport,
  formatLog, formatJson, encodeWav, extractSegment, createComparisonAudio,
  proposeMastering,
  renderMastering,
} from "../src/index.js";

import { parseArgs, combineSettings, checkInput, selectOperations } from "./master-options.js";
export { parseArgs };

const isWindows = Deno.build.os === "windows";

async function resolveInput(path, master) {
  const { base, dir, root } = parse(path);
  if (/[?*]/.test(dir.slice(root.length))) {
    throw new Error(cli.invalidPattern);
  }
  if (!/[?*]/.test(base)) {
    if ((await Deno.stat(path)).isDirectory) return resolveInput(join(path, "*"), master);
    return [path];
  }

  const pattern = Array.from(base, (character) => {
    if (character === "*") return ".*";
    if (character === "?") return ".";
    return "\\^$+.()|{}[]".includes(character) ? "\\" + character : character;
  }).join("");
  const matcher = new RegExp("^" + pattern + "$", isWindows ? "isu" : "su");
  const directory = dir || ".";
  const matches = [];
  for await (const entry of Deno.readDir(directory)) {
    if (
      entry.isFile && audioExtension.test(entry.name) && matcher.test(entry.name) &&
      !(master && /\.sugar-master(?:\.\d+)?\.wav$/i.test(entry.name))
    ) {
      matches.push(entry.name);
    }
  }
  if (!matches.length) throw new Error(cli.noMatch);
  return matches.sort().map((name) => join(directory, name));
}

async function exists(path) {
  try {
    await Deno.lstat(path);
    return true;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return false;
    throw error;
  }
}

// Reserve a common sequence number for the report, WAV and optional comparison files.
async function save(base, kind, report, options, log, result, audio) {
  const files = [[kind, "log", () => log]];
  if (options.json) files.push([kind, "json", () => formatJson(report)]);
  if (options.listen) {
    const clip = extractSegment(audio, options.listen);
    files.push(["master", "wav", () => encodeWav(clip, { bitDepth: 32 }).blob.stream(),
      join(parse(base).dir, parse(base).name + ".listen.wav")]);
  }
  if (result?.wav) {
    files.push(["master", "wav", () => result.wav.blob.stream()]);
    if (options.outputReport) {
      const output = createReport({ after: report.after, outputPolicy: report.proposal.policy });
      files.push(["after", "log", () => formatLog(output, options)]);
      if (options.json) files.push(["after", "json", () => formatJson(output)]);
    }
    if (options.compare) {
      const pair = createComparisonAudio(audio, result.audio, report.before, report.after, options.range);
      const matched = options.compare === "matched";
      const channels = matched ? [pair.matchedA, pair.matchedB, pair.loudnessMatchedDifference]
        : [pair.original, pair.processed, pair.rawDifference];
      for (const [i, label] of ["A", "B", "A-B"].entries()) {
        files.push(["master", "wav", () => encodeWav(channels[i], { bitDepth: 32 }).blob.stream(),
          base.slice(0, -4) + "." + options.compare + "-" + label + ".wav"]);
      }
    }
  }
  for (let index = 1;; index++) {
    const names = files.map(([k, ext, , path]) => exportName(path ?? base, k, ext, index));
    if ((await Promise.all(names.map(exists))).some(Boolean)) continue;
    for (const [i, [, ext, content]] of files.entries()) {
      const path = names[i];
      if (ext === "wav") await Deno.writeFile(path, content(), { createNew: true });
      else await Deno.writeTextFile(path, content(), { createNew: true });
      console.error(ext === "wav" ? cli.wavSaved(path) : cli.saved(path));
    }
    return;
  }
}

async function masterFile(path, audio, before, assessment, proposal, options) {
  const { denoise, outDir, settings } = options;
  const file = parse(path);
  const dir = outDir ?? file.dir;

  const input = cli.input(path, proposal.policy.sourceType);
  const manual = proposal.manualOperations.find(op => op.type === "spectral_denoise");
  const summary = [];
  let failed = false;
  for (const strength of denoise === "all" ? ["weak", "medium", "strong"] : [denoise]) {
    const stem = file.name + (strength ? ".denoise-" + strength : "");
    const base = join(dir, stem + ".wav");
    const heading = input + "\n" + (strength ? cli.masterMode(strength) : cli.selectedMode(options.selected.length));
    const selected = strength ? (manual ? [{ id: manual.id, strength }] : [])
      : options.selected;
    if (!selected.length) {
      const reason = strength ? cli.unavailable : cli.noDefaults;
      const report = createReport({ before, assessment, proposal });
      if (!strength) report.masteringSettings = options.snapshot;
      const log = heading + "\n" + reason + "\n\n" + formatLog(report, options);
      console.log(log.trimEnd());
      await save(base, "master", report, options, log);
      return !strength;
    }
    // Each comparison uses the untouched source and the same analysis.
    const result = await renderMastering(audio, before, assessment,
      proposal, selected, { outputOptions: { bitDepth: settings.bitDepth ?? 24 } });
    const { report, wav } = result;
    const log = options.bands || options.curve ? formatLog(report, options) : result.log;
    if (!strength) report.masteringSettings = options.snapshot;
    const applied = report.appliedOperations.find(op => op.applied);
    const note = !wav ? cli.verificationFailed : !applied ? cli.bypassed : "";
    failed ||= !wav;
    const line = strength && applied ? cli.reduction(strength, applied.actualSettings) : "";
    if (strength) summary.push(line || cli.masterMode(strength) + " / " + note);
    const output = [heading, line, note, log].filter(Boolean).join("\n\n");
    console.log(output.trimEnd());
    await save(base, "master", report, options, output + "\n", applied ? result : null, audio);
  }
  if (summary.length > 1) console.log([cli.comparison(path), ...summary].join("\n"));
  return !failed;
}

async function processFiles(command, options) {
  const { paths: inputs, denoise, outDir } = options;
  const policy = options.settings.policy;
  const paths = new Map();
  let failed = false;
  for (const input of inputs) {
    try {
      for (const path of await resolveInput(input, command === "master")) {
        const absolute = resolve(path);
        const key = isWindows ? absolute.toLowerCase() : absolute;
        if (!paths.has(key)) paths.set(key, path);
      }
    } catch (error) {
      console.error(input + " / " + error.message);
      failed = true;
    }
  }
  for (const path of paths.values()) {
    console.error(cli.analyzing(path));
    try {
      const audio = await decodeInput(await Deno.readFile(path));
      checkInput(audio, options);
      if (outDir) await Deno.mkdir(outDir, { recursive: true });
      const before = await analyze(audio, { includeTransitions: true, spectral: Boolean(denoise) });
      const assessment = assessFeasibility(before, policy);
      const proposal = await proposeMastering(
        audio,
        before,
        assessment,
        policy,
      );
      const selected = denoise ? [] : selectOperations(proposal, options.settings, options.overrides);
      const snapshot = { policy, selections: selected, bitDepth: options.settings.bitDepth ?? 24 };
      if (command === "master") {
        if (!await masterFile(path, audio, before, assessment, proposal, { ...options, selected, snapshot })) failed = true;
        continue;
      }
      const report = createReport({ before, assessment, proposal });
      report.masteringSettings = snapshot;
      const text = cli.input(path, proposal.policy.sourceType) + "\n\n" + formatLog(report, options);
      console.log(text.trimEnd());
      await save(outDir ? join(outDir, parse(path).base) : path, "before", report, options, text, null, audio);
    } catch (error) {
      console.error(
        path + " / " + (error instanceof Error ? error.message : String(error)),
      );
      failed = true;
    }
  }
  return failed ? 1 : 0;
}

export function main([command, ...args]) {
  if (command === "--help" || command === "-h") {
    console.log(usage);
    return 0;
  }
  if (command !== "analyze" && command !== "master") {
    console.error(usage);
    return 2;
  }
  let options;
  try {
    options = parseArgs(command, args);
  } catch (error) {
    console.error(error.message + "\n\n" + usage);
    return 2;
  }
  if (options.help) {
    console.log(usage);
    return 0;
  }
  try {
    const doc = options.preset ? JSON.parse(Deno.readTextFileSync(options.preset).replace(/^\uFEFF/, "")) : {};
    return processFiles(command, combineSettings(options, doc));
  } catch (error) {
    console.error(error.message);
    return 2;
  }
}

if (import.meta.main) Deno.exitCode = await main(Deno.args);

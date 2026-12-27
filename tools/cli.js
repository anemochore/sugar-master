import { audioExtension, decodeInput } from "./cli-audio.js";
import { exportName } from "../src/reports/filename.js";
import { cli, sources, usage } from "../src/i18n/index.js";
import { join, parse, resolve } from "node:path";
import {
  analyze,
  assessFeasibility,
  createReport,
  formatLog,
  proposeMastering,
  renderMastering,
} from "../src/index.js";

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

async function writeLog(path, text) {
  for (let index = 1;; index++) {
    const logPath = exportName(path, "before", "log", index);
    try {
      await Deno.writeTextFile(logPath, text, { createNew: true });
      return logPath;
    } catch (error) {
      if (!(error instanceof Deno.errors.AlreadyExists)) throw error;
    }
  }
}

const variants = ["weak", "medium", "strong"];

export function parseArgs(command, args) {
  const paths = [];
  let sourceType, denoise, outDir;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") {
      paths.push(...args.slice(i + 1));
      break;
    }
    if (arg === "--help" || arg === "-h") return { help: true };
    const key = arg.split("=", 1)[0];
    const read = () => arg.includes("=") ? arg.slice(key.length + 1) : args[++i];
    if (key === "--source-type" || key === "-s") {
      if (sourceType !== undefined) throw new Error(cli.duplicateSource);
      sourceType = read();
      if (!sourceType || sourceType.startsWith("-")) throw new Error(cli.missingSource);
      if (!Object.hasOwn(sources, sourceType)) throw new Error(cli.invalidSource(sourceType));
    } else if (command === "master" && key === "--denoise") {
      if (denoise !== undefined) throw new Error(cli.invalidDenoise);
      denoise = read();
      if (![...variants, "all"].includes(denoise)) throw new Error(cli.invalidDenoise);
    } else if (command === "master" && key === "--out-dir") {
      if (outDir !== undefined) throw new Error(cli.invalidDirectory);
      outDir = read();
      if (!outDir || outDir.startsWith("-")) throw new Error(cli.invalidDirectory);
    } else if (arg.startsWith("-")) {
      throw new Error(cli.invalidOption(arg));
    } else {
      paths.push(arg);
    }
  }
  if (!paths.length) throw new Error(cli.missingInput);
  return { paths, sourceType: sourceType ?? "unknown", denoise, outDir };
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

async function saveResult(base, log, wav) {
  for (let index = 1;; index++) {
    const logPath = exportName(base, "master", "log", index);
    const wavPath = exportName(base, "master", "wav", index);
    if (await exists(wavPath) || await exists(logPath)) continue;
    try {
      await Deno.writeTextFile(logPath, log, { createNew: true });
    } catch (error) {
      if (error instanceof Deno.errors.AlreadyExists) continue;
      throw error;
    }
    console.error(cli.saved(logPath));
    if (wav) {
      await Deno.writeFile(wavPath, wav.blob.stream(), { createNew: true });
      console.error(cli.wavSaved(wavPath));
    }
    return;
  }
}

async function masterFile(path, audio, before, assessment, proposal, options) {
  const { denoise, outDir } = options;
  const file = parse(path);
  const dir = outDir ?? file.dir;
  if (outDir) await Deno.mkdir(outDir, { recursive: true });
  const input = cli.input(path, proposal.policy.sourceType);
  const manual = proposal.manualOperations.find(op => op.type === "spectral_denoise");
  const summary = [];
  let failed = false;
  for (const strength of denoise === "all" ? variants : [denoise]) {
    const stem = file.name + (strength ? ".denoise-" + strength : "");
    const base = join(dir, stem + ".wav");
    const heading = input + "\n" + cli.masterMode(strength);
    const selected = strength ? (manual ? [{ id: manual.id, strength }] : [])
      : proposal.operations.filter(op => op.selectedByDefault).map(op => op.id);
    if (!selected.length) {
      const reason = strength ? cli.unavailable : cli.noDefaults;
      const log = heading + "\n" + reason + "\n\n" +
        formatLog(createReport({ before, assessment, proposal }));
      console.log(log.trimEnd());
      await saveResult(base, log, null);
      return !strength;
    }
    // Each comparison uses the untouched source and the same analysis.
    const { report, wav, log } = await renderMastering(audio, before, assessment,
      proposal, selected, { outputOptions: { bitDepth: 24 } });
    const applied = report.appliedOperations.find(op => op.applied);
    const note = !wav ? cli.verificationFailed : !applied ? cli.bypassed : "";
    failed ||= !wav;
    const line = strength && applied ? cli.reduction(strength, applied.actualSettings) : "";
    if (strength) summary.push(line || cli.masterMode(strength) + " / " + note);
    const output = [heading, line, note, log].filter(Boolean).join("\n\n");
    console.log(output.trimEnd());
    await saveResult(base, output, applied ? wav : null);
  }
  if (summary.length > 1) console.log([cli.comparison(path), ...summary].join("\n"));
  return !failed;
}

async function processFiles(command, options) {
  const { paths: inputs, sourceType, denoise } = options;
  const policy = denoise ? { sourceType, targetLufs: null, compareDenoise: true } : { sourceType };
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
      const before = await analyze(audio, { includeTransitions: true, spectral: Boolean(denoise) });
      const assessment = assessFeasibility(before, policy);
      const proposal = await proposeMastering(
        audio,
        before,
        assessment,
        policy,
      );
      if (command === "master") {
        if (!await masterFile(path, audio, before, assessment, proposal, options)) failed = true;
        continue;
      }
      const text = cli.input(path, proposal.policy.sourceType) + "\n\n" +
        formatLog(createReport({ before, assessment, proposal }));

      console.log(text.trimEnd());
      const logPath = await writeLog(path, text);
      console.error(cli.saved(logPath));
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
  return processFiles(command, options);
}

if (import.meta.main) Deno.exitCode = await main(Deno.args);

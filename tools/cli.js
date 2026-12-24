import { cli, sources, usage } from "../src/i18n/index.js";
import { join, parse, resolve } from "node:path";
import {
  analyze,
  assessFeasibility,
  createReport,
  decodeWav,
  formatLog,
  proposeMastering,
} from "../src/index.js";

const isWindows = Deno.build.os === "windows";

async function resolveInput(path) {
  const { base, dir, root } = parse(path);
  if (/[?*]/.test(dir.slice(root.length))) {
    throw new Error(cli.invalidPattern);
  }
  if (!/[?*]/.test(base)) return [path];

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
      entry.isFile && /\.wav$/i.test(entry.name) && matcher.test(entry.name)
    ) {
      matches.push(entry.name);
    }
  }
  if (!matches.length) throw new Error(cli.noMatch);
  return matches.sort().map((name) => join(directory, name));
}

async function writeLog(path, text) {
  const base = path.replace(/\.wav$/i, "") + ".sugar-master";
  for (let index = 1;; index++) {
    const logPath = base + (index === 1 ? "" : "." + index) + ".log";
    try {
      await Deno.writeTextFile(logPath, text, { createNew: true });
      return logPath;
    } catch (error) {
      if (!(error instanceof Deno.errors.AlreadyExists)) throw error;
    }
  }
}

function parseAnalyzeArgs(args) {
  const paths = [];
  let sourceType;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") {
      paths.push(...args.slice(i + 1));
      break;
    }
    if (arg === "--help" || arg === "-h") return { help: true };
    if (
      arg === "--source-type" || arg === "-s" ||
      arg.startsWith("--source-type=")
    ) {
      if (sourceType !== undefined) throw new Error(cli.duplicateSource);
      sourceType = arg.startsWith("--source-type=")
        ? arg.slice("--source-type=".length)
        : args[++i];
      if (!sourceType || sourceType.startsWith("-")) {
        throw new Error(cli.missingSource);
      }
      if (!Object.hasOwn(sources, sourceType)) {
        throw new Error(cli.invalidSource(sourceType));
      }
    } else if (arg.startsWith("-")) {
      throw new Error(cli.invalidOption(arg));
    } else {
      paths.push(arg);
    }
  }
  if (!paths.length) throw new Error(cli.missingInput);
  return { paths, sourceType: sourceType ?? "unknown" };
}

async function analyzeFiles(inputs, sourceType) {
  const policy = { sourceType };
  const paths = new Map();
  let failed = false;
  for (const input of inputs) {
    try {
      for (const path of await resolveInput(input)) {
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
      const audio = await decodeWav(await Deno.readFile(path));
      const before = await analyze(audio, { includeTransitions: true });
      const assessment = assessFeasibility(before, policy);
      const proposal = await proposeMastering(
        audio,
        before,
        assessment,
        policy,
      );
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

function main([command, ...args]) {
  if (command === "--help" || command === "-h") {
    console.log(usage);
    return 0;
  }
  if (command !== "analyze") {
    console.error(usage);
    return 2;
  }
  let options;
  try {
    options = parseAnalyzeArgs(args);
  } catch (error) {
    console.error(error.message + "\n\n" + usage);
    return 2;
  }
  if (options.help) {
    console.log(usage);
    return 0;
  }
  return analyzeFiles(options.paths, options.sourceType);
}

if (import.meta.main) Deno.exitCode = await main(Deno.args);

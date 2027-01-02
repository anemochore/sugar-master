import { readInput } from "./audio-input.js";
import { renderDynamicEq } from "../analyzers/deq.js";
import { screenClicks } from "../analyzers/noise.js";
import { makeFindings } from "../diagnostics/findings.js";
import { hasToneChange } from "../analyzers/discontinuity.js";
import { ui } from "../i18n/index.js";
import {
  ALGORITHM_VERSION,
  analyze,
  applyMastering,
  assessFeasibility,
  comparisonGains,
  createComparisonAudio,
  encodeWav,
  extractSegment,
  proposeMastering,
  validatePlan,
  verifyMasterExport,
} from "../index.js";

let input, before, lastGood, active, current;

function peaks(audio) {
  const count = Math.min(audio.length, 800);
  return Array.from({ length: count }, (_, block) => {
    const start = Math.floor(block * audio.length / count);
    const end = Math.floor((block + 1) * audio.length / count);
    let max = 0;
    for (const channel of audio.channels) {
      for (let i = start; i < end; i++) {
        max = Math.max(max, Math.abs(channel[i]));
      }
    }
    return max;
  });
}

async function makeProposal(policy) {
  if (!policy?.sourceType) {
    current = undefined;
    return { assessment: assessFeasibility(before, { sourceType: "" }) };
  }
  const assessment = assessFeasibility(before, policy);
  current = {
    assessment,
    proposal: await proposeMastering(input, before, assessment, policy),
  };
  return current;
}

async function exportResult(record, outputOptions, executionOptions) {
  const result = await verifyMasterExport(
    input,
    record.before,
    record.assessment,
    record.proposal,
    record.plan,
    record.rendering,
    { outputOptions, executionOptions },
  );
  const { audio, ...reply } = result;
  if (result.wav) {
    lastGood = { ...record, audio, after: result.report.after };
    reply.waveform = peaks(audio);
    reply.playback = comparisonGains(record.before, lastGood.after);
  }
  return reply;
}

globalThis.addEventListener(
  "message",
  async ({ data: { id, type, payload = {} } }) => {
    if (type === "cancel") {
      if (active?.id === id) active.controller.abort();
      return;
    }
    const send = (kind, data) => globalThis.postMessage({ id, kind, data });
    if (active) {
      return send("error", {
        name: "InvalidStateError",
        message: ui.busy,
      });
    }
    const controller = new AbortController();
    const ctx = {
      signal: controller.signal,
      onProgress: (event) => send("progress", event),
    };
    active = { id, controller };
    try {
      let result;
      if (type === "load" || type === "restore") {
        input =
          before =
          lastGood =
          current =
            undefined;
        const { audio, playback } = await readInput(payload.file, ctx);
        input = audio;
        const meta = {
          sampleRate: input.sampleRate,
          channels: input.numChannels,
          durationSec: input.duration,
          ...input.format,
          waveform: peaks(input),
        };
        result = { meta, playback };
        if (type === "restore") {
          // Cached measurements must agree with the current rendering algorithm.
          before = payload.before.algorithmVersion === ALGORITHM_VERSION
            ? payload.before
            : await analyze(input, { ...ctx, includeTransitions: true, spectral: false });
          before.discontinuities = before.discontinuities.filter(hasToneChange);
          before.noise.clicks = screenClicks(input, before.noise.clicks);
          before.findings = makeFindings(before);
          result = {
            ...result,
            before,
            ...await makeProposal(payload.policy),
          };
        }
      } else if (type === "analyze") {
        before = await analyze(input, { ...ctx, includeTransitions: true, spectral: false });
        result = { before, ...await makeProposal() };
      } else if (type === "propose") {
        result = await makeProposal(payload.policy);
      } else if (type === "render") {
        const { assessment, proposal } = current;
        const { selections, outputOptions } = payload;
        const plan = validatePlan(proposal, selections);
        const rendering = await applyMastering(input, plan, ctx);
        result = await exportResult(
          { before, assessment, proposal, plan, rendering },
          outputOptions,
          ctx,
        );
      } else if (type === "reencode") {
        if (!lastGood) throw new Error(ui.noRender);
        result = await exportResult(lastGood, payload.outputOptions, ctx);
      } else if (type === "previewEq") {
        const { method, range } = payload;
        const corrected = await renderDynamicEq(input, range, ctx, method);
        result = {
          range,
          dry: encodeWav(extractSegment(input, range), { bitDepth: 32 }).blob,
          wet: encodeWav(corrected, { bitDepth: 32 }).blob,
        };
      } else if (type === "difference") {
        if (!lastGood) throw new Error(ui.noComparison);
        const compare = createComparisonAudio(
          input,
          lastGood.audio,
          lastGood.before,
          lastGood.after,
          payload.range,
        );
        const audio = payload.matched
          ? compare.loudnessMatchedDifference
          : compare.rawDifference;
        result = {
          blob: encodeWav(audio, { bitDepth: 32 }).blob,
          durationSec: audio.duration,
        };
      } else throw new TypeError(ui.unsupported);
      if (controller.signal.aborted) {
        throw new DOMException(
          ui.abortMessage,
          "AbortError",
        );
      }
      send("result", result);
    } catch (error) {
      send("error", { name: error.name, message: error.message });
    } finally {
      active = null;
    }
  },
);

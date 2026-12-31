import { TEM_HIGH_RES_FREQUENCIES } from "../../vendor/ems-residual.js";
import { burstGroups } from "./burst-groups.js";
import { levelerCandidates } from "../mastering/advisor.js";
import { bassReviewMessage } from "../diagnostics/findings.js";
import { TONE_REVIEW_SCORE } from "../analyzers/discontinuity.js";
import {
  advice,
  issues,
  judgments,
  labels,
  names,
  noiseFindingLabels,
  noiseText,
  reasons,
  reportLabels,
  sectionTitles,
  textureMethods,
  toneAdvice,
  skipped,
  sources,
  strengths,
  text,
  types,
} from "../i18n/index.js";
import {
  changeDescription,
  detectionRanges,
  estimatedGain,
  localEqEvidence,
  findingLine,
  hasAdjustableStrength,
  interval,
  labelDetection,
  levelContrast,
  metric,
  noiseEvidence,
  num,
  signed,
  changeScores,
  dynamicEqEvidence,
  sunoNoiseAdvice,
  subsonicReference,
  suggestedRange,
  time,
} from "../i18n/format.js";

const join = (...parts) => parts.filter(Boolean).join(" / ");
const label = (key, value) => key + " " + value;
const metrics = (block, ...keys) =>
  join(...keys.map((key) => metric(key, block)));
// Give both renderers complete, semantic rows. A detail is never a wrapped fragment.
const group = (summary, ...details) => ({ summary, details: details.filter(Boolean) });
const guidance = message => group("", ...message.split(/(?<=\.) +/));
const section = (title, lines = [], headers, rows, extra) => ({
  ...extra,
  title,
  lines,
  headers,
  rows,
});

const heading = (title, lines = []) => ({ title, lines, major: true });

function analysisSections(analysis, title, leveler, source, view) {
  const {
    info,
    loudness,
    dynamics,
    stereo,
    qc,
    spectrum,
    noise,
    findings,
    discontinuities,
  } = analysis;
  const analysisOnly = source === "";
  const notes = (...keys) =>
    findings.filter((f) => keys.includes(f.type)).map((f) => {
      if (f.type === "bass_balance_review") {
        const message = bassReviewMessage(spectrum.lowEndReliance);
        return findingLine({ ...f, message }, analysis, true);
      }
      return findingLine(f, analysis, true);
    });
  const display = view.bands === "seven" ? spectrum.bhBands : spectrum.displayBands;
  const bands = display.map((b) => [
    (b.label ?? names[b.id] ?? b.id) + " (" + b.lowHz + "–" +
      (b.effectiveHighHz ?? b.highHz) + " Hz)",
    join(
      num(b.dbfs, "dBFS"),
      b.ratio == null ? null : num(b.ratio * 100, "%", 1),
    ),
  ]);
  const blocks = [
    heading(title, [
      text.audio(info.sampleRate, info.channels, time(info.durationSec, 3)),
    ]),
    section(
      sectionTitles.frequency,
      analysisOnly ? [] : notes("bass_balance_review", "persistent_band_peak"),
      [text.band, text.energy],
      bands, { spectrum: display },
    ),
  ];
  if (view.bands === "detail") {
    blocks.push(section(text.detailSpectrum, [], ["Hz", "dBFS"],
      spectrum.referenceGrid.densityDb.map((db, i) => [num(TEM_HIGH_RES_FREQUENCIES[i]), num(db)])));
  }
  const noiseLines = [];
  if (analysis.settings.noise !== false) {
    for (
      const [key, events, count] of [
        ["impulse", noise.clicks, text.candidates],
        ["microburst", noise.bursts, (n) => text.reviewCount(n, burstGroups(noise.bursts).length)],
      ]
    ) {
      const summary = text.labeled(noiseFindingLabels[key][0], count(events.length));
      noiseLines.push(events.length ? group(summary, advice[key]) : summary);
      for (const event of events) {
        const [score, ...details] = noiseEvidence(event, info.channels);
        noiseLines.push(group(join(interval(event.range), score), ...details));
      }
    }
  }
  const remaster = sunoNoiseAdvice(analysis, source);
  if (remaster) noiseLines.push(guidance(remaster));
  blocks.push(section(sectionTitles.noise, noiseLines));

  // The selected source policy determines which leveler segments can actually be proposed.
  const levelLines = leveler
    ? [text.labeled(types.leveler, text.correctionCount(leveler.length))]
    : notes("level_variation");
  if (leveler?.length) levelLines.push(guidance(advice.level_variation));
  if (levelLines.length) {
    blocks.push(section(sectionTitles.leveler, levelLines));
  }

  if (view.curve && analysis.leveler?.curves?.[view.curve]) {
    const segments = analysis.leveler.segments[view.curve];
    blocks.push(section(text.curvePreview(strengths[view.curve], segments.length),
      segments.map(s => interval(s.range)), undefined, undefined, { curve: analysis.leveler.curves[view.curve] }));
  }
  const review = discontinuities.filter((event) => event.anomalyLevel === "high");
  const changes = [text.reviewChanges(review.length, TONE_REVIEW_SCORE)];
  const others = discontinuities.filter((e) => e.anomalyLevel !== "high");
  function change(event, primary) {
    return group(
      join(primary ? labelDetection(event) : time(event.timeSec, 3), changeScores(event)),
      changeDescription(event),
      detectionRanges(event),
      primary && join(...event.displayBands.map(b => label(names[b.id] ?? b.id, signed(b.changeDb)))),
      !analysisOnly && event.rangeSuggestion && suggestedRange(event.rangeSuggestion),
    );
  }
  for (const event of review) changes.push(change(event, true));
  if (review.length) changes.push(group("", ...toneAdvice));
  if (others.length) changes.push(text.referenceChanges(others.length, TONE_REVIEW_SCORE));
  for (const event of others) changes.push(change(event, false));
  blocks.push(
    section(sectionTitles.persistent, noise.dynamicEq?.methods && noise.dynamicEq.range
      ? Object.entries(textureMethods).map(([key, name]) => group(name, ...dynamicEqEvidence(noise.dynamicEq.methods[key])))
      : dynamicEqEvidence(noise.dynamicEq)),
    section(sectionTitles["local-tone"], changes),
    section(sectionTitles.subsonic, [
      join(
        label(text.sub, num(spectrum.subsonicDbfs, "dBFS")),
        subsonicReference(spectrum),
      ),
      ...notes("subsonic_energy"),
    ]),
    section(sectionTitles.dynamics, [
      join(
        metrics(dynamics, "dr", "plrDb", "crestFactorDb"),
        metric("loudnessRangeLu", loudness),
      ),
      ...notes("restricted_dynamics"),
    ]),
    section(sectionTitles.stereo, [
      metrics(stereo, "width", "correlation", "balanceDb", "monoLossDb"),
      ...notes("bass_mono_loss"),
    ]),
    section(sectionTitles.loudness, [
      metrics(
        loudness,
        "integratedLufs",
        "truePeakDbtp",
        "samplePeakDbfs",
        "rmsDbfs",
      ),
      metrics(
        qc,
        "hardClipEvents",
        "longestHardClipRun",
        "clipEvents",
        "dcOffsetDbfs",
      ),
      ...notes("printed_clipping", "near_full_scale"),
    ], undefined, undefined, { timeline: loudness.momentary }),
  );
  return blocks;
}

function proposalRow(op, selection, hasPlan, channels) {
  const p = op.parameters,
    strength = selection?.strength ?? op.recommendedStrength;
  const state = selection
    ? text.selected
    : !hasPlan && op.selectedByDefault
    ? text.defaultSelection
    : text.unselected;
  const details = op.reasonCodes.flatMap((code) => {
    if (code === "RESIDUAL_ENERGY_AVAILABLE") return localEqEvidence(p);
    if (code === "AFFECTED_RANGE_OR_RESIDUAL_UNCONFIRMED" && p.bands?.length) {
      return [text.noRange, ...localEqEvidence(p)];
    }
    return reasons[code] ?? code;
  });
  switch (op.type) {
    case "dynamic_eq":
      details.push(textureMethods[p.method]);
      break;
    case "equalizer":
      details.push(label(names[p.bandId] ?? p.bandId, signed(p.gainDb)));
      break;
    case "normalize":
      details.push(estimatedGain(p));
      break;
    case "declick":
      details.push(
        channels === 1 ? noiseText.mono : noiseText.channels[p.channel],
      );
      break;
    case "limiter":
      details.push(label(text.peakReduction, num(p.maxReductionDb, "dB", 0)));
      break;
    case "stereo_width":
      details.push(label(text.width, num(p.scale)));
      break;
    case "leveler":
      details.push(levelContrast(p.evidence[strength]));
      break;
    case "local_spectral_correction":
      if (!p.bands?.length) details.unshift(label(text.detected, time(p.eventTimeSec, 3)));
      break;
  }
  if (hasAdjustableStrength(op.type)) {
    details.push(
      label(selection ? text.strength : text.recommended, strengths[strength]),
    );
  }
  return [
    types[op.type],
    op.scope === "global" ? text.full : interval(selection?.range ?? op.range),
    join(state, op.requiresReview && text.listen),
    details.filter(Boolean),
  ];
}

export function appliedRow(op, comparison, channels, structured = false) {
  if (!op.applied) {
    const reason = text.skipped(skipped[op.reason] ?? op.reason);
    return [types[op.type], "—", structured ? [reason] : reason];
  }
  const s = op.actualSettings;
  const details = [join(
    op.type === "dynamic_eq" && textureMethods[s.method],
    hasAdjustableStrength(op.type) && strengths[op.strength],
    text.apply,
  )];
  for (const filter of s.filters ?? []) {
    if (filter.frequencyHz != null) {
      details.push(join(
        label(text.eq, num(filter.frequencyHz, "Hz", 0)),
        label(text.gain, signed(filter.gainDb)),
      ));
    }
    if (filter.cutoffHz != null) {
      details.push(label(text.cutoff, num(filter.cutoffHz, "Hz", 1)));
    }
  }
  if (op.type === "local_spectral_correction") {
    const tracked = comparison?.discontinuities.find((e) =>
      op.findingIds.includes(e.beforeId)
    );
    if (tracked) {
      details.push(
        text.change(
          num(tracked.score.before),
          tracked.score.after == null ? null : num(tracked.score.after),
        ),
      );
    }
  }
  if (op.type === "declick") {
    details.push(
      channels === 1 ? noiseText.mono : noiseText.channels[s.channel],
    );
  }
  if (op.type === "stereo_width") details.push(label(text.width, num(s.scale)));
  if (op.type === "microburst" && s.regions.length) {
    details.push(label(
      text.reduction,
      num(Math.max(...s.regions.map((r) => r.renderedMaxReductionDb)), "dB"),
    ));
  }
  for (
    const [key, description] of [
      ["gainDb", text.gain],
      ["maximumReductionDb", text.reduction],
      ["averageReductionDb", text.average],
      ["maximumBoostDb", text.boost],
      ["maximumCutDb", text.reduction],
      ["maxReductionDb", text.peakReduction],
    ]
  ) {
    if (Number.isFinite(s[key])) {
      const amount =
        ["maxReductionDb", "maximumReductionDb", "averageReductionDb"].includes(
            key,
          )
          ? num(s[key], "dB")
          : signed(s[key]);
      details.push(label(description, amount));
    }
  }
  return [types[op.type], interval(op.actualRange), structured ? details : join(...details)];
}

export function comparisonRows(comparison) {
  return Object.entries(labels).map(([key, [name, unit]]) => {
    const item = comparison[key] ?? comparison.stereo?.[key] ?? {};
    return [
      name,
      num(item.before, unit),
      num(item.after, unit),
      signed(item.delta, key === "integratedLufs" ? "LU" : unit),
      judgments[item.status] ?? judgments.unavailable,
    ];
  });
}

export function targetRows(t) {
  return [
    [
      labels.integratedLufs[0],
      t.requestedLufs == null
        ? text.noTarget
        : label(text.target, num(t.requestedLufs, "LUFS")),
      num(t.measuredLufs, "LUFS"),
      judgments[t.targetStatus],
    ],
    [
      labels.truePeakDbtp[0],
      label(text.ceiling, num(t.ceilingDbtp, "dBTP")),
      num(t.measuredTruePeakDbtp, "dBTP"),
      judgments[t.truePeakStatus],
    ],
  ];
}

export const issueLine = (issue) =>
  join(
    judgments[issue.severity],
    issues[issue.code] ?? issue.code,
    issue.message,
  );
export const encodingLine = (e) =>
  text.wav(
    e.bitDepth,
    e.encoding === "pcm" ? "PCM" : e.encoding,
    e.dither === "none" ? text.none : e.dither,
    e.clippedSamples,
  );

// Both renderers consume these structured sections. No parsing of translated text.
export function reportSections(report, view = {}) {
  const {
    assessment,
    before,
    after,
    proposal,
    plan,
    appliedOperations,
    verification,
    encoding,
  } = report;
  const blocks = [
    section(text.version(report.engineVersion, report.algorithmVersion)),
  ];
  if (assessment) {
    const ids = new Set(assessment.findingIds);
    blocks.push(section(text.labeled(text.assessment, judgments[assessment.status]), [
      text.basis(ids.size),
      ...(before?.findings ?? []).filter((f) => ids.has(f.id)).map((f) =>
        findingLine(f, before, true)
      ),
      ...[sunoNoiseAdvice(before, assessment.sourceType, assessment)].filter(Boolean).map(guidance),
      ...assessment.cautions.map((code) => issues[code] ?? code),
    ]));
  }
  if (before) {
    const leveler = proposal?.operations.filter((op) => op.type === "leveler");
    blocks.push(...analysisSections(before, reportLabels.before, leveler, proposal?.policy.sourceType ?? assessment?.sourceType, view));
  }
  if (proposal) {
    const selections = plan?.operations ?? report.masteringSettings?.selections;
    const chosen = new Map(selections?.map((op) => [op.id, op]));
    const shown = [...proposal.operations, ...(proposal.manualOperations ?? []).filter(op => chosen.has(op.id))];
    const policy = proposal.policy;
    const settings = group(
      text.sourceSetting(sources[policy.sourceType] ?? sources.mastered),
      label(
        text.target,
        policy.targetLufs == null ? text.keep : num(policy.targetLufs, "LUFS"),
      ),
      label(text.peakCeiling, num(policy.truePeakCeilingDbtp, "dBTP")),
    );
    blocks.push(
      section(
        text.proposals(shown.length),
        [settings],
        text.proposalHeaders,
        shown.map((op) =>
          proposalRow(op, chosen.get(op.id), !!selections, proposal.source.channels)
        ),
      ),
    );
  }
  if (plan || appliedOperations.length || verification) {
    blocks.push({ ...heading(text.masteringResult), key: "mastering-result" });
  }
  if (appliedOperations.length) {
    blocks.push(
      section(
        text.applied,
        [],
        text.appliedHeaders,
        appliedOperations.map((op) =>
          appliedRow(op, verification?.comparison, before?.info.channels, true)
        ),
      ),
    );
  }
  if (after) {
    const policy = proposal?.policy ?? report.outputPolicy;
    const leveler = policy ? levelerCandidates(after, policy) : undefined;
    blocks.push(...analysisSections(after, reportLabels.after, leveler, undefined, view));
  }
  if (verification) {
    blocks.push(
      heading(
        judgments[verification.status],
        verification.issues.map(issue => group(judgments[issue.severity], issues[issue.code] ?? issue.code, issue.message)),
      ),
    );
    if (verification.target) {
      blocks.push(
        section(
          text.verified,
          [],
          text.verifyHeaders,
          targetRows(verification.target),
        ),
      );
    }
    if (verification.comparison) {
      blocks.push(
        section(
          text.comparison,
          [],
          text.comparisonHeaders,
          comparisonRows(verification.comparison),
        ),
      );
    }
  } else if (!after) blocks.push(section(text.pending));
  if (encoding) blocks.push(section(encodingLine(encoding)));
  return blocks;
}

import { analyzePersistentPeaks } from "./balance.js";
import { audioFingerprint, checkpoint } from "../core/audio.js";
import { loudness, measureStereo, measureWaveform, truePeak } from "../core/meters.js";
import { amplitudeDb } from "../core/math.js";
import { measureSpectrum, spectrumConfig } from "../core/spectrum.js";

export async function analyzeGlobal(audio, options = {}) {
  if (audio.sampleRate < 4000 || audio.sampleRate > 384000) {
    throw new RangeError("Analysis supports 4–384 kHz sample rates");
  }
  checkpoint(options, "analysis", 0);
  const config = spectrumConfig(audio, options);
  const waveform = await measureWaveform(audio, options);
  const level = await loudness(audio, options, waveform.dc);
  const blockSamples = 3 * audio.sampleRate;
  const peaks = new Float64Array(Math.ceil(audio.length / blockSamples));
  const truePeakDbtp = await truePeak(audio, options, { blockSamples, peaks });
  const spatial = await measureStereo(audio, options, waveform.dc);
  const shared = await measureSpectrum(audio, config, options);
  const { spectrum, stereoBands } = shared;
  const { clipEvents, longestClipRun, hardClipEvents, longestHardClipRun, hardClipExamples, leadingSilenceSec, trailingSilenceSec, dc, dcOffsetDbfs,
    rmsTimeline, rmsDbfs, samplePeakDbfs, crestFactorDb, dr } = waveform;
  const integrated = level.integratedLufs;
  return {
    settings: config, shared,
    info: { sampleRate: audio.sampleRate, channels: audio.numChannels, bitDepth: audio.format?.bitDepth ?? null,
      encoding: audio.format?.encoding ?? null, sampleCountPerChannel: audio.length, durationSec: audio.duration,
      audioFingerprint: audioFingerprint(audio) },
    loudness: { ...level, rmsDbfs, samplePeakDbfs, truePeakDbtp,
      integratedStatus: integrated !== null ? "measured" : audio.duration < .4 ? "unavailable" : "belowGate",
      truePeakMethod: "zero-padded Kaiser beta 5 polyphase FIR (4x or 2x from 96 kHz)",
    },
    dynamics: { crestFactorDb, dr, plrDb: truePeakDbtp !== null && integrated !== null ? truePeakDbtp - integrated : null, rmsTimeline,
      timeline: waveform.dynamicsBlocks.map((block, i) => ({
        ...block,
        truePeakDbtp: amplitudeDb(peaks[i]),
        plrDb: peaks[i] > 0 && Number.isFinite(level.shortTerm[i * 3]?.lufs) ?
          amplitudeDb(peaks[i]) - level.shortTerm[i * 3].lufs : null,
      })),
    },
    spectrum: { ...spectrum, eqPeakReviews: analyzePersistentPeaks(shared, spectrum.displayBands) },
    stereo: { ...spatial, bands: stereoBands },
    qc: { dc, dcOffsetDbfs, clipEvents, longestClipRun, hardClipEvents, longestHardClipRun, hardClipExamples,
      leadingSilenceSec, trailingSilenceSec },
    pitch: { status: "unavailable", reason: "notImplemented" },
  };
}

import { tone, near, ok, rejects } from "./fixtures.js";
import { createAudio, withChannels } from "../src/core/audio.js";
import { decodeWav, encodeWav } from "../src/io/wav.js";
import { analyzeGlobal } from "../src/analyzers/global.js";
import { analyzeDiscontinuity } from "../src/analyzers/discontinuity.js";
import { measureStereo, truePeak } from "../src/core/meters.js";

export const coreCases = {
  async wavRoundTrips() {
    for (const rate of [44100, 48000, 96000]) for (const stereo of [false, true]) {
      const src = tone({ rate, stereo, seconds: .011 });
      for (const bitDepth of [16, 24, 32]) {
        for (const encoding of bitDepth === 32 ? ["pcm", "float"] : ["pcm"]) {
          const decoded = await decodeWav(encodeWav(src, { bitDepth, encoding }));
          ok(decoded.sampleRate === rate && decoded.numChannels === src.numChannels && decoded.length === src.length);
          for (const [ch, input] of src.channels.entries()) for (let i = 0; i < src.length; i++) {
            near(decoded.channels[ch][i], input[i], encoding === "float" ? 1e-7 : 2 ** -bitDepth);
          }
        }
      }
    }
    await rejects(() => decodeWav(new Uint8Array(44)), /RIFF/);
    const truncated = new Uint8Array(await encodeWav(tone()).blob.arrayBuffer()).slice(0, 65);
    await rejects(() => decodeWav(truncated), /Truncated/);
    const overload = createAudio(48000, [Float64Array.of(1.01)]);
    await rejects(() => encodeWav(overload), /clip/);
    ok(encodeWav(overload, { clipping: "clamp" }).clippedSamples === 1);
  },
  async levelAndSpectrum() {
    const src = tone({ stereo: true, seconds: 3.1 });
    const result = await analyzeGlobal(src);
    near(result.loudness.integratedLufs, -20, .1, "dual-mono BS.1770 at 1 kHz");
    near(result.loudness.samplePeakDbfs, -20, .001, "sample peak");
    near(result.loudness.rmsDbfs, -23.01, .01, "RMS");
    near(result.stereo.correlation, 1, .00001);
    near(result.spectrum.displayBands[1].ratio, 1, .002);
    const inverted = withChannels(src, [src.channels[0], src.channels[1].map(x => -x)]);
    const anti = await analyzeGlobal(inverted);
    near(anti.stereo.correlation, -1, .00001);
    near(anti.spectrum.displayBands[1].power, result.spectrum.displayBands[1].power, 1e-9);
    ok(anti.stereo.monoLossDb < -100);
  },
  async silenceDcAndInterSamplePeak() {
    const silent = createAudio(44100, [new Float64Array(44100)]);
    const result = await analyzeGlobal(silent);
    ok(result.loudness.integratedLufs === null && result.loudness.truePeakDbtp === null);
    ok(result.dynamics.dr === null && result.stereo.status === "unavailable");
    const dc = withChannels(silent, [silent.channels[0].map(() => .01)]);
    const d = await analyzeGlobal(dc);
    near(d.qc.dcOffsetDbfs, -40, .001);
    const high = tone({ frequency: 12000, amplitude: .98, phase: Math.PI / 4 });
    const peak = await truePeak(high);
    ok(peak > -1, "inter-sample peak must exceed sample peak by more than 2 dB");
    const short = tone({ seconds: .02, rate: 8000 });
    const s = await analyzeGlobal(short);
    ok(s.spectrum.displayBands.at(-1).status === "unavailable" && s.loudness.integratedStatus === "unavailable");
  },
  async cancellation() {
    const controller = new AbortController();
    await rejects(() => analyzeGlobal(tone({ seconds: 2 }), { signal: controller.signal,
      onProgress: data => { if (data.stage === "spectrum") controller.abort(); },
    }), /AbortError/);
  },
  async localSpectralStep() {
    const n = 8 * 48000, samples = new Float64Array(n);
    for (let k = 0; k < 29; k++) {
      const f = 20 * 2 ** ((k + .5) / 3);
      for (let i = 0; i < n; i++) samples[i] += .01 * Math.sin(2 * Math.PI * f * i / 48000) *
        (i >= n / 2 && k >= 11 ? .15 : 1);
    }
    const src = createAudio(48000, [samples]);
    const global = await analyzeGlobal(src);
    const events = await analyzeDiscontinuity(global.shared, src, global.settings);
    ok(events.some(event => Math.abs(event.timeSec - 4) < .3 && event.rawScore >= 5), JSON.stringify(events));
    const short = tone({ stereo: true });
    ok((await measureStereo(short)).width < 1e-6);
  },
};

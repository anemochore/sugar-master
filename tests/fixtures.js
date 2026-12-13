import { createAudio } from "../src/core/audio.js";

export function tone({ rate = 48000, seconds = 1, frequency = 1000, amplitude = .1, stereo = false, phase = 0 } = {}) {
  const left = Float64Array.from({ length: Math.round(rate * seconds) },
    (_, i) => amplitude * Math.sin(2 * Math.PI * frequency * i / rate + phase));
  return createAudio(rate, stereo ? [left, left.slice()] : [left]);
}

export function ok(value, message = "Assertion failed") { if (!value) throw new Error(message); }
export function near(value, expected, tolerance, name = "value") {
  if (value === null || Math.abs(value - expected) > tolerance) {
    throw new Error(name + ": expected " + expected + " ± " + tolerance + ", received " + value);
  }
}
export async function rejects(operation, pattern) {
  try { await operation(); } catch (error) {
    ok(pattern.test(String(error)), "Unexpected error: " + error);
    return;
  }
  throw new Error("Expected an error");
}

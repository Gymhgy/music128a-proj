export const START = 0.55;
export const END = 3.52;
export const SPAN = END - START;
export const GRID_SIZE = 16385;
export const STEP = SPAN / (GRID_SIZE - 1);
export const BASE_RATE = 1.25;
export const AUDIO_RATE = 48000;
const AUDIO_PEAK_CEILING = 0.95;
const AUDIO_RMS_TARGET = 0.122;
const BELL_PEAK_CEILING = 0.045;
const BELL_NOTES = [74, 81, 77, 84, 79]; // D5, A5, F5, C6, G5
const FADE_SAMPLES = Math.round(0.018 * AUDIO_RATE);

export function primePowers(limit) {
  const composite = new Uint8Array(limit + 1);
  const powers = [];
  for (let p = 2; p <= limit; p++) {
    if (composite[p]) continue;
    for (let n = p * p; n <= limit; n += p) composite[n] = 1;
    for (let n = p, exponent = 1; n <= limit; n *= p, exponent++) {
      powers.push({ n, p, exponent, t: Math.log(n), weight: Math.log(p) / Math.sqrt(n) });
    }
  }
  return powers.sort((a, b) => a.n - b.n);
}

export const MARKERS = primePowers(Math.floor(Math.exp(END))).filter(power => power.t >= START);

export function seededPhases(count, seed, amount = 1) {
  let state = seed >>> 0;
  return Float64Array.from({ length: count }, () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    const angle = (state / 4294967296) * 2 * Math.PI;
    return amount * (angle > Math.PI ? angle - 2 * Math.PI : angle);
  });
}

export function zeroAmplitude(gamma, sigma) {
  return -2 * Math.exp(-0.5 * (gamma * sigma) ** 2);
}

export function groundTruth(sigma) {
  const signal = new Float64Array(GRID_SIZE);
  const powers = primePowers(Math.floor(Math.exp(END + 8 * sigma)));
  const massScale = 1 / (Math.sqrt(2 * Math.PI) * sigma);
  for (const { t, weight } of powers) {
    const first = Math.max(0, Math.ceil((t - 8 * sigma - START) / STEP));
    const last = Math.min(GRID_SIZE - 1, Math.floor((t + 8 * sigma - START) / STEP));
    for (let i = first; i <= last; i++) {
      signal[i] += weight * massScale * Math.exp(-0.5 * ((START + STEP * i - t) / sigma) ** 2);
    }
  }

  const offsets = Array.from({ length: 33 }, (_, i) => (i - 16) * 0.5);
  const weights = offsets.map(offset => Math.exp(-0.5 * offset ** 2));
  const mass = weights.reduce((a, b) => a + b);
  for (let i = 0; i < GRID_SIZE; i++) {
    const t = START + i * STEP;
    // Gaussian smoothing of e^(t/2) is analytic. Integrate the trivial-zero
    // correction locally, far from its singularity at t = 0.
    let correction = 0;
    for (let j = 0; j < offsets.length; j++) {
      const u = t + sigma * offsets[j];
      correction += weights[j] * Math.exp(-u / 2) / Math.expm1(2 * u);
    }
    signal[i] += correction / mass - Math.exp(t / 2 + sigma ** 2 / 8);
  }
  return signal;
}

export function quality(reference, signal) {
  let sumX = 0;
  let sumY = 0;
  let sumXX = 0;
  let sumYY = 0;
  let sumXY = 0;
  let error = 0;
  for (let i = 0; i < reference.length; i++) {
    const x = reference[i];
    const y = signal[i];
    sumX += x;
    sumY += y;
    sumXX += x * x;
    sumYY += y * y;
    sumXY += x * y;
    error += (x - y) ** 2;
  }
  const n = reference.length;
  return {
    correlation: (sumXY - sumX * sumY / n) / Math.sqrt((sumXX - sumX ** 2 / n) * (sumYY - sumY ** 2 / n)),
    error: Math.sqrt(error / sumXX),
  };
}

export function reconstruct(zeros, { count, sigma, seed, phase = 0 }) {
  const phases = seededPhases(count, seed, phase);
  const waves = new Float64Array(GRID_SIZE);
  for (let k = 0; k < count; k++) {
    const gamma = zeros[k];
    const amplitude = zeroAmplitude(gamma, sigma);
    const rotation = gamma * STEP;
    const stepCos = Math.cos(rotation);
    const stepSin = Math.sin(rotation);
    const startAngle = gamma * START + phases[k];
    let cosine = Math.cos(startAngle);
    let sine = Math.sin(startAngle);
    for (let i = 0; i < GRID_SIZE; i++) {
      waves[i] += amplitude * cosine;
      const nextCos = cosine * stepCos - sine * stepSin;
      sine = sine * stepCos + cosine * stepSin;
      cosine = nextCos;
    }
  }
  const truth = groundTruth(sigma);
  return {
    signals: { truth, waves },
    metrics: quality(truth, waves),
  };
}

function interpolate(signal, x) {
  const i = Math.min(signal.length - 1, Math.floor(x));
  const a = signal[Math.max(0, i - 1)];
  const b = signal[i];
  const c = signal[Math.min(signal.length - 1, i + 1)];
  const d = signal[Math.min(signal.length - 1, i + 2)];
  const f = x - i;
  return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
}

function biquad(input, b, a) {
  const output = new Float64Array(input.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x = input[i];
    const y = b[0] * x + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2;
    output[i] = y;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
  }
  return output;
}

function highpass(input) {
  const omega = 2 * Math.PI * 36 / AUDIO_RATE;
  const cosine = Math.cos(omega);
  const alpha = Math.sin(omega) / Math.sqrt(2);
  const norm = 1 + alpha;
  const b = (1 + cosine) / (2 * norm);
  return biquad(input, [b, -2 * b, b], [-2 * cosine / norm, (1 - alpha) / norm]);
}

function kWeightedRms(samples) {
  // ITU-R BS.1770 K-weighting coefficients at 48 kHz.
  const shelf = biquad(samples, [1.53512485958697, -2.69169618940638, 1.19839281085285],
    [-1.69065929318241, 0.73248077421585]);
  const weighted = biquad(shelf, [1, -2, 1], [-1.99004745483398, 0.99007225036621]);
  return Math.sqrt(weighted.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
}

function stretchTogether(tracks, speed) {
  if (speed === 1) return tracks;
  // Waveform-similarity overlap-add. Use one map for all tracks so switching
  // between them never introduces a separate timing adjustment.
  const keys = Object.keys(tracks);
  const inputs = Object.values(tracks);
  const inputLength = inputs[0].length;
  const length = Math.ceil(inputLength / speed);
  const hop = Math.round(0.020 * AUDIO_RATE);
  const search = Math.round(0.009 * AUDIO_RATE);
  const outputs = inputs.map(() => new Float64Array(length));
  for (let k = 0; k < inputs.length; k++) outputs[k].set(inputs[k].subarray(0, hop));
  const blend = Float64Array.from({ length: hop }, (_, i) => 0.5 - 0.5 * Math.cos(Math.PI * i / hop));
  let previous = 0;

  for (let out = hop; out < length; out += hop) {
    const ideal = Math.round(out * speed);
    const first = Math.max(0, ideal - search);
    const last = Math.min(inputLength - 1, ideal + search);
    let best = Math.min(ideal, inputLength - 1);
    let bestScore = -Infinity;
    for (let start = first; start <= last; start += 8) {
      let score = 0;
      for (const input of inputs) {
        let dot = 0;
        let energy = 0;
        let reference = 0;
        for (let i = 0; i < hop; i += 12) {
          const x = input[previous + hop + i] ?? 0;
          const y = input[start + i] ?? 0;
          dot += x * y;
          energy += y * y;
          reference += x * x;
        }
        score += dot / Math.sqrt(energy * reference + 1e-9);
      }
      score -= 0.24 * ((start - ideal) / search) ** 2;
      if (score > bestScore) {
        bestScore = score;
        best = start;
      }
    }
    const size = Math.min(hop, length - out);
    for (let k = 0; k < inputs.length; k++) {
      const input = inputs[k];
      for (let i = 0; i < size; i++) {
        const oldSample = input[previous + hop + i] ?? 0;
        const newSample = input[best + i] ?? 0;
        outputs[k][out + i] = oldSample * (1 - blend[i]) + newSample * blend[i];
      }
    }
    previous = best;
  }
  return Object.fromEntries(keys.map((key, i) => [key, outputs[i]]));
}

function endFade(i, length) {
  const ramp = Math.min(1, i / FADE_SAMPLES, (length - 1 - i) / FADE_SAMPLES);
  return ramp === 1 ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * ramp);
}

export function renderAudio(signals, frequency, speed) {
  const rate = BASE_RATE * frequency;
  const length = Math.ceil((SPAN / rate) * AUDIO_RATE);
  const sampled = Object.fromEntries(Object.entries(signals).map(([key, signal]) =>
    [key, Float64Array.from({ length }, (_, i) => interpolate(signal, i * rate / (AUDIO_RATE * STEP)))]));
  const stretched = stretchTogether(sampled, speed);
  const tracks = {};
  let target = AUDIO_RMS_TARGET;
  for (const [key, raw] of Object.entries(stretched)) {
    const length = raw.length;
    const filtered = highpass(raw);
    let peak = 0;
    for (let i = 0; i < length; i++) {
      filtered[i] *= endFade(i, length);
      peak = Math.max(peak, Math.abs(filtered[i]));
    }
    const rms = kWeightedRms(filtered);
    if (peak) target = Math.min(target, AUDIO_PEAK_CEILING * rms / peak);
    tracks[key] = { filtered, rms };
  }

  return Object.fromEntries(Object.entries(tracks).map(([key, { filtered, rms }]) =>
    [key, Float32Array.from(filtered, sample => sample * (rms ? target / rms : 0))]));
}

function bellRing(note) {
  const ringLength = Math.round(0.24 * AUDIO_RATE);
  const fundamental = 440 * 2 ** ((note - 69) / 12);
  const ring = Float64Array.from({ length: ringLength }, (_, i) => {
    const seconds = i / AUDIO_RATE;
    const angle = 2 * Math.PI * fundamental * seconds;
    const envelope = Math.min(1, seconds / 0.003, (ringLength - 1 - i) / FADE_SAMPLES);
    return envelope * (
      0.65 * Math.exp(-seconds / 0.058) * Math.sin(angle) +
      0.25 * Math.exp(-seconds / 0.027) * Math.sin(2.38 * angle) +
      0.10 * Math.exp(-seconds / 0.013) * Math.sin(3.76 * angle)
    );
  });
  const peak = ring.reduce((max, sample) => Math.max(max, Math.abs(sample)), 0);
  return ring.map(sample => sample / peak);
}

export function renderBells(length) {
  const samples = new Float32Array(length);
  const rings = BELL_NOTES.map(bellRing);
  const primes = [...new Set(MARKERS.map(({ p }) => p))];
  const ringsByPrime = new Map(primes.map((p, index) => [p, rings[index % rings.length]]));
  for (const { p, t, weight } of MARKERS) {
    const ring = ringsByPrime.get(p);
    const start = Math.round((t - START) / SPAN * length);
    const size = Math.min(ring.length, length - start);
    for (let i = 0; i < size; i++) samples[start + i] += weight * ring[i];
  }
  let peak = 0;
  for (let i = 0; i < length; i++) {
    samples[i] *= endFade(i, length);
    peak = Math.max(peak, Math.abs(samples[i]));
  }
  if (peak) {
    const gain = BELL_PEAK_CEILING / peak;
    for (let i = 0; i < length; i++) samples[i] *= gain;
  }
  return samples;
}

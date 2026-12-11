import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  AUDIO_RATE, BASE_RATE, START, END, SPAN, STEP, GRID_SIZE, MARKERS, primePowers,
  groundTruth, reconstruct, renderAudio, renderBells, seededPhases, zeroAmplitude,
} from '../signal.mjs';

const source = readFileSync(new URL('../data/odlyzko-zeros.json', import.meta.url));
const zeros = JSON.parse(source);
const seed = 1729;
const sigma = 0.0016;
assert.equal(createHash('sha256').update(source).digest('hex'), '48d140cee616c88a9d782a35283859889788c6c8d7d17d3fa72388d291ca371a');
assert.equal(zeros.length, 1000);
assert.ok(zeros.every((gamma, i) => gamma > (zeros[i - 1] ?? 0)));
assert.deepEqual(MARKERS.map(power => power.n), [2, 3, 4, 5, 7, 8, 9, 11, 13, 16, 17, 19, 23, 25, 27, 29, 31, 32]);
assert.equal(primePowers(32).find(power => power.n === 27).weight, Math.log(3) / Math.sqrt(27));

function close(actual, expected, tolerance) {
  assert.ok(Math.abs(actual - expected) <= tolerance, actual + ' differs from ' + expected);
}

const initial = reconstruct(zeros, { count: 600, sigma, seed });
const halfPhase = reconstruct(zeros, { count: 600, sigma, seed, phase: 0.5 });
const random = reconstruct(zeros, { count: 600, sigma, seed, phase: 1 });
const maximum = reconstruct(zeros, { count: 1000, sigma, seed });
const maximumRandom = reconstruct(zeros, { count: 1000, sigma, seed, phase: 1 });
const sharp = reconstruct(zeros, { count: 1000, sigma: 0.0009, seed });
const smooth = reconstruct(zeros, { count: 1000, sigma: 0.0065, seed });
const phases = seededPhases(1000, seed);
const reference = groundTruth(sigma);

for (const i of [0, 790, 3821, 8944, 12225, GRID_SIZE - 1]) {
  const t = START + STEP * i;
  let aligned = 0;
  let randomized = 0;
  let halfway = 0;
  for (let k = 0; k < zeros.length; k++) {
    const gamma = zeros[k];
    const amplitude = -2 * Math.exp(-((gamma * sigma) ** 2) / 2);
    close(zeroAmplitude(gamma, sigma), amplitude, 1e-14);
    aligned += amplitude * Math.cos(gamma * t);
    randomized += amplitude * Math.cos(gamma * t + phases[k]);
    if (k < 600) halfway += amplitude * Math.cos(gamma * t + phases[k] / 2);
  }
  close(maximum.signals.waves[i], aligned, 1e-8);
  close(maximumRandom.signals.waves[i], randomized, 1e-8);
  close(halfPhase.signals.waves[i], halfway, 1e-8);

  // Check the smoothed baseline by differencing the undifferentiated smooth
  // explicit-formula term, including the trivial zeros, then integrating it.
  const antiderivative = x => Math.exp(x) - 0.5 * Math.log1p(-Math.exp(-2 * x));
  let baseline = 0;
  const h = 1e-5;
  const dz = 0.0125;
  for (let j = -640; j <= 640; j++) {
    const z = j * dz;
    const u = t + z * sigma;
    const derivative = (antiderivative(u + h) - antiderivative(u - h)) / (2 * h);
    baseline += Math.exp(-u / 2) * derivative * Math.exp(-z * z / 2) * dz / Math.sqrt(2 * Math.PI);
  }
  const impulses = MARKERS.reduce((sum, { t: center, weight }) =>
    sum + weight * Math.exp(-0.5 * ((t - center) / sigma) ** 2) / (Math.sqrt(2 * Math.PI) * sigma), 0);
  close(reference[i], impulses - baseline, 1e-7);
}

// Verify the mass of the smoothed 8 = 2^3 impulse after recovering the baseline
// locally. The cutoff is 8 sigma and is far from the nearest other impulse.
let mass = 0;
for (let i = 0; i < GRID_SIZE; i++) {
  const t = START + i * STEP;
  if (Math.abs(t - Math.log(8)) > 8 * sigma) continue;
  const localBaseline = Math.exp(t / 2) - Math.exp(-t / 2) / Math.expm1(2 * t);
  mass += (reference[i] + localBaseline) * STEP;
}
close(mass, Math.log(2) / Math.sqrt(8), 1e-7);

assert.ok(initial.metrics.correlation > 0.98);
assert.ok(initial.metrics.error < 0.19);
assert.ok(Math.abs(random.metrics.correlation) < 0.02);
assert.ok(maximum.metrics.correlation > 0.999);
assert.ok(maximum.metrics.error < 0.04);
assert.ok(sharp.metrics.correlation > 0.95);
assert.ok(smooth.metrics.error < 0.000001);

const logNyquist = Math.PI / STEP;
const highestHz = zeros.at(-1) * BASE_RATE * 2.6 / (2 * Math.PI);
assert.ok(logNyquist > 12 * zeros.at(-1));
assert.ok(AUDIO_RATE / 2 > 30 * highestHz);

function weightedRms(samples) {
  // Direct-form II implementation independent of the production filter.
  const filters = [
    { b: [1.53512485958697, -2.69169618940638, 1.19839281085285], a: [-1.69065929318241, 0.73248077421585], z: [0, 0] },
    { b: [1, -2, 1], a: [-1.99004745483398, 0.99007225036621], z: [0, 0] },
  ];
  let energy = 0;
  for (let sample of samples) {
    for (const { a, b, z } of filters) {
      const output = sample * b[0] + z[0];
      z[0] = sample * b[1] + z[1] - output * a[0];
      z[1] = sample * b[2] - output * a[1];
      sample = output;
    }
    energy += sample * sample;
  }
  return Math.sqrt(energy / samples.length);
}

function concentration(samples) {
  let eventEnergy = 0;
  const total = samples.reduce((energy, value) => energy + value ** 2, 0);
  for (const { t } of MARKERS) {
    const center = (t - START) * AUDIO_RATE / BASE_RATE;
    for (let i = Math.ceil(center - 0.005 * AUDIO_RATE); i < center + 0.005 * AUDIO_RATE; i++) {
      eventEnergy += samples[i] ** 2;
    }
  }
  return eventEnergy / total;
}

const audio = renderAudio(initial.signals, 1, 1);
for (const [frequency, speed] of [[1, 1], [0.65, 0.5], [2.6, 2], [1.5, 0.8]]) {
  const tracks = frequency === 1 && speed === 1 ? audio : renderAudio(initial.signals, frequency, speed);
  const bells = renderBells(tracks.truth.length);
  assert.ok(bells.every(sample => Number.isFinite(sample) && Math.abs(sample) <= 0.045001));
  close(bells[0], 0, 0);
  close(bells.at(-1), 0, 0);
  for (const track of Object.values(tracks)) {
    close(track.length / AUDIO_RATE, SPAN / (BASE_RATE * frequency * speed), 3 / AUDIO_RATE);
    assert.ok(track.every(sample => Number.isFinite(sample) && Math.abs(sample) <= 0.950001));
    assert.ok(track.every((sample, i) => Math.abs(sample + bells[i]) < 1));
    close(weightedRms(track), weightedRms(tracks.truth), 1e-7);
    close(track[0], 0, 0);
    close(track.at(-1), 0, 0);
  }
}
assert.ok(weightedRms(audio.waves) > 0.097);
const transientEnergy = {
  truth: concentration(audio.truth),
  aligned: concentration(audio.waves),
  halfPhase: concentration(renderAudio(halfPhase.signals, 1, 1).waves),
  random: concentration(renderAudio(random.signals, 1, 1).waves),
};
assert.ok(transientEnergy.truth > 0.85 && transientEnergy.aligned > 0.85);
assert.ok(transientEnergy.halfPhase > 0.2 && transientEnergy.halfPhase < 0.4 && transientEnergy.random < 0.12);
const bells = renderBells(audio.truth.length);
const bellStarts = MARKERS.slice(0, 2).map(({ t }) => Math.round((t - START) / SPAN * bells.length));
const strikePeak = start => bells.subarray(start, start + AUDIO_RATE / 50)
  .reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0);
assert.ok(bells.subarray(0, bellStarts[0]).every(sample => sample === 0));
close(strikePeak(bellStarts[0]) / strikePeak(bellStarts[1]), MARKERS[0].weight / MARKERS[1].weight, 1e-6);
assert.ok(weightedRms(bells) < weightedRms(audio.waves) / 6);

// A single test tone should change pitch with frequency scale and retain its
// dominant frequency with speed changes. Use a DFT around the expected peak.
const tone = Float64Array.from({ length: GRID_SIZE }, (_, i) => Math.cos(900 * (START + i * STEP)));
function dominantFrequency(samples, expected) {
  const start = Math.floor(samples.length * 0.2);
  const length = Math.floor(samples.length * 0.6);
  let best = { magnitude: -1 };
  for (let hz = Math.round(expected) - 45; hz <= Math.round(expected) + 45; hz++) {
    let sine = 0;
    let cosine = 0;
    for (let i = 0; i < length; i += 4) {
      const phase = i * 2 * Math.PI * hz / AUDIO_RATE;
      sine += samples[start + i] * Math.sin(phase);
      cosine += samples[start + i] * Math.cos(phase);
    }
    const magnitude = sine ** 2 + cosine ** 2;
    if (magnitude > best.magnitude) best = { hz, magnitude };
  }
  return best.hz;
}

const slowBells = renderBells(audio.truth.length * 2);
const bellPitches = [2, 3, 4, 9].map(n => {
  const { t, p } = MARKERS.find(marker => marker.n === n);
  const start = Math.round((t - START) / SPAN * slowBells.length);
  const expected = p === 2 ? 587.33 : 880;
  const measured = dominantFrequency(slowBells.subarray(start, start + 0.075 * AUDIO_RATE), expected);
  close(measured, expected, 3);
  return { n, measured };
});

const pitchChecks = [];
for (const [frequency, speed] of [[1, 0.5], [1, 1], [1, 2], [2.6, 1]]) {
  const { tone: rendered } = renderAudio({ tone }, frequency, speed);
  const expected = 900 * BASE_RATE * frequency / (2 * Math.PI);
  const measured = dominantFrequency(rendered, expected);
  close(measured, expected, 4);
  pitchChecks.push({ frequency, speed, measured });
}

console.log(JSON.stringify({
  metrics: { initial: initial.metrics, halfPhase: halfPhase.metrics, random: random.metrics, maximum: maximum.metrics },
  transientEnergy, highestHz, logNyquist, pitchChecks, bellPitches,
}, null, 2));

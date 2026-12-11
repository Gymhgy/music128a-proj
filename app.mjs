import { START, SPAN, MARKERS, BASE_RATE, AUDIO_RATE, renderBells } from './signal.mjs?v=3';
import { drawPlot, plotBounds } from './plot.mjs?v=3';

const $ = id => document.getElementById(id);
const INITIAL = { phase: 0, count: 600, smoothing: 16, frequency: 1, speed: 1 };
const BASE_SEED = 1729;
const controls = Object.keys(INITIAL).map($);
const visible = new Set(['truth', 'waves']);
const plot = $('plot');
const worker = new Worker(new URL('./signal-worker.mjs?v=3', import.meta.url), { type: 'module' });

let zeros;
let model;
let rendering = false;
let nextParameters;
let track = 'waves';
let view = 'waveform';
let seed = BASE_SEED;
let hover = null;
let position = 0;
let audioContext;
let voice;
let buffers;
let bellBuffer;
let frame;
let activeSince = 0;
let pendingPlay = false;

const read = () => ({
  phase: Number($('phase').value) / 100,
  count: Number($('count').value),
  sigma: Number($('smoothing').value) / 10000,
  frequency: Number($('frequency').value),
  speed: Number($('speed').value),
  seed,
});

function fill(input) {
  const level = (Number(input.value) - Number(input.min)) / (Number(input.max) - Number(input.min));
  input.style.setProperty('--fill', Math.round((level || 0) * 1000) / 10 + '%');
}

function status(message) {
  $('status').textContent = message;
}

function updateControls() {
  const { phase, count, sigma, frequency, speed } = read();
  const phaseLabel = Math.round(phase * 100) + '%';
  $('phase-value').textContent = phaseLabel;
  $('phase').setAttribute('aria-valuetext', phaseLabel + (phase === 0 ? ', aligned' : phase === 1 ? ', randomized' : ''));
  $('count-value').textContent = count.toLocaleString('en-US');
  $('smoothing-value').textContent = sigma.toFixed(4);
  $('frequency-value').textContent = frequency.toFixed(2) + '×';
  $('speed-value').textContent = speed.toFixed(2) + '×';
  for (const input of controls) fill(input);
  const componentStart = $('component-start');
  componentStart.max = Math.max(1, count - 4);
  componentStart.disabled = count <= 5;
  componentStart.value = Math.min(Number(componentStart.value), Number(componentStart.max));
  const first = Number(componentStart.value);
  $('component-count').textContent = count === 1 ? '1' : first + '–' + Math.min(count, first + 4);
  fill(componentStart);
}

function requestModel() {
  if (!zeros) return;
  nextParameters = read();
  renderPending();
}

function renderPending() {
  // Keep the audio updating during a drag, and skip inputs that have already been superseded.
  if (rendering || !nextParameters) return;
  rendering = true;
  worker.postMessage({ zeros, ...nextParameters });
  nextParameters = null;
}

worker.onmessage = ({ data }) => {
  rendering = false;
  renderPending();
  if (data.error) {
    status('The signals could not be calculated. Try resetting the controls.');
    return;
  }
  model = data;
  buffers = null;
  if (voice) replaceVoice(currentPosition(), true);
  $('play').disabled = false;
  $('seek').disabled = false;
  $('corr').textContent = data.metrics.correlation.toFixed(3);
  $('error').textContent = (data.metrics.error * 100).toFixed(1) + '%';
  status('');
  refreshTransport();
};

worker.onerror = () => status('The synthesis worker could not start. Reload the page to try again.');

function render() {
  const { phase, count, sigma } = read();
  drawPlot(plot, {
    signals: model?.signals, zeros, count, sigma, phase, seed, view, visible, position, hover,
    first: Number($('component-start').value) - 1,
  });
}

function duration() {
  if (voice) return voice.node.buffer.duration;
  if (model) return model.audio[track].length / AUDIO_RATE;
  const { speed, frequency } = read();
  return SPAN / (BASE_RATE * frequency * speed);
}

function currentPosition() {
  if (!voice) return position;
  const fraction = voice.offset + (audioContext.currentTime - activeSince) / voice.node.buffer.duration;
  return voice.node.loop ? fraction % 1 : Math.min(1, fraction);
}

function timeString(seconds) {
  const tenths = Math.round(seconds * 10);
  const minutes = Math.floor(tenths / 600);
  const shortSeconds = String(Math.floor(tenths / 10) % 60).padStart(2, '0');
  return minutes + ':' + shortSeconds + '.' + (tenths % 10);
}

function refreshTransport() {
  position = currentPosition();
  const seek = $('seek');
  seek.value = Math.round(position * 1000);
  seek.setAttribute('aria-valuetext', timeString(position * duration()));
  fill(seek);
  $('time').textContent = timeString(position * duration()) + ' / ' + timeString(duration());
  $('play-text').textContent = voice ? 'Pause' : 'Play';
  $('play-icon').classList.toggle('pause', Boolean(voice));
  render();
}

function tick() {
  refreshTransport();
  if (voice) frame = requestAnimationFrame(tick);
}

function stopVoice() {
  if (!voice) return;
  const { node, bells, gain } = voice;
  const now = audioContext.currentTime;
  node.onended = null;
  gain.gain.cancelScheduledValues(now);
  gain.gain.setValueAtTime(gain.gain.value, now);
  gain.gain.linearRampToValueAtTime(0, now + 0.012);
  node.stop(now + 0.013);
  bells.stop(now + 0.013);
  voice = null;
  cancelAnimationFrame(frame);
}

function replaceVoice(offset, playing) {
  stopVoice();
  position = Math.max(0, Math.min(1, offset));
  if (playing && position < 1) {
    buffers ??= {};
    if (!buffers[track]) {
      const samples = model.audio[track];
      const buffer = audioContext.createBuffer(1, samples.length, AUDIO_RATE);
      buffer.copyToChannel(samples, 0);
      buffers[track] = buffer;
    }
    const buffer = buffers[track];
    if (bellBuffer?.length !== buffer.length) {
      bellBuffer = audioContext.createBuffer(1, buffer.length, AUDIO_RATE);
      bellBuffer.copyToChannel(renderBells(buffer.length), 0);
    }
    const node = audioContext.createBufferSource();
    const bells = audioContext.createBufferSource();
    const bellGain = audioContext.createGain();
    const gain = audioContext.createGain();
    node.buffer = buffer;
    bells.buffer = bellBuffer;
    node.loop = bells.loop = $('loop').checked;
    bellGain.gain.value = Number($('bells').checked);
    node.connect(gain);
    bells.connect(bellGain).connect(gain);
    gain.connect(audioContext.destination);
    const now = audioContext.currentTime;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(1, now + 0.012);
    voice = { node, bells, bellGain, gain, offset: position };
    activeSince = now;
    node.onended = () => {
      if (voice?.node !== node) return;
      voice = null;
      position = 1;
      cancelAnimationFrame(frame);
      refreshTransport();
    };
    node.start(now, position * node.buffer.duration);
    bells.start(now, position * node.buffer.duration);
    frame = requestAnimationFrame(tick);
  }
  refreshTransport();
}

$('play').addEventListener('click', async () => {
  if (pendingPlay || !model) return;
  if (voice) {
    replaceVoice(currentPosition(), false);
    return;
  }
  try {
    pendingPlay = true;
    audioContext ??= new AudioContext();
    if (audioContext.state !== 'running') await audioContext.resume();
    replaceVoice(position >= 1 ? 0 : position, true);
  } catch {
    status('Audio playback could not start in this browser.');
  } finally {
    pendingPlay = false;
  }
});

$('seek').addEventListener('input', event => {
  const next = Number(event.target.value) / 1000;
  replaceVoice(next, Boolean(voice));
});
$('loop').addEventListener('change', event => {
  if (voice && voice.node.loop !== event.target.checked) replaceVoice(currentPosition(), true);
});
$('bells').addEventListener('change', event => {
  if (voice) voice.bellGain.gain.setTargetAtTime(Number(event.target.checked), audioContext.currentTime, 0.008);
});

for (const button of document.querySelectorAll('[data-view]')) {
  button.addEventListener('click', () => {
    view = button.dataset.view;
    for (const option of document.querySelectorAll('[data-view]')) option.setAttribute('aria-pressed', String(option === button));
    $('legend').hidden = view === 'components';
    $('component-controls').hidden = view !== 'components';
    plot.setAttribute('aria-label', view === 'components'
      ? 'Individual smoothed cosine components in logarithmic coordinates'
      : 'Centered, smoothed signals plotted against log x. Amber marks indicate prime powers.');
    render();
  });
}

function setVisible(key, show) {
  if (show) visible.add(key);
  else visible.delete(key);
  document.querySelector('[data-trace=' + key + ']').setAttribute('aria-pressed', String(show));
}

for (const button of document.querySelectorAll('[data-trace]')) {
  button.addEventListener('click', () => {
    setVisible(button.dataset.trace, !visible.has(button.dataset.trace));
    render();
  });
}

function selectTrack(next) {
  const offset = currentPosition();
  track = next;
  for (const button of document.querySelectorAll('[data-track]')) {
    button.setAttribute('aria-pressed', String(button.dataset.track === track));
  }
  setVisible(track, true);
  replaceVoice(offset, Boolean(voice));
}

for (const button of document.querySelectorAll('[data-track]')) {
  button.addEventListener('click', () => selectTrack(button.dataset.track));
}

$('shuffle').addEventListener('click', () => {
  seed = crypto.getRandomValues(new Uint32Array(1))[0];
  if (read().phase > 0) requestModel();
  render();
});

$('reset').addEventListener('click', () => {
  replaceVoice(0, false);
  for (const input of controls) input.value = INITIAL[input.id];
  seed = BASE_SEED;
  $('component-start').value = 1;
  $('loop').checked = true;
  $('bells').checked = false;
  document.querySelector('[data-view=waveform]').click();
  setVisible('truth', true);
  selectTrack('waves');
  updateControls();
  requestModel();
});

for (const input of controls) input.addEventListener('input', () => {
  updateControls();
  if (input.id === 'phase' && track !== 'waves') selectTrack('waves');
  requestModel();
  if (view === 'components') render();
});
$('component-start').addEventListener('input', () => {
  updateControls();
  render();
});

plot.addEventListener('pointermove', event => {
  const rect = plot.getBoundingClientRect();
  const { left, right } = plotBounds(rect.width, rect.height);
  const fraction = (event.clientX - rect.left - left) / (right - left);
  const target = START + fraction * SPAN;
  const closest = MARKERS.reduce((best, marker) => Math.abs(marker.t - target) < Math.abs(best.t - target) ? marker : best);
  const nearest = Math.abs(closest.t - target) * (right - left) / SPAN <= 6 ? closest : null;
  const number = nearest?.n ?? null;
  if (number === hover) return;
  hover = number;
  $('hover').textContent = nearest
    ? (nearest.exponent === 1 ? nearest.n + ' is prime' : nearest.n + ' = ' + nearest.p + '^' + nearest.exponent)
    : '';
  render();
});
plot.addEventListener('pointerleave', () => {
  hover = null;
  $('hover').textContent = '';
  render();
});
plot.addEventListener('click', event => {
  if (!model) return;
  const rect = plot.getBoundingClientRect();
  const { left, right } = plotBounds(rect.width, rect.height);
  replaceVoice((event.clientX - rect.left - left) / (right - left), Boolean(voice));
});

new ResizeObserver(render).observe(plot);
$('powers').textContent = MARKERS.length;
updateControls();
refreshTransport();

try {
  const response = await fetch(new URL('./data/odlyzko-zeros.json', import.meta.url));
  if (!response.ok) throw new Error('Missing zeta zero data');
  zeros = await response.json();
  if (zeros.length !== 1000 || zeros.some((value, i) => !Number.isFinite(value) || value <= (zeros[i - 1] ?? 0))) {
    throw new Error('Invalid zeta zero data');
  }
  requestModel();
} catch {
  status('The zeta zero data could not load. Serve the files from a static web host and reload.');
}

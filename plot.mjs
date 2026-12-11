import { START, END, SPAN, MARKERS, seededPhases, zeroAmplitude } from './signal.mjs';

const COLORS = { truth: '#f5bd71', aligned: '#62e4cf', random: '#b8a7fa' };
const WAVE_ORDER = ['truth', 'random', 'aligned'];
const TICKS = [2, 3, 5, 8, 13, 21, 32];
const MONO = '11px ui-monospace, monospace';

export function plotBounds(width, height) {
  return { left: width < 440 ? 30 : 40, right: width - 13, top: 8, bottom: height - 43 };
}

export function drawPlot(canvas, state) {
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const scale = window.devicePixelRatio || 1;
  const pixelWidth = Math.round(width * scale);
  const pixelHeight = Math.round(height * scale);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const { left, right, top, bottom } = plotBounds(width, height);
  const xFor = t => left + (right - left) * (t - START) / SPAN;
  ctx.font = MONO;
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 1;
  const rule = (x1, y1, x2, y2, color) => {
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  };

  for (const n of TICKS) {
    const x = xFor(Math.log(n));
    rule(x, top, x, bottom, '#223042');
    ctx.textAlign = 'center';
    ctx.fillStyle = '#94a6bc';
    ctx.fillText(n, x, bottom + 24);
  }
  ctx.textAlign = 'right';
  ctx.fillStyle = '#8498b0';
  ctx.font = '10px ui-monospace, monospace';
  ctx.fillText('x  ·  log scale', right, height - 5);

  if (state.view === 'components' && state.zeros) {
    drawComponents(ctx, state, { left, right, top, bottom }, rule);
  } else if (state.signals) {
    drawWaveforms(ctx, state, { left, right, top, bottom }, rule);
  }

  rule(left, bottom, right, bottom, '#36465d');
  for (const { t, n } of MARKERS) {
    const x = xFor(t);
    rule(x, bottom + 3, x, bottom + 11, n === state.hover ? '#fff0ce' : '#d9a663');
  }
  if (state.hover) {
    const marker = MARKERS.find(({ n }) => n === state.hover);
    const x = xFor(marker.t);
    ctx.setLineDash([2, 4]);
    rule(x, top, x, bottom, '#f5bd7177');
    ctx.setLineDash([]);
  }
  if (state.position > 0) {
    const x = xFor(START + state.position * (END - START));
    rule(x, top, x, bottom, '#c7e3ffab');
  }
}

function drawWaveforms(ctx, { signals, visible }, bounds, rule) {
  const { left, right, top, bottom } = bounds;
  const shown = WAVE_ORDER.filter(key => visible.has(key));
  const amplitudeSources = shown.length ? shown : ['truth'];
  let min = 0;
  let max = 0;
  for (const key of amplitudeSources) {
    for (const value of signals[key]) {
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
  }

  const roughStep = Math.max(1, (max - min) / 4);
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const increment = ([1, 2, 2.5, 5, 10].find(unit => unit >= roughStep / magnitude)) * magnitude;
  max = increment * Math.ceil(max * 1.05 / increment);
  min = increment * Math.floor(min * 1.05 / increment);
  const yFor = value => top + (bottom - top) * (max - value) / (max - min);
  ctx.textAlign = 'right';
  ctx.font = MONO;
  for (let value = min; value <= max; value += increment) {
    const y = yFor(value);
    rule(left, y, right, y, value === 0 ? '#3b5066' : '#223042');
    ctx.fillStyle = '#94a6bc';
    ctx.fillText(value.toLocaleString('en-US', { maximumFractionDigits: 1 }), left - 6, y);
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, right - left, bottom - top);
  ctx.clip();
  const columns = Math.ceil((right - left) * 1.75);
  for (const key of shown) {
    const samples = signals[key];
    const baseline = yFor(0);
    ctx.beginPath();
    for (let i = 0; i < columns; i++) {
      const first = Math.floor(i * samples.length / columns);
      const last = Math.floor((i + 1) * samples.length / columns) - 1;
      let low = first;
      let high = first;
      for (let j = first + 1; j <= last; j++) {
        if (samples[j] < samples[low]) low = j;
        if (samples[j] > samples[high]) high = j;
      }
      const earlier = Math.min(low, high);
      const later = Math.max(low, high);
      const xForIndex = index => left + (right - left) * index / (samples.length - 1);
      if (i === 0) ctx.moveTo(left, yFor(samples[0]));
      ctx.lineTo(xForIndex(earlier), yFor(samples[earlier]));
      ctx.lineTo(xForIndex(later), yFor(samples[later]));
    }
    ctx.lineTo(right, yFor(samples.at(-1)));
    ctx.strokeStyle = COLORS[key];
    ctx.globalAlpha = key === 'aligned' ? 0.96 : 0.68;
    ctx.lineWidth = key === 'aligned' ? 1.2 : 0.95;
    ctx.stroke();
    if (key === 'aligned') {
      ctx.lineTo(right, baseline);
      ctx.lineTo(left, baseline);
      ctx.closePath();
      ctx.fillStyle = COLORS.aligned;
      ctx.globalAlpha = 0.1;
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawComponents(ctx, { zeros, first, count, sigma, track, seed }, bounds, rule) {
  const { left, right, top, bottom } = bounds;
  const rows = Math.min(5, count - first);
  const rowHeight = (bottom - top) / rows;
  const phases = track === 'random' ? seededPhases(count, seed) : null;
  ctx.font = MONO;
  for (let row = 0; row < rows; row++) {
    const k = first + row;
    const gamma = zeros[k];
    const samples = Math.ceil(Math.max((right - left) * 1.75, 4 * gamma * SPAN / (2 * Math.PI)));
    const amplitude = zeroAmplitude(gamma, sigma);
    const y = top + rowHeight * (row + 0.5);
    rule(left, y, right, y, '#24374b');
    ctx.beginPath();
    for (let i = 0; i <= samples; i++) {
      const fraction = i / samples;
      const x = left + (right - left) * fraction;
      const value = amplitude * Math.cos(gamma * (START + SPAN * fraction) + (phases?.[k] ?? 0));
      const sampleY = y - 0.18 * rowHeight * value;
      if (i) ctx.lineTo(x, sampleY);
      else ctx.moveTo(x, sampleY);
    }
    ctx.strokeStyle = phases ? COLORS.random : COLORS.aligned;
    ctx.stroke();
    const caption = 'γ' + (k + 1) + ' = ' + gamma.toFixed(3);
    ctx.fillStyle = '#0d1420e6';
    ctx.fillRect(left + 2, y - 12, ctx.measureText(caption).width + 8, 18);
    ctx.fillStyle = '#b7c8dc';
    ctx.textAlign = 'left';
    ctx.fillText(caption, left + 5, y - 3);
  }
}

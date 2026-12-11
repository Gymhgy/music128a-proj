import { reconstruct, renderAudio } from './signal.mjs';

let signalKey;
let model;
self.onmessage = ({ data: { id, zeros, count, sigma, seed, frequency, speed } }) => {
  try {
    const key = [count, sigma, seed].join('/');
    if (key !== signalKey) {
      model = reconstruct(zeros, { count, sigma, seed });
      signalKey = key;
    }
    const audio = renderAudio(model.signals, frequency, speed);
    self.postMessage({ id, ...model, audio }, Object.values(audio).map(samples => samples.buffer));
  } catch (error) {
    self.postMessage({ id, error: error.message });
  }
};

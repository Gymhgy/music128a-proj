import { reconstruct, renderAudio } from './signal.mjs?v=3';

let signalKey;
let model;
self.onmessage = ({ data: { zeros, count, sigma, seed, phase, frequency, speed } }) => {
  try {
    const key = [count, sigma, seed, phase].join('/');
    if (key !== signalKey) {
      model = reconstruct(zeros, { count, sigma, seed, phase });
      signalKey = key;
    }
    const audio = renderAudio(model.signals, frequency, speed);
    self.postMessage({ ...model, audio }, Object.values(audio).map(samples => samples.buffer));
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};

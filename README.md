# The Music of the Primes

This browser experiment uses the first 1,000 positive ordinates of the Riemann zeta zeros as frequencies for additive synthesis. The **Phase** slider shows how the timing of individual waves changes the attacks in their sum.

## Listen and explore

1. Press **Play** and move **Phase** from 0% toward 100%, then back. The loop keeps its place as the attacks blur and re-form.
2. Select **Prime powers** to hear the reference pulses. Turn on **Bells** for a quiet melody and listen for the same note at 2, 4, 8, 16, and 32. Turn it off to hear the phase effect by itself.
3. Reduce **Zeta zeros** to remove partials, or increase **Smoothing** to soften the pulses. Use **Components** to see individual waves shift as you move **Phase**. The amber waveform ticks show the event times.
4. **Reshuffle phases** draws new target offsets. In **Playback settings**, **Frequency scale** shifts pitch and duration together, and **Playback speed** adjusts duration with approximate pitch preservation.

## Run or publish

The app requires no build, dependencies, backend, or external requests to operate. Use a web server because the browser loads local modules and a worker.

For a local preview, run this command from the project directory and visit http://127.0.0.1:3000/:

```sh
python -m http.server 3000 --bind 127.0.0.1
```

For GitHub Pages, upload the project files, including the hidden `.nojekyll` file and the `data` directory, to the root of a repository. In **Settings → Pages → Build and deployment**, select **Deploy from a branch**, then choose your branch and **/(root)**. After Pages publishes, use the URL displayed in the repository settings. Relative module and data URLs also work under a repository subpath.

## Model

Use the coordinate `t = log x`. Differentiating the explicit formula for Chebyshev’s `ψ(eᵗ)`, then multiplying by `e⁻ᵗ⁄²`, gives the normalized distribution

```text
Σ [Λ(n) / √n] δ(t − log n)
    = exp(t/2) − Σρ exp((ρ − 1/2)t) − exp(−t/2)/(exp(2t) − 1)
```

The sum over zeros is interpreted distributionally on `t > 0`. Every tabulated ordinate represents a critical-line zero with a conjugate partner. Together they give `−2 cos(γt)`. Ground truth uses independently enumerated prime powers with impulse weights `log(p)/√(pᵏ)` and subtracts the smoothed background terms on the right. Each impulse is convolved with a unit-area Gaussian and each cosine is multiplied by `exp(−σ²γ²/2)`. The implementation evaluates this smoothing locally (within eight standard deviations for the Gaussian pulses and trivial-zero correction). The omitted Gaussian tail mass is about 10⁻¹⁵. The slider scales each seeded phase offset from zero to its target angle in [−π, π]. Each component keeps its amplitude and frequency.

The coordinate window `0.55 ≤ t ≤ 3.52` includes 18 prime powers. Its 16,385-point grid has an angular Nyquist limit of about 17,331 radians per log unit, compared with the highest retained ordinate of about 1,419.42. Pearson correlation and relative RMSE are calculated on this grid against the centered ground truth, before audio processing. Relative RMSE is the Euclidean norm of the difference divided by the norm of the reference.

Audio is interpolated at 48 kHz. Before time stretching, the maximum zero frequency is about 734 Hz at the highest frequency scale, well below the 24 kHz audio Nyquist frequency. Speed uses a waveform-similarity overlap-add time stretch with the same grain locations for both tracks. Fast or slow settings can slightly smear or shift attacks relative to the uniformly moving plot cursor. Both tracks use a 36 Hz high-pass, 18 ms end fades, and matched K-weighted RMS with common headroom. Matching loudness is approximate since sparse attacks and continuous sound can be perceived differently.

The bells use three decaying sine partials per strike. In ascending order, the prime bases cycle through D5, A5, F5, C6, and G5, so all powers of a given prime share a pitch. Timing follows the prime-power markers at the current loop duration, and reference pulse weights set the accents. The bells mix in after loudness matching and have a separate peak ceiling.

## Verification

Run `node verification/check.mjs` with Node.js. It checks the data, prime-power weights, the differentiated smooth terms, the cosine sum, sampling bounds, audio pitch and duration, peak headroom, and K-weighted loudness matching.

| Zeros at default smoothing | Correlation | Relative RMSE |
| ---: | ---: | ---: |
| 600 | 0.9821 | 18.84% |
| 1,000 | 0.9993 | 3.70% |

At default settings, the ±5 ms windows around known prime-power times occupy 7.6% of the playback. They contain 88.3% of the reference audio energy and 87.6%, 28.5%, and 7.8% of the zeta-wave energy at phase settings of 0%, 50%, and 100%, respectively. These are measurements of the dry audio.

## Data and references

- Andrew Odlyzko, [Tables of zeros of the Riemann zeta function](https://www-users.cse.umn.edu/~odlyzko/zeta_tables/). The bundled JSON contains the first 1,000 entries of [zeros1](https://www-users.cse.umn.edu/~odlyzko/zeta_tables/zeros1), retaining all nine decimal places from the source.
- Tom M. Apostol, [Introduction to Analytic Number Theory](https://link.springer.com/book/10.1007/978-1-4757-5579-4), chapter 13, “Riemann’s Explicit Formula.” Springer, 1976.
- ITU-R, [Recommendation BS.1770](https://www.itu.int/rec/R-REC-BS.1770/en), K-weighting coefficients. The app uses those coefficients with whole-track RMS.
- OpenAI Codex assisted with interface and audio updates.

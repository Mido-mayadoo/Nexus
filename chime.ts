/** A soft two-note chime (E5 then A5), synthesised so no sound file ships. Quiet on purpose: ~0.6 s, low volume. */
export function chime(volume = 0.06) {
  try {
    const ctx = new AudioContext();
    const t0 = ctx.currentTime + 0.02;
    [[659.25, 0], [880, 0.17]].forEach(([freq, at]) => {
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.type = 'sine'; osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t0 + at);
      gain.gain.exponentialRampToValueAtTime(volume, t0 + at + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + at + 0.42);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0 + at); osc.stop(t0 + at + 0.45);
    });
    setTimeout(() => void ctx.close(), 1500);
  } catch { /* no audio device: stay silent */ }
}

// Chuff Island Railway — synthesized sound (no audio files): chuffs, whistles, coins and clicks.
export function createAudio() {
  let ctx = null, master = null, enabled = true, noiseBuf = null;
  const last = {};

  function ensure() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = enabled ? 0.55 : 0;
    master.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return ctx;
  }
  const ready = () => ensure() && enabled && ctx.state === 'running';
  const gap = (name, sec) => {
    const t = performance.now();
    if (last[name] && t - last[name] < sec * 1000) return false;
    last[name] = t;
    return true;
  };
  function tone(freq, dur, { type = 'triangle', vol = 0.12, slide = 0, delay = 0, attack = 0.01 } = {}) {
    if (!ready()) return;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(master);
    o.start(t); o.stop(t + dur + 0.05);
  }
  function noise(dur, { vol = 0.2, freq = 900, type = 'bandpass', q = 0.9, delay = 0 } = {}) {
    if (!ready()) return;
    const t = ctx.currentTime + delay;
    const s = ctx.createBufferSource(); s.buffer = noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(master);
    s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.05);
  }
  return {
    unlock() { if (ensure() && ctx.state === 'suspended') ctx.resume(); },
    setEnabled(on) { enabled = on; if (master) master.gain.value = on ? 0.55 : 0; },
    get enabled() { return enabled; },
    chuff(level = 1) { if (gap('chuff', 0.09)) noise(0.12, { vol: 0.06 * level, freq: 520, q: 0.7 }); },
    whistle() {
      if (!gap('whistle', 1.2)) return;
      // a friendly two-note steam whistle
      for (const [f, d] of [[740, 0], [932, 0]]) tone(f, 0.55, { type: 'sine', vol: 0.06, delay: d, attack: 0.04 });
      tone(740, 0.35, { type: 'sine', vol: 0.05, delay: 0.62, attack: 0.03 });
      tone(932, 0.35, { type: 'sine', vol: 0.05, delay: 0.62, attack: 0.03 });
      noise(0.9, { vol: 0.025, freq: 2400, q: 2 });
    },
    coin() { if (!gap('coin', 0.12)) return; tone(988, 0.09, { type: 'square', vol: 0.05 }); tone(1319, 0.2, { type: 'square', vol: 0.05, delay: 0.08 }); },
    build() { if (!gap('build', 0.06)) return; noise(0.08, { vol: 0.18, freq: 300, type: 'lowpass' }); tone(180, 0.1, { vol: 0.08, slide: -60 }); },
    remove() { noise(0.25, { vol: 0.2, freq: 600, q: 0.5 }); tone(220, 0.25, { vol: 0.06, slide: -120 }); },
    click() { if (gap('click', 0.04)) tone(660, 0.05, { vol: 0.05 }); },
    error() { if (gap('error', 0.3)) { tone(200, 0.16, { type: 'square', vol: 0.05 }); tone(150, 0.22, { type: 'square', vol: 0.05, delay: 0.12 }); } },
    bell() { tone(1568, 0.6, { type: 'sine', vol: 0.06 }); tone(2093, 0.5, { type: 'sine', vol: 0.03 }); },
    fanfare() { [523, 659, 784, 1047].forEach((f, k) => tone(f, 0.3, { type: 'triangle', vol: 0.1, delay: k * 0.12 })); },
  };
}

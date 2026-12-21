/* Original soundtracks for Aero Weather, synthesized live with the Web Audio API.
 * Nothing is sampled: every sound is built from oscillators and noise, so the
 * music is ours and costs no download.
 *
 *   AeroMusic.broadcast(ctx, out, t0, loops, { rain })
 *     Late-night smooth jazz for the broadcast view: electric piano comping,
 *     walking bass, brushes and ride, a vibraphone melody, rain and vinyl crackle.
 *   AeroMusic.aero(ctx, out, t0, loops)
 *     Bright, glassy Frutiger Aero track: warm pad, bell arpeggios, soft beat
 *     with shaker and snaps, and water-drop "bloops".
 *
 * Both work with a live AudioContext or an OfflineAudioContext (for rendering). */
(function () {
  const mtof = m => 440 * Math.pow(2, (m - 69) / 12);

  function noiseBuffer(ctx, seconds = 2) {
    const b = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }
  function reverb(ctx, seconds, decay) {
    const len = ctx.sampleRate * seconds, b = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    const conv = ctx.createConvolver(); conv.buffer = b; return conv;
  }
  // a small mixing desk: dry bus + reverb send -> gentle compressor -> out
  function desk(ctx, out, revSeconds, revDecay, revLevel, level = 0.9) {
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.ratio.value = 3; comp.attack.value = 0.01; comp.release.value = 0.25;
    const master = ctx.createGain(); master.gain.value = level;
    const dry = ctx.createGain(), send = ctx.createGain(), rv = reverb(ctx, revSeconds, revDecay), wet = ctx.createGain();
    send.gain.value = 1; wet.gain.value = revLevel;
    dry.connect(comp); send.connect(rv); rv.connect(wet); wet.connect(comp); comp.connect(master); master.connect(out);
    return { dry, send };
  }
  function env(g, t, a, peak, d, sustain, end, r) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0001, sustain), t + a + d);
    g.gain.setValueAtTime(Math.max(0.0001, sustain), end);
    g.gain.exponentialRampToValueAtTime(0.0001, end + r);
  }
  function panTo(ctx, node, pan) {
    const p = ctx.createStereoPanner(); p.pan.value = pan; node.connect(p); return p;
  }

  /* ─────────────── BROADCAST: late-night smooth jazz ─────────────── */
  function broadcast(ctx, out, t0, loops = 2, opts = {}) {
    const first = opts.loopIndex || 0;
    const bpm = 72, beat = 60 / bpm, bar = beat * 4, swing = beat * 2 / 3;
    const { dry, send } = desk(ctx, out, 2.6, 2.4, 0.38, 0.55);
    const noise = noiseBuffer(ctx, 2);

    // Dm9 | G13 | Cmaj9 | A7b9 | Bbmaj9 | A13 | Dm9 | Gm9 C13
    const chords = [
      { bass: 38, v: [65, 69, 72, 76] }, { bass: 43, v: [65, 71, 76] },
      { bass: 36, v: [64, 67, 71, 74] }, { bass: 45, v: [61, 64, 67, 70] },
      { bass: 46, v: [62, 65, 69, 72] }, { bass: 45, v: [61, 66, 67, 71] },
      { bass: 38, v: [65, 69, 72, 76] }, { bass: 43, v: [58, 62, 65, 69], half: { bass: 36, v: [58, 64, 69] } },
    ];

    // electric piano: two-operator FM (the bell "tine" of a Rhodes) with tremolo
    function ep(t, m, dur, vel) {
      const f = mtof(m), car = ctx.createOscillator(), mod = ctx.createOscillator(), mg = ctx.createGain();
      const bark = ctx.createOscillator(), bg = ctx.createGain(), amp = ctx.createGain(), trem = ctx.createOscillator(), tg = ctx.createGain();
      car.frequency.value = f; mod.frequency.value = f; bark.frequency.value = f * 14;
      mg.gain.setValueAtTime(f * 1.8, t); mg.gain.exponentialRampToValueAtTime(f * 0.25, t + 1.2);
      bg.gain.setValueAtTime(f * 0.35, t); bg.gain.exponentialRampToValueAtTime(1, t + 0.08);
      mod.connect(mg); mg.connect(car.frequency); bark.connect(bg); bg.connect(car.frequency);
      trem.frequency.value = 4.2; tg.gain.value = 0.12 * vel; trem.connect(tg); tg.connect(amp.gain);
      env(amp, t, 0.006, 0.16 * vel, 1.1, 0.07 * vel, t + dur, 0.5);
      car.connect(amp);
      const p = panTo(ctx, amp, (m % 7) / 7 * 0.6 - 0.3); p.connect(dry); p.connect(send);
      [car, mod, bark, trem].forEach(o => { o.start(t); o.stop(t + dur + 0.6); });
    }
    // upright-ish bass: triangle + sine, plucked, darkened
    function bass(t, m, dur) {
      const o = ctx.createOscillator(), s = ctx.createOscillator(), lp = ctx.createBiquadFilter(), g = ctx.createGain();
      o.type = 'triangle'; o.frequency.value = mtof(m); s.frequency.value = mtof(m);
      lp.type = 'lowpass'; lp.frequency.value = 650; lp.Q.value = 0.7;
      env(g, t, 0.012, 0.42, 0.25, 0.2, t + dur * 0.85, 0.08);
      o.connect(lp); s.connect(lp); lp.connect(g); g.connect(dry);
      [o, s].forEach(x => { x.start(t); x.stop(t + dur + 0.1); });
    }
    // ride cymbal: metallic partials + bright noise
    function ride(t, vel) {
      const g = ctx.createGain(); env(g, t, 0.002, 0.026 * vel, 0.7, 0.0002, t + 0.7, 0.05);
      [3150, 4410, 5260, 6920].forEach(f => { const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = f;
        const og = ctx.createGain(); og.gain.value = 0.12; o.connect(og); og.connect(g); o.start(t); o.stop(t + 0.8); });
      const n = ctx.createBufferSource(), bp = ctx.createBiquadFilter(); n.buffer = noise; bp.type = 'bandpass'; bp.frequency.value = 6500; bp.Q.value = 0.8;
      n.connect(bp); bp.connect(g); n.start(t, Math.random()); n.stop(t + 0.8);
      const p = panTo(ctx, g, 0.35); p.connect(dry); p.connect(send);
    }
    // brush on the snare: a soft swish
    function brush(t, vel, len = 0.3) {
      const n = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
      n.buffer = noise; bp.type = 'bandpass'; bp.frequency.value = 2600; bp.Q.value = 0.6;
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.09 * vel, t + len * 0.35); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      n.connect(bp); bp.connect(g); const p = panTo(ctx, g, -0.25); p.connect(dry); p.connect(send);
      n.start(t, Math.random()); n.stop(t + len + 0.05);
    }
    function kick(t, vel) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.setValueAtTime(95, t); o.frequency.exponentialRampToValueAtTime(48, t + 0.18);
      env(g, t, 0.004, 0.35 * vel, 0.3, 0.0002, t + 0.3, 0.05); o.connect(g); g.connect(dry); o.start(t); o.stop(t + 0.4);
    }
    // vibraphone for the melody
    function vibes(t, m, dur) {
      const o = ctx.createOscillator(), o4 = ctx.createOscillator(), g = ctx.createGain(), g4 = ctx.createGain(), trem = ctx.createOscillator(), tg = ctx.createGain();
      o.frequency.value = mtof(m); o4.frequency.value = mtof(m) * 4; g4.gain.value = 0.08;
      trem.frequency.value = 5.2; tg.gain.value = 0.035; trem.connect(tg); tg.connect(g.gain);
      env(g, t, 0.004, 0.11, 0.9, 0.04, t + dur, 0.9);
      o.connect(g); o4.connect(g4); g4.connect(g);
      const p = panTo(ctx, g, 0.15); p.connect(dry); p.connect(send);
      [o, o4, trem].forEach(x => { x.start(t); x.stop(t + dur + 1); });
    }
    // (bar, beat 1-4, midi, beats long)
    const melody = [[0,1.5,69,1],[0,2.5,72,.5],[0,3,74,2],[1,2,77,.5],[1,2.5,76,.5],[1,3,74,1.5],[2,1,76,2],[2,3,71,1],
      [3,1.5,73,1],[3,2.5,70,1],[3,3.5,69,1.5],[4,2,74,1],[4,3,72,1],[4,4,69,1],[5,1,73,2.5],[6,1.5,77,1],[6,2.5,76,.5],
      [6,3,74,1],[6,4,72,1],[7,1,74,3]];

    for (let L = 0; L < loops; L++) {
      const lt = t0 + L * bar * 8;
      chords.forEach((c, i) => {
        const b0 = lt + i * bar;
        const parts = c.half ? [[c, 0, 2], [c.half, 2, 2]] : [[c, 0, 4]];
        parts.forEach(([ch, off, len]) => {
          // comp: on 1, and a swung push on the "and" of 2
          ch.v.forEach(m => ep(b0 + off * beat, m, beat * 1.4, 0.9));
          if (len === 4) ch.v.forEach(m => ep(b0 + beat + swing, m, beat * 2.2, 0.7));
        });
        // walking bass: root, chord tone, fifth, approach note into the next bar
        const next = chords[(i + 1) % chords.length].bass;
        const walk = c.half ? [c.bass, c.bass + 7, c.half.bass, next - 1]
                            : [c.bass, c.bass + (i % 2 ? 4 : 3), c.bass + 7, next + (next > c.bass ? -1 : 1)];
        walk.forEach((m, k) => bass(b0 + k * beat, m, beat));
        for (let k = 0; k < 4; k++) {
          ride(b0 + k * beat, k % 2 ? 0.8 : 1);
          if (k % 2) ride(b0 + k * beat + swing, 0.55);
          brush(b0 + k * beat, k % 2 ? 1 : 0.4, k % 2 ? 0.3 : 0.5);
        }
        kick(b0, 0.8); if (i % 2) kick(b0 + 2 * beat + swing, 0.5);
      });
      if (L + first >= 1) melody.forEach(([b, bt, m, d]) => vibes(lt + b * bar + (bt - 1) * beat, m, d * beat));
    }

    // rain on the window + vinyl crackle, under everything
    const total = loops * bar * 8 + 2;
    const rain = ctx.createBufferSource(), rl = ctx.createBiquadFilter(), rg = ctx.createGain();
    rain.buffer = noise; rain.loop = true; rl.type = 'lowpass'; rl.frequency.value = 1400; rg.gain.value = opts.rain === false ? 0 : 0.03;
    rain.connect(rl); rl.connect(rg); rg.connect(dry); rain.start(t0); rain.stop(t0 + total);
    const cr = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate), cd = cr.getChannelData(0);
    for (let i = 0; i < cd.length; i++) if (Math.random() < 0.0009) cd[i] = (Math.random() * 2 - 1) * 0.9;
    const crack = ctx.createBufferSource(), cg = ctx.createGain(); crack.buffer = cr; crack.loop = true; cg.gain.value = 0.05;
    crack.connect(cg); cg.connect(dry); crack.start(t0); crack.stop(t0 + total);
    return total;
  }

  /* ─────────────── AERO: bright and glassy ─────────────── */
  function aero(ctx, out, t0, loops = 3, opts = {}) {
    const first = opts.loopIndex || 0;
    const bpm = 100, beat = 60 / bpm, bar = beat * 4;
    const { dry, send } = desk(ctx, out, 4.2, 2.0, 0.55);
    const noise = noiseBuffer(ctx, 2);
    // Emaj9 | C#m9 | Amaj9 | Bsus | Emaj9 | G#m7 | Amaj9 | B13sus
    const chords = [
      { bass: 40, v: [64, 68, 71, 75, 78] }, { bass: 37, v: [61, 64, 68, 71, 75] },
      { bass: 33, v: [57, 61, 64, 68, 71] }, { bass: 35, v: [59, 64, 66, 69, 73] },
      { bass: 40, v: [64, 68, 71, 75, 78] }, { bass: 44, v: [56, 59, 63, 66, 71] },
      { bass: 33, v: [57, 61, 64, 68, 71] }, { bass: 35, v: [59, 64, 66, 69, 73] },
    ];
    const duck = ctx.createGain(); duck.gain.value = 1; duck.connect(dry); duck.connect(send);

    function pad(t, m, dur) {
      const lp = ctx.createBiquadFilter(), g = ctx.createGain();
      lp.type = 'lowpass'; lp.frequency.setValueAtTime(900, t); lp.frequency.linearRampToValueAtTime(2200, t + dur * 0.6); lp.Q.value = 0.4;
      env(g, t, 0.7, 0.035, 0.6, 0.03, t + dur, 1.2);
      [-7, 7].forEach(cents => { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = mtof(m); o.detune.value = cents;
        o.connect(lp); o.start(t); o.stop(t + dur + 1.3); });
      lp.connect(g); g.connect(duck);
    }
    // glass bell: inharmonic partials, like a glockenspiel struck softly
    function bell(t, m, vel, pan) {
      const g = ctx.createGain(); env(g, t, 0.003, 0.09 * vel, 1.3, 0.0003, t + 1.3, 0.1);
      [[1, 1], [2.76, 0.3], [5.4, 0.1]].forEach(([r, a]) => { const o = ctx.createOscillator(), og = ctx.createGain();
        o.frequency.value = mtof(m) * r; og.gain.value = a; o.connect(og); og.connect(g); o.start(t); o.stop(t + 1.5); });
      const p = panTo(ctx, g, pan); p.connect(dry); p.connect(send);
    }
    function sub(t, m, dur) {
      const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = mtof(m);
      env(g, t, 0.02, 0.32, 0.4, 0.22, t + dur, 0.15); o.connect(g); g.connect(dry); o.start(t); o.stop(t + dur + 0.2);
    }
    function kick(t) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.setValueAtTime(130, t); o.frequency.exponentialRampToValueAtTime(50, t + 0.12);
      env(g, t, 0.003, 0.5, 0.25, 0.0002, t + 0.26, 0.04); o.connect(g); g.connect(dry); o.start(t); o.stop(t + 0.35);
      duck.gain.setValueAtTime(0.55, t); duck.gain.linearRampToValueAtTime(1, t + 0.28);   // gentle pump
    }
    function shaker(t, vel) {
      const n = ctx.createBufferSource(), hp = ctx.createBiquadFilter(), g = ctx.createGain();
      n.buffer = noise; hp.type = 'highpass'; hp.frequency.value = 8000;
      env(g, t, 0.008, 0.025 * vel, 0.06, 0.0002, t + 0.07, 0.02);
      n.connect(hp); hp.connect(g); const p = panTo(ctx, g, 0.4); p.connect(dry); n.start(t, Math.random()); n.stop(t + 0.12);
    }
    function snap(t) {
      const n = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
      n.buffer = noise; bp.type = 'bandpass'; bp.frequency.value = 2100; bp.Q.value = 1.4;
      env(g, t, 0.002, 0.16, 0.09, 0.0002, t + 0.1, 0.03);
      n.connect(bp); bp.connect(g); const p = panTo(ctx, g, -0.2); p.connect(dry); p.connect(send); n.start(t, Math.random()); n.stop(t + 0.15);
    }
    // the water drop "bloop"
    function drop(t, pan) {
      const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sine';
      o.frequency.setValueAtTime(520, t); o.frequency.exponentialRampToValueAtTime(1700, t + 0.07);
      env(g, t, 0.004, 0.07, 0.12, 0.0002, t + 0.14, 0.03);
      const p = panTo(ctx, g, pan); o.connect(g); p.connect(dry); p.connect(send); o.start(t); o.stop(t + 0.2);
    }
    const arp = [0, 2, 1, 3, 2, 4, 3, 1];
    for (let L = 0; L < loops; L++) {
      const lt = t0 + L * bar * 8;
      chords.forEach((c, i) => {
        const b0 = lt + i * bar;
        c.v.forEach(m => pad(b0, m, bar));
        // bell arpeggio in eighths, an octave up, ping-ponging left and right
        for (let k = 0; k < 8; k++) {
          const m = c.v[arp[k] % c.v.length] + 12;
          bell(b0 + k * beat / 2, m, k % 2 ? 0.6 : 1, k % 2 ? 0.45 : -0.45);
        }
        const drums = !(L + first === 0 && i < 4);
        sub(b0, c.bass + 12, beat * 1.6); sub(b0 + beat * 2.5, c.bass + 12, beat * 1.3);
        if (drums) {
          kick(b0); kick(b0 + beat * 2); if (i % 2) kick(b0 + beat * 3.5);
          snap(b0 + beat); snap(b0 + beat * 3);
          for (let s = 0; s < 16; s++) shaker(b0 + s * beat / 4, s % 4 === 2 ? 1 : 0.55);
        }
        if (i % 2 === 1) drop(b0 + beat * (1.5 + (i % 3)), i % 4 === 1 ? 0.6 : -0.6);
      });
    }
    return loops * bar * 8 + 3;
  }

  // live player: schedules one pass at a time, a little ahead, so it loops forever
  const LEN = { broadcast: 8 * 4 * 60 / 72, aero: 8 * 4 * 60 / 100 };
  let live = null;
  function play(kind, opts = {}) {
    stop();
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const out = ctx.createGain(); out.gain.value = 0; out.connect(ctx.destination);
    out.gain.linearRampToValueAtTime(opts.volume ?? .7, ctx.currentTime + 1.5);
    let t = ctx.currentTime + .15, n = 0;
    const tick = () => { while (t < ctx.currentTime + 8) { (kind === 'broadcast' ? broadcast : aero)(ctx, out, t, 1, { ...opts, loopIndex: n++ }); t += LEN[kind]; } };
    tick(); live = { ctx, out, timer: setInterval(tick, 2000) };
  }
  function stop() {
    if (!live) return; const { ctx, out, timer } = live; live = null; clearInterval(timer);
    out.gain.setTargetAtTime(0, ctx.currentTime, .3); setTimeout(() => ctx.close(), 1200);
  }
  window.AeroMusic = { broadcast, aero, play, stop, get playing() { return !!live; } };
})();

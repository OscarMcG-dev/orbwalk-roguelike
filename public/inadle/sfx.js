/* Inadle sound: tiny procedural WebAudio cues, no files. Wooden, papery and
   soft: card on felt, a muted bell, a low thud. Ported and extended from the
   Arcana Pets Blips. Exposes window.SFX. Honours FX.settings.sound. */
(function () {
  'use strict';
  if (window.SFX && window.SFX.__inadle) return;

  var ctx = null, master = null, warm = null, noiseBuf = null, unlocked = false;
  var VOLUME = 0.32;
  var lastPlay = {};

  function enabled() {
    try { return !window.FX || window.FX.settings.sound !== false; } catch (e) { return true; }
  }

  function ensure() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return ctx; }
    var Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    try { ctx = new Ctor(); } catch (e) { return null; }
    master = ctx.createGain();
    master.gain.value = VOLUME;
    warm = ctx.createBiquadFilter();
    warm.type = 'lowpass';
    warm.frequency.value = 3800;
    warm.Q.value = 0.4;
    warm.connect(master).connect(ctx.destination);
    var n = Math.floor(ctx.sampleRate * 0.6);
    noiseBuf = ctx.createBuffer(1, n, ctx.sampleRate);
    var d = noiseBuf.getChannelData(0);
    for (var i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    return ctx;
  }

  function unlock() {
    if (unlocked) return;
    unlocked = true;
    var c = ensure();
    if (c && c.state === 'suspended') c.resume();
    ['pointerdown', 'keydown', 'touchend'].forEach(function (ev) { removeEventListener(ev, unlock, true); });
  }
  ['pointerdown', 'keydown', 'touchend'].forEach(function (ev) { addEventListener(ev, unlock, true); });

  // A soft tone with a quick attack and exponential tail.
  function tone(freq, dur, type, gain, sweep, delay, attack) {
    var t0 = ctx.currentTime + (delay || 0);
    var osc = ctx.createOscillator();
    var amp = ctx.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    if (sweep && sweep !== 1) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq * sweep), t0 + dur);
    amp.gain.setValueAtTime(0.0001, t0);
    amp.gain.exponentialRampToValueAtTime(gain, t0 + (attack || 0.008));
    amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(amp).connect(warm);
    osc.start(t0);
    osc.stop(t0 + dur + 0.03);
  }

  // A muted bell: a sine with two inharmonic partials that die quickly.
  function bell(freq, dur, gain, delay) {
    tone(freq, dur, 'sine', gain, 1, delay, 0.004);
    tone(freq * 2.76, dur * 0.35, 'sine', gain * 0.22, 1, delay, 0.003);
    tone(freq * 5.4, dur * 0.15, 'sine', gain * 0.08, 1, delay, 0.002);
  }

  // Filtered noise: paper, felt, wood.
  function noise(dur, gain, type, freq, q, delay, freqTo) {
    var t0 = ctx.currentTime + (delay || 0);
    var src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    var f = ctx.createBiquadFilter();
    f.type = type || 'bandpass';
    f.frequency.setValueAtTime(freq || 1200, t0);
    if (freqTo) f.frequency.exponentialRampToValueAtTime(freqTo, t0 + dur);
    f.Q.value = q || 0.8;
    var amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, t0);
    amp.gain.exponentialRampToValueAtTime(gain, t0 + 0.006);
    amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f).connect(amp).connect(warm);
    src.start(t0, Math.random() * 0.4);
    src.stop(t0 + dur + 0.03);
  }

  // A low wooden knock: a pitched-down sine thump plus a short body resonance.
  function knock(freq, gain, delay) {
    tone(freq, 0.16, 'sine', gain, 0.55, delay, 0.003);
    tone(freq * 2.3, 0.06, 'triangle', gain * 0.35, 0.7, delay, 0.002);
    noise(0.04, gain * 0.5, 'bandpass', 700, 1.2, delay);
  }

  var SOUNDS = {
    tap: function () { noise(0.03, 0.10, 'bandpass', 2400, 1.4); tone(880, 0.04, 'sine', 0.025); },
    deal: function () { noise(0.09, 0.16, 'bandpass', 3200, 0.7, 0, 1400); noise(0.05, 0.10, 'lowpass', 420, 0.7, 0.05); },
    flip: function () { noise(0.05, 0.14, 'bandpass', 2600, 0.9); noise(0.06, 0.12, 'bandpass', 1700, 0.9, 0.07); },
    right: function () { bell(784, 0.5, 0.11); bell(1175, 0.6, 0.08, 0.09); },
    wrong: function () { knock(150, 0.30); knock(118, 0.22, 0.13); },
    hurt: function () { knock(96, 0.38); noise(0.14, 0.12, 'lowpass', 900, 0.7, 0, 250); },
    heal: function () { [523, 659, 784].forEach(function (f, i) { tone(f, 0.55, 'sine', 0.06, 1, i * 0.08, 0.03); }); },
    coin: function () { bell(1568, 0.28, 0.06); bell(2093, 0.32, 0.045, 0.06); noise(0.03, 0.05, 'highpass', 4000, 0.7); },
    step: function () { noise(0.08, 0.16, 'lowpass', 380, 0.7); tone(88, 0.1, 'sine', 0.12, 0.7); },
    // talisman taken: modest, so card ceremonies keep their headroom
    reveal: function () {
      noise(0.3, 0.04, 'bandpass', 900, 0.6, 0, 3000);
      bell(523, 0.8, 0.05, 0.08); bell(784, 0.9, 0.04, 0.17);
    },
    // card handling: felt, paper, wood
    knock: function () { noise(0.07, 0.11, 'lowpass', 340, 0.7); tone(118, 0.12, 'sine', 0.09, 0.6, 0, 0.004); },
    lift: function () { noise(0.16, 0.05, 'bandpass', 1500, 0.6, 0, 3400); },
    // rarity, in three steps of the same family
    bell: function () {
      noise(0.05, 0.05, 'lowpass', 340, 0.7);
      bell(659, 1.3, 0.075, 0.02); bell(988, 1.0, 0.03, 0.05);
    },
    chord: function () {
      tone(196, 2.2, 'sine', 0.045, 1, 0, 0.25);
      [392, 494, 587, 784].forEach(function (f, i) { bell(f, 1.8, 0.055, 0.05 + i * 0.14); });
      bell(1175, 1.4, 0.025, 0.72);
      noise(1.2, 0.018, 'highpass', 6000, 0.5, 0.3);
    },
    leaf: function () {
      noise(0.5, 0.05, 'bandpass', 2200, 0.8, 0, 4200);
      bell(880, 1.0, 0.055, 0.42);
    },
    prism: function () {
      noise(0.6, 0.04, 'bandpass', 2600, 0.8, 0, 5200);
      [587, 880, 1175].forEach(function (f, i) { bell(f, 1.3, 0.05, 0.3 + i * 0.12); });
      tone(294, 1.6, 'sine', 0.035, 1, 0.3, 0.2);
    },
    // five card taps rising up a pentatonic scale, for the deck unboxing (card on felt, each a step higher)
    tap1: function () { knock(165, 0.24); },
    tap2: function () { knock(185.6, 0.24); },
    tap3: function () { knock(206.3, 0.24); },
    tap4: function () { knock(247.5, 0.25); },
    tap5: function () { knock(275, 0.27); },
    win: function () { [523, 659, 784, 1047].forEach(function (f, i) { bell(f, 0.8, 0.08, i * 0.11); }); tone(262, 1.2, 'sine', 0.05, 1, 0.2, 0.05); },
    lose: function () { knock(110, 0.32); tone(196, 0.9, 'sine', 0.06, 0.75, 0.12, 0.04); tone(147, 1.2, 'sine', 0.05, 0.85, 0.3, 0.05); }
  };

  function play(name) {
    if (!enabled() || !SOUNDS[name]) return;
    if (!unlocked) return;
    var now = performance.now();
    if (lastPlay[name] && now - lastPlay[name] < 35) return; // de-clump rapid repeats (deal)
    lastPlay[name] = now;
    var c = ensure();
    if (!c) return;
    try { SOUNDS[name](); } catch (e) { /* audio must never break the game */ }
  }

  window.SFX = {
    __inadle: true,
    play: play,
    names: Object.keys(SOUNDS),
    unlock: unlock,
    get volume() { return VOLUME; },
    setVolume: function (v) { VOLUME = Math.max(0, Math.min(1, +v || 0)); if (master) master.gain.value = VOLUME; }
  };
})();

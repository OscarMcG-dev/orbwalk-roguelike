/* Inadle presentation layer: atmosphere shader, CRT finish, tarot cards,
   reveal ceremony and small motion helpers. Plain DOM + CSS + WAAPI; raw
   WebGL only for the two shaders ported from Arcana Pets. Exposes window.FX. */
(function () {
  'use strict';
  if (window.FX && window.FX.__inadle) return;

  var doc = document;
  var root = doc.documentElement;
  var STORE = 'inadle:fx';
  var EASE_BACK = 'cubic-bezier(.34,1.56,.64,1)';
  var EASE_OUT = 'cubic-bezier(.22,.8,.3,1)';
  var errors = [];
  var glStatus = { background: 'not started', foil: 'not started' };

  function logErr(where, msg) {
    var line = where + ': ' + msg;
    errors.push(line);
    try { console.error('[FX] ' + line); } catch (e) { /* ignore */ }
  }

  // ── settings ────────────────────────────────────────────────────────────
  var osReduce = false;
  try { osReduce = matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { /* ignore */ }
  var settings = { crt: true, motion: !osReduce, sound: true };
  try {
    var saved = JSON.parse(localStorage.getItem(STORE) || 'null');
    if (saved && typeof saved === 'object') {
      ['crt', 'motion', 'sound'].forEach(function (k) { if (typeof saved[k] === 'boolean') settings[k] = saved[k]; });
    }
  } catch (e) { /* ignore */ }

  function applySettings() {
    root.classList.toggle('fx-nocrt', !settings.crt);
    root.classList.toggle('fx-still', !settings.motion);
    if (bg.running !== undefined) bgKick();
  }
  function moving() { return settings.motion; }

  // ── shared textures (paper tooth, film grain) ───────────────────────────
  var texturesReady = false;
  function noiseURL(size, alphaLo, alphaHi, tint) {
    var c = doc.createElement('canvas');
    c.width = c.height = size;
    var x = c.getContext('2d');
    var img = x.createImageData(size, size);
    for (var i = 0; i < size * size; i++) {
      var v = Math.random();
      var o = i * 4;
      var g = tint ? tint[0] + v * tint[1] : v * 255;
      img.data[o] = tint ? g : g;
      img.data[o + 1] = tint ? g * 0.86 : g;
      img.data[o + 2] = tint ? g * 0.66 : g;
      img.data[o + 3] = Math.round((alphaLo + (alphaHi - alphaLo) * Math.random()) * 255);
    }
    x.putImageData(img, 0, 0);
    return c.toDataURL('image/png');
  }
  function ensureTextures() {
    if (texturesReady) return;
    texturesReady = true;
    try {
      root.style.setProperty('--fx-grain', 'url(' + noiseURL(128, 0, 1) + ')');
      // Paper tooth: sparse warm-brown flecks, very low alpha.
      var c = doc.createElement('canvas');
      c.width = c.height = 120;
      var x = c.getContext('2d');
      for (var i = 0; i < 900; i++) {
        var a = Math.random() * 0.07;
        x.fillStyle = 'rgba(' + (60 + Math.random() * 40 | 0) + ',' + (40 + Math.random() * 25 | 0) + ',20,' + a.toFixed(3) + ')';
        var s = Math.random() < 0.92 ? 1 : 2;
        x.fillRect(Math.random() * 120, Math.random() * 120, s, s);
      }
      for (var j = 0; j < 14; j++) {
        x.strokeStyle = 'rgba(90,60,25,' + (Math.random() * 0.05).toFixed(3) + ')';
        x.lineWidth = 0.6;
        x.beginPath();
        var px = Math.random() * 120, py = Math.random() * 120;
        x.moveTo(px, py);
        x.lineTo(px + (Math.random() - 0.5) * 18, py + (Math.random() - 0.5) * 6);
        x.stroke();
      }
      root.style.setProperty('--fx-tooth', 'url(' + c.toDataURL('image/png') + ')');
    } catch (e) { logErr('textures', e.message); }
  }

  // ── chapters ────────────────────────────────────────────────────────────
  var CHAPTERS = [
    ['Anxiety Disorders', '#8a6d2b', '≋', 'Anxiety'],
    ['Bipolar and Related Disorders', '#8b3d5a', '◐', 'Bipolar'],
    ['Depressive Disorders', '#3b4a6b', '♄', 'Depressive'],
    ['Disruptive, Impulse-Control, and Conduct Disorders', '#7c2b2b', '✠', 'Disruptive'],
    ['Dissociative Disorders', '#5c5a7a', '◌', 'Dissociative'],
    ['Elimination Disorders', '#2f6470', '▽', 'Elimination'],
    ['Feeding and Eating Disorders', '#8a5a2b', '⊕', 'Feeding'],
    ['Gender Dysphoria', '#6a4a7c', '⚥', 'Gender'],
    ['Neurocognitive Disorders', '#5e5a4a', '❖', 'Neurocognitive'],
    ['Neurodevelopmental Disorders', '#4f6e3a', '✿', 'Neurodevelop.'],
    ['Obsessive-Compulsive and Related Disorders', '#2b5557', '∞', 'Obsessive'],
    ['Paraphilic Disorders', '#7a3448', '☍', 'Paraphilic'],
    ['Personality Disorders', '#8a6a3a', '☥', 'Personality'],
    ['Schizophrenia Spectrum and Other Psychotic Disorders', '#3d3570', '◉', 'Psychotic'],
    ['Sexual Dysfunctions', '#9a4a3a', '⚤', 'Sexual'],
    ['Sleep-Wake Disorders', '#2b3557', '☾', 'Sleep-Wake'],
    ['Somatic Symptom and Related Disorders', '#3f6f62', '☤', 'Somatic'],
    ['Substance-Related and Addictive Disorders', '#6b6a2a', '☿', 'Substance'],
    ['Trauma- and Stressor-Related Disorders', '#5a2f2f', '☇', 'Trauma']
  ];
  var ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX'];

  function hexRgb(h) { h = h.replace('#', ''); return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; }
  function rgbHex(c) { return '#' + c.map(function (v) { v = Math.max(0, Math.min(255, Math.round(v))); return (v < 16 ? '0' : '') + v.toString(16); }).join(''); }
  function mixHex(a, b, t) { var A = hexRgb(a), B = hexRgb(b); return rgbHex([0, 1, 2].map(function (i) { return A[i] + (B[i] - A[i]) * t; })); }
  function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z]/g, ''); }

  var chapterByKey = {};
  var chapterList = CHAPTERS.map(function (c, i) {
    var o = { index: i + 1, name: c[0], numeral: ROMAN[i + 1], color: c[1], light: mixHex(c[1], '#f5ead0', 0.62), glyph: c[2], short: c[3] };
    chapterByKey[norm(c[0])] = o;
    return o;
  });
  var UNKNOWN = { index: 0, name: '', numeral: '0', color: '#7c2b2b', light: '#e0a0a0', glyph: '✦', short: 'Unknown' };

  function chapter(cat) {
    if (typeof cat === 'number') return chapterList[cat - 1] || UNKNOWN;
    var k = norm(cat);
    if (chapterByKey[k]) return chapterByKey[k];
    // tolerate short labels and minor variants
    for (var i = 0; i < chapterList.length; i++) {
      if (norm(chapterList[i].short) === k || (k.length > 5 && norm(chapterList[i].name).indexOf(k) === 0)) return chapterList[i];
    }
    return UNKNOWN;
  }

  // ── procedural emblem (woodcut pip face) ────────────────────────────────
  var emblemCanvas = {};
  var emblemURL = {};
  function seeded(n) { var s = n * 9301 + 49297; return function () { s = (s * 9301 + 49297) % 233280; return s / 233280; }; }
  function paintEmblem(ch) {
    var key = ch.index;
    if (emblemCanvas[key]) return emblemCanvas[key];
    var W = 336, H = 480;
    var c = doc.createElement('canvas');
    c.width = W; c.height = H;
    var x = c.getContext('2d');
    var rnd = seeded(key + 3);
    var col = ch.color;
    // parchment ground, darker toward the edges
    var g = x.createRadialGradient(W / 2, H * 0.45, 20, W / 2, H * 0.45, H * 0.7);
    g.addColorStop(0, '#f3e6c6'); g.addColorStop(0.6, '#e6d4a8'); g.addColorStop(1, '#c9b07c');
    x.fillStyle = g; x.fillRect(0, 0, W, H);
    // woodcut hatching in the chapter colour, denser toward the edges
    x.save();
    x.strokeStyle = col; x.lineCap = 'round';
    for (var i = -H; i < W + H; i += 7) {
      x.globalAlpha = 0.16;
      x.lineWidth = 1.2;
      x.beginPath();
      for (var t = 0; t <= 1.001; t += 0.05) {
        var px = i + t * H * 0.6, py = t * H;
        var dx = px - W / 2, dy = py - H * 0.44;
        var r = Math.sqrt(dx * dx + dy * dy);
        if (r < 118) { x.moveTo(px + 0.6, py); continue; }
        x.lineTo(px + Math.sin(t * 9 + i) * 0.7, py);
      }
      x.stroke();
    }
    x.restore();
    // sunburst rays
    var cx = W / 2, cy = H * 0.44;
    x.save();
    x.translate(cx, cy);
    for (var k = 0; k < 32; k++) {
      var a = k / 32 * Math.PI * 2;
      var long = k % 2 === 0;
      x.save();
      x.rotate(a);
      x.beginPath();
      x.moveTo(-5, 92); x.lineTo(0, long ? 150 : 128); x.lineTo(5, 92); x.closePath();
      x.fillStyle = long ? col : '#b38f2a';
      x.globalAlpha = long ? 0.75 : 0.6;
      x.fill();
      x.restore();
    }
    x.globalAlpha = 1;
    // rings
    x.beginPath(); x.arc(0, 0, 88, 0, Math.PI * 2); x.fillStyle = '#f2e4c2'; x.fill();
    x.lineWidth = 4; x.strokeStyle = '#1a1410'; x.stroke();
    x.beginPath(); x.arc(0, 0, 80, 0, Math.PI * 2); x.lineWidth = 2; x.strokeStyle = col; x.stroke();
    x.beginPath(); x.arc(0, 0, 74, 0, Math.PI * 2); x.lineWidth = 1; x.strokeStyle = '#b38f2a'; x.stroke();
    // tick marks round the inner ring
    for (var m = 0; m < 24; m++) {
      x.save(); x.rotate(m / 24 * Math.PI * 2);
      x.fillStyle = '#1a1410'; x.globalAlpha = 0.55;
      x.fillRect(-0.8, -88, 1.6, m % 6 === 0 ? 10 : 5);
      x.restore();
    }
    x.globalAlpha = 1;
    // the glyph itself, inked
    x.font = '96px "Segoe UI Symbol","Noto Sans Symbols","Noto Sans Symbols 2","Apple Symbols","DejaVu Sans",serif';
    x.textAlign = 'center'; x.textBaseline = 'middle';
    x.lineJoin = 'round';
    x.lineWidth = 6; x.strokeStyle = '#1a1410'; x.strokeText(ch.glyph, 0, 4);
    x.fillStyle = col; x.fillText(ch.glyph, 0, 4);
    x.restore();
    // small pips top and bottom, like a pip card
    function pip(px, py, s) {
      x.save(); x.translate(px, py); x.rotate(Math.PI / 4);
      x.fillStyle = col; x.fillRect(-s, -s, s * 2, s * 2);
      x.lineWidth = 2; x.strokeStyle = '#1a1410'; x.strokeRect(-s, -s, s * 2, s * 2);
      x.restore();
    }
    pip(W / 2 - 54, H * 0.82, 7); pip(W / 2, H * 0.85, 9); pip(W / 2 + 54, H * 0.82, 7);
    pip(W / 2 - 70, H * 0.11, 5); pip(W / 2 + 70, H * 0.11, 5);
    // foxing spots
    for (var f = 0; f < 16; f++) {
      x.globalAlpha = 0.05 + rnd() * 0.07;
      x.fillStyle = '#7a5520';
      x.beginPath(); x.arc(rnd() * W, rnd() * H, 1 + rnd() * 5, 0, Math.PI * 2); x.fill();
    }
    x.globalAlpha = 1;
    emblemCanvas[key] = c;
    return c;
  }
  function emblemFor(ch) {
    var key = ch.index;
    if (!emblemURL[key]) {
      try { emblemURL[key] = paintEmblem(ch).toDataURL('image/png'); } catch (e) { logErr('emblem', e.message); emblemURL[key] = ''; }
    }
    return emblemURL[key];
  }

  // ── on-screen tracking for idle motion ──────────────────────────────────
  var io = null;
  if ('IntersectionObserver' in window) {
    io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        e.target.classList.toggle('on', e.isIntersecting);
        if (e.isIntersecting && !e.target.__fitted) fitName(e.target);
      });
    }, { rootMargin: '40px' });
  }

  // Fit the name into the banner: one line at a stepped-down size, then two
  // lines (three on small cards) shrinking to a readable floor of 10px. Only
  // past that floor does the clamp cut the name.
  var NAME_FLOOR = 10;
  function fitName(el) {
    var n = el.querySelector('.tc-name');
    if (!n || !n.textContent || !n.clientWidth) return;
    el.__fitted = true;
    var em = parseFloat(getComputedStyle(el).fontSize) || 12;
    n.classList.remove('f2', 'f3', 'f4', 'wrap', 'clamp');
    n.style.fontSize = '';
    n.style.webkitLineClamp = '';
    var one = [1.3, 1.14, 1.02];
    for (var i = 0; i < one.length; i++) {
      n.style.fontSize = one[i] + 'em';
      if (n.scrollWidth <= n.clientWidth + 1) return;
    }
    n.classList.add('wrap');
    var maxLines = el.classList.contains('s-s') ? 3 : 2;
    var size = 1.08;
    for (; size >= 0.5; size -= 0.04) {
      var px = size * em;
      if (px < NAME_FLOOR) break;
      n.style.fontSize = size.toFixed(2) + 'em';
      var lines = Math.round(n.scrollHeight / (px * 1.12));
      if (lines <= maxLines) {
        n.classList.add('clamp');
        n.style.webkitLineClamp = String(maxLines);
        return;
      }
    }
    n.style.fontSize = Math.max(NAME_FLOOR / em, 0.5).toFixed(2) + 'em';
    n.classList.add('clamp');
    n.style.webkitLineClamp = String(maxLines);
  }
  function prefit(n, text) {
    var L = text.length;
    n.classList.remove('f2', 'f3', 'f4', 'wrap');
    if (L <= 13) return;
    if (L <= 16) n.classList.add('f2');
    else if (L <= 19) n.classList.add('f3');
    else { n.classList.add('wrap'); if (L > 30) n.classList.add('f4'); }
  }
  if (doc.fonts && doc.fonts.ready) {
    doc.fonts.ready.then(function () {
      var all = doc.querySelectorAll('.tcard');
      for (var i = 0; i < all.length; i++) { all[i].__fitted = false; if (all[i].classList.contains('on') || !io) fitName(all[i]); }
    });
  }

  // ── card ────────────────────────────────────────────────────────────────
  function mk(tag, cls, parent) { var e = doc.createElement(tag); if (cls) e.className = cls; if (parent) parent.appendChild(e); return e; }

  function card(opts) {
    opts = opts || {};
    ensureTextures();
    var ch = chapter(opts.cat);
    var size = { xs: 1, s: 1, m: 1, l: 1 }[opts.size] ? opts.size : 'm';
    var el = mk('div', 'tcard s-' + size);
    el.style.setProperty('--suit', ch.color);
    el.style.setProperty('--suit-light', ch.light);
    el.style.setProperty('--phase', (-Math.random() * 6).toFixed(2) + 's');
    el.dataset.cat = ch.short;

    var tilt = mk('div', 'tc-tilt', el);
    var wob = mk('div', 'tc-wobble', tilt);
    var flip = mk('div', 'tc-flip', wob);
    var face = mk('div', 'tc-face', flip);
    var art = mk('div', 'tc-art', face);
    art.style.setProperty('--emblem', 'url(' + emblemFor(ch.index ? ch : chapterList[3]) + ')');
    mk('div', 'tc-sheen', face);
    mk('div', 'tc-frame', face);
    ['c1', 'c2', 'c3', 'c4'].forEach(function (c) { mk('i', 'tc-corner ' + c, face); });
    var plate = mk('div', 'tc-plate', face);
    var num = mk('span', 'tc-num', plate); num.textContent = ch.numeral;
    var gl = mk('span', 'tc-glyph', plate); gl.textContent = ch.glyph + '︎'; gl.setAttribute('aria-hidden', 'true');
    var banner = mk('div', 'tc-banner', face);
    var nameEl = mk('span', 'tc-name', banner);
    var titleEl = mk('span', 'tc-title', banner);
    mk('div', 'tc-flash', face);

    var back = mk('div', 'tc-back', flip);
    function buildBack(b, locked) {
      back.textContent = '';
      if (b && (b.heading || b.text) && !locked) {
        var r = mk('div', 'tc-reading', back);
        if (b.heading) { var h = mk('h4', '', r); h.textContent = b.heading; }
        if (b.text) { var p = mk('p', '', r); p.textContent = b.text; }
      } else {
        mk('i', 'tc-star t', back); mk('i', 'tc-star b', back);
        var md = mk('div', 'tc-medal', back);
        var sp = mk('span', '', md); sp.textContent = locked ? '?' : '✦';
        if (!locked) { sp.style.fontFamily = 'var(--font-glyph)'; sp.style.fontSize = '2em'; }
      }
    }

    var name = String(opts.name || '');
    // allow a break after a slash ("Avoidant/Restrictive") without splitting words
    nameEl.textContent = name.replace(/\//g, '/​');
    prefit(nameEl, name);
    if (opts.title) titleEl.textContent = opts.title;
    var locked = !!opts.locked;
    if (locked) el.classList.add('locked');
    buildBack(opts.back, locked);
    el.setAttribute('aria-label', locked ? 'Unknown card' : (name + (opts.title ? ', ' + opts.title : '') + (ch.index ? ' (' + ch.short + ')' : '')));
    if (opts.faceDown && !locked) el.classList.add('is-down');

    var edition = 'plain';
    el.setEdition = function (e) {
      edition = e === 'foil' || e === 'holo' ? e : 'plain';
      el.classList.remove('ed-foil', 'ed-holo');
      if (edition !== 'plain') el.classList.add('ed-' + edition);
      el.dataset.edition = edition;
      return el;
    };
    el.setEdition(opts.edition);
    Object.defineProperty(el, 'edition', { get: function () { return edition; } });

    el.setArt = function (url) {
      var old = art.querySelector('img');
      if (old) old.remove();
      if (!url) return el;
      var img = doc.createElement('img');
      img.alt = '';
      img.decoding = 'async';
      img.loading = 'lazy';
      img.draggable = false;
      img.onerror = function () { img.remove(); };
      img.src = url;
      art.insertBefore(img, art.firstChild);
      return el;
    };
    el.setArt(opts.art);

    el.flip = function () {
      if (el.classList.contains('locked')) return Promise.resolve(el);
      var down = el.classList.toggle('is-down');
      if (window.SFX) window.SFX.play('flip');
      if (!moving()) return Promise.resolve(el);
      return new Promise(function (res) {
        var done = false;
        function fin() { if (!done) { done = true; flip.removeEventListener('transitionend', fin); res(el); } }
        flip.addEventListener('transitionend', fin);
        setTimeout(fin, 750);
      }).then(function () { void down; return el; });
    };
    el.__parts = { art: art, face: face, flip: flip, tilt: tilt, flash: face.querySelector('.tc-flash'), chapter: ch };

    if (opts.interactive) {
      el.classList.add('interactive');
      el.tabIndex = 0;
      el.setAttribute('role', 'button');
      bindTilt(el);
    }
    if (io) io.observe(el); else el.classList.add('on');
    return el;
  }

  function bindTilt(el) {
    var raf = 0, lx = 0, ly = 0;
    function apply() {
      raf = 0;
      if (!moving()) return;
      var r = el.getBoundingClientRect();
      if (!r.width) return;
      var nx = Math.max(0, Math.min(1, (lx - r.left) / r.width));
      var ny = Math.max(0, Math.min(1, (ly - r.top) / r.height));
      el.style.setProperty('--px', nx.toFixed(3));
      el.style.setProperty('--py', ny.toFixed(3));
      el.style.setProperty('--ry', ((nx - 0.5) * 16).toFixed(2) + 'deg');
      el.style.setProperty('--rx', ((0.5 - ny) * 12).toFixed(2) + 'deg');
    }
    function move(e) {
      lx = e.clientX; ly = e.clientY;
      el.classList.add('hot', 'tracking');
      if (!raf) raf = requestAnimationFrame(apply);
    }
    function out() {
      el.classList.remove('hot', 'tracking');
      el.style.setProperty('--rx', '0deg');
      el.style.setProperty('--ry', '0deg');
    }
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerdown', move);
    el.addEventListener('pointerleave', out);
    el.addEventListener('pointercancel', out);
    el.addEventListener('pointerup', function (e) { if (e.pointerType !== 'mouse') out(); });
  }

  // ── background shader ───────────────────────────────────────────────────
  var NOISE_GLSL = [
    'float hash21(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }',
    'float vnoise(vec2 p){ vec2 i=floor(p); vec2 f=fract(p); vec2 u=f*f*(3.0-2.0*f);',
    '  float a=hash21(i); float b=hash21(i+vec2(1.0,0.0)); float c=hash21(i+vec2(0.0,1.0)); float d=hash21(i+vec2(1.0,1.0));',
    '  return mix(mix(a,b,u.x), mix(c,d,u.x), u.y); }',
    'float fbm(vec2 p){ float v=0.0; float amp=0.5; mat2 rot=mat2(0.80,0.60,-0.60,0.80);',
    '  for(int i=0;i<5;i++){ v+=amp*vnoise(p); p=rot*p*2.02; amp*=0.5; } return v; }'
  ].join('\n');
  var PREC = '#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n';
  var VERT = 'attribute vec2 aPos; varying vec2 vUv; void main(){ vUv = aPos*0.5+0.5; gl_Position = vec4(aPos,0.0,1.0); }';
  var BG_FRAG = PREC + [
    'varying vec2 vUv;',
    'uniform float uTime; uniform vec2 uResolution;',
    'uniform vec3 uColA; uniform vec3 uColB; uniform vec3 uColC; uniform float uIntensity;',
    NOISE_GLSL,
    'void main(){',
    '  vec2 uv = vUv;',
    '  vec2 p = (uv-0.5)*vec2(uResolution.x/max(uResolution.y,1.0), 1.0);',
    '  float t = uTime*0.055;',
    '  vec2 q = vec2(fbm(p*1.6+vec2(0.0,t)), fbm(p*1.6+vec2(5.2,1.3-t)));',
    '  vec2 r = vec2(fbm(p*2.1+3.0*q+vec2(1.7,9.2)+t*0.9), fbm(p*2.1+3.0*q+vec2(8.3,2.8)-t*0.7));',
    '  float f = fbm(p*1.9+3.4*r);',
    '  float ang = atan(p.y,p.x); float rad = length(p);',
    '  float swirl = sin(ang*3.0+rad*5.0-uTime*0.45+f*6.0)*0.5+0.5;',
    '  float mixA = smoothstep(0.30,0.92,f*0.7+swirl*0.34);',
    '  vec3 col = mix(uColA,uColB,mixA);',
    '  col = mix(col,uColC,clamp(pow(length(r),2.1),0.0,1.0)*0.42);',
    '  float veins = smoothstep(0.86,0.995,abs(sin(f*14.0+uTime*0.3)));',
    '  col += uColC*veins*0.16;',
    '  col *= 0.82-0.42*smoothstep(0.35,1.15,rad);',
    '  vec3 page = vec3(0.078,0.063,0.047);',
    '  gl_FragColor = vec4(mix(page,col,uIntensity),1.0);',
    '}'
  ].join('\n');
  var FOIL_FRAG = PREC + [
    'varying vec2 vUv;',
    'uniform sampler2D uTex; uniform float uTime; uniform float uStrength; uniform vec2 uAngle; uniform float uHolo; uniform vec4 uCover;',
    NOISE_GLSL,
    'vec3 spectrum(float t){ return 0.5+0.5*cos(6.28318*(t+vec3(0.0,0.33,0.67))); }',
    'void main(){',
    '  vec2 uv = vec2(vUv.x, 1.0-vUv.y);',
    '  vec2 tuv = uv*uCover.xy+uCover.zw;',
    '  vec4 src = texture2D(uTex, tuv);',
    '  vec3 base = src.rgb;',
    '  vec2 tilt = uAngle;',
    '  float band = (uv.x*0.85+uv.y*0.55)+tilt.x*0.55-tilt.y*0.35;',
    '  float sheen = smoothstep(0.35,0.0,abs(fract(band*1.15+uTime*0.05)-0.5)-0.18);',
    '  float n = fbm(uv*6.0+tilt*2.0+uTime*0.08);',
    '  float hue = band*1.6+n*0.9+uTime*0.03;',
    '  vec3 rainbow = spectrum(hue);',
    '  vec3 gold = vec3(1.0,0.86,0.52);',
    '  vec3 tint = mix(gold,rainbow,uHolo);',
    '  float lum = dot(base,vec3(0.299,0.587,0.114));',
    '  float mask = smoothstep(0.15,0.95,lum);',
    '  vec3 col = base + tint*sheen*uStrength*(0.35+mask*0.85);',
    '  col += tint*uHolo*uStrength*0.10*(0.5+0.5*sin(hue*6.28318));',
    '  gl_FragColor = vec4(clamp(col,0.0,1.0),1.0);',
    '}'
  ].join('\n');

  function compile(gl, vs, fs, label) {
    function sh(type, src) {
      var s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        var log = gl.getShaderInfoLog(s);
        gl.deleteShader(s);
        throw new Error(label + ' ' + (type === gl.VERTEX_SHADER ? 'vertex' : 'fragment') + ' shader: ' + log);
      }
      return s;
    }
    var p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, 'aPos');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(label + ' link: ' + gl.getProgramInfoLog(p));
    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    var u = {};
    var n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (var i = 0; i < n; i++) { var info = gl.getActiveUniform(p, i); u[info.name] = gl.getUniformLocation(p, info.name); }
    return { prog: p, u: u };
  }

  // Mood colours (linear 0..1) and intensity/speed. Low contrast by design:
  // atmosphere behind plates, not a screensaver.
  var MOODS = {
    title:     { a: [0.045, 0.036, 0.032], b: [0.25, 0.085, 0.082], c: [0.46, 0.34, 0.13], i: 1.0, s: 1.0 },
    map:       { a: [0.040, 0.034, 0.028], b: [0.17, 0.115, 0.075], c: [0.40, 0.31, 0.14], i: 0.9, s: 0.8 },
    encounter: { a: [0.042, 0.034, 0.030], b: [0.21, 0.075, 0.070], c: [0.36, 0.27, 0.11], i: 0.85, s: 0.7 },
    boss:      { a: [0.070, 0.020, 0.018], b: [0.42, 0.070, 0.060], c: [0.62, 0.30, 0.10], i: 1.0, s: 1.35 },
    rest:      { a: [0.025, 0.045, 0.040], b: [0.10, 0.25, 0.21], c: [0.40, 0.38, 0.20], i: 0.9, s: 0.6 },
    shop:      { a: [0.040, 0.035, 0.050], b: [0.15, 0.12, 0.26], c: [0.55, 0.42, 0.15], i: 0.9, s: 0.8 },
    victory:   { a: [0.060, 0.045, 0.020], b: [0.36, 0.25, 0.07], c: [0.80, 0.62, 0.22], i: 1.0, s: 1.1 },
    defeat:    { a: [0.030, 0.030, 0.030], b: [0.12, 0.09, 0.09], c: [0.22, 0.18, 0.14], i: 0.8, s: 0.5 }
  };
  function copyMood(m) { return { a: m.a.slice(), b: m.b.slice(), c: m.c.slice(), i: m.i, s: m.s }; }

  var bg = { canvas: null, gl: null, p: null, cur: copyMood(MOODS.title), from: null, to: null, tw: 1, time: 0, last: 0, raf: 0, running: false, mood: 'title', fallback: null, scale: 0.5 };

  function bgResize() {
    if (!bg.canvas) return;
    var w = Math.max(1, Math.round(innerWidth * bg.scale));
    var h = Math.max(1, Math.round(innerHeight * bg.scale));
    var cap = 720 / Math.max(w, h);
    if (cap < 1) { w = Math.round(w * cap); h = Math.round(h * cap); }
    if (bg.canvas.width !== w || bg.canvas.height !== h) { bg.canvas.width = w; bg.canvas.height = h; }
    if (!bg.running) bgDraw();
  }
  function bgDraw() {
    var gl = bg.gl; if (!gl) return;
    var u = bg.p.u, m = bg.cur;
    gl.viewport(0, 0, bg.canvas.width, bg.canvas.height);
    gl.useProgram(bg.p.prog);
    gl.uniform1f(u.uTime, bg.time);
    gl.uniform2f(u.uResolution, bg.canvas.width, bg.canvas.height);
    gl.uniform3fv(u.uColA, m.a); gl.uniform3fv(u.uColB, m.b); gl.uniform3fv(u.uColC, m.c);
    gl.uniform1f(u.uIntensity, m.i);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  var frameTimes = [];
  function bgFrame(now) {
    bg.raf = 0;
    if (!bg.gl || doc.hidden) { bg.running = false; return; }
    var dt = bg.last ? Math.min(0.1, (now - bg.last) / 1000) : 0;
    if (bg.last && now - bg.last < 31) { bg.raf = requestAnimationFrame(bgFrame); return; }
    bg.last = now;
    // mood tween
    if (bg.tw < 1) {
      bg.tw = Math.min(1, bg.tw + dt / 1.4);
      var k = bg.tw < 0.5 ? 2 * bg.tw * bg.tw : 1 - Math.pow(-2 * bg.tw + 2, 2) / 2;
      ['a', 'b', 'c'].forEach(function (key) { for (var j = 0; j < 3; j++) bg.cur[key][j] = bg.from[key][j] + (bg.to[key][j] - bg.from[key][j]) * k; });
      bg.cur.i = bg.from.i + (bg.to.i - bg.from.i) * k;
      bg.cur.s = bg.from.s + (bg.to.s - bg.from.s) * k;
    }
    if (moving()) bg.time = (bg.time + dt * bg.cur.s) % 3600;
    var t0 = performance.now();
    bgDraw();
    // adaptive resolution: if the GPU is struggling, render smaller
    frameTimes.push(dt);
    if (frameTimes.length >= 45) {
      var avg = frameTimes.reduce(function (s, v) { return s + v; }, 0) / frameTimes.length;
      frameTimes.length = 0;
      if (avg > 0.05 && bg.scale > 0.26) { bg.scale = Math.max(0.25, bg.scale - 0.1); bgResize(); }
    }
    void t0;
    if (moving() || bg.tw < 1) bg.raf = requestAnimationFrame(bgFrame);
    else bg.running = false;
  }
  function bgKick() {
    if (!bg.gl || bg.raf || doc.hidden) return;
    bg.running = true; bg.last = 0;
    bg.raf = requestAnimationFrame(bgFrame);
  }

  function initBackground() {
    var c = doc.createElement('canvas');
    c.className = 'fx-bg';
    c.setAttribute('aria-hidden', 'true');
    var gl = null;
    try { gl = c.getContext('webgl', { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'low-power', preserveDrawingBuffer: false }) || c.getContext('experimental-webgl'); } catch (e) { gl = null; }
    if (gl) {
      try {
        bg.p = compile(gl, VERT, BG_FRAG, 'background');
        bg.gl = gl; bg.canvas = c;
        doc.body.insertBefore(c, doc.body.firstChild);
        glStatus.background = 'ok';
        c.addEventListener('webglcontextlost', function (e) { e.preventDefault(); logErr('background', 'context lost'); bg.gl = null; useFallback(); });
      } catch (e) { logErr('background', e.message); glStatus.background = 'error: ' + e.message; gl = null; }
    } else {
      glStatus.background = 'fallback (no WebGL)';
    }
    if (!bg.gl) { useFallback(); return; }
    bgResize();
    addEventListener('resize', bgResize);
    doc.addEventListener('visibilitychange', function () { if (!doc.hidden) bgKick(); });
    bgKick();
  }
  function useFallback() {
    if (bg.canvas && bg.canvas.parentNode) bg.canvas.remove();
    if (bg.fallback) return;
    bg.fallback = mk('div', 'fx-bg-fallback');
    bg.fallback.setAttribute('aria-hidden', 'true');
    doc.body.insertBefore(bg.fallback, doc.body.firstChild);
    setMoodVars(bg.to || bg.cur);
  }
  function toHex(v) { return rgbHex(v.map(function (x) { return x * 255 * 1.4; })); }
  function setMoodVars(m) {
    root.style.setProperty('--mood-a', toHex(m.a));
    root.style.setProperty('--mood-b', toHex(m.b));
    root.style.setProperty('--mood-c', toHex(m.c));
  }

  function setMood(name) {
    var m = MOODS[name];
    if (!m) return;
    bg.mood = name;
    root.dataset.mood = name;
    bg.from = copyMood(bg.cur);
    bg.to = copyMood(m);
    bg.tw = 0;
    if (!moving()) { bg.cur = copyMood(m); bg.tw = 1; if (bg.gl) bgDraw(); }
    setMoodVars(m);
    bgKick();
  }

  // ── CRT overlay ─────────────────────────────────────────────────────────
  function initCrt() {
    var crt = mk('div', 'fx-crt');
    crt.setAttribute('aria-hidden', 'true');
    mk('div', 'fx-grain', crt);
    mk('div', 'fx-scan', crt);
    mk('div', 'fx-vignette', crt);
    doc.body.appendChild(crt);
  }

  // ── button release (elastic only here) ──────────────────────────────────
  function initButtons() {
    doc.addEventListener('pointerup', function (e) {
      var b = e.target && e.target.closest && e.target.closest('.btn');
      if (!b || b.disabled || !moving()) return;
      b.classList.add('fx-release');
      clearTimeout(b.__rel);
      b.__rel = setTimeout(function () { b.classList.remove('fx-release'); }, 450);
    }, true);
  }

  var inited = false;
  function init() {
    if (inited) return FX;
    if (!doc.body) { doc.addEventListener('DOMContentLoaded', init, { once: true }); return FX; }
    inited = true;
    ensureTextures();
    applySettings();
    initBackground();
    initCrt();
    initButtons();
    return FX;
  }

  // ── motion helpers ──────────────────────────────────────────────────────
  function anim(el, frames, o) {
    if (!el || !el.animate) return Promise.resolve();
    try {
      var a = el.animate(frames, o);
      // Never let a stalled timeline (background tab, throttled frame) hang a
      // caller: settle by wall clock too.
      var budget = (o.duration || 0) + (o.delay || 0) + 120;
      return Promise.race([
        a.finished.then(function () { return el; }, function () { return el; }),
        new Promise(function (res) { setTimeout(function () { res(el); }, budget); })
      ]);
    } catch (e) { return Promise.resolve(el); }
  }
  function centreOf(t) {
    if (t && typeof t.x === 'number' && !t.getBoundingClientRect) return { x: t.x, y: t.y, w: 0, h: 0 };
    var r = t.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, top: r.top };
  }

  function deal(elements, o) {
    o = o || {};
    var stagger = o.stagger == null ? 70 : o.stagger;
    var from = o.from || 'below';
    var list = Array.prototype.slice.call(elements || []);
    if (!moving()) { list.forEach(function (e) { e.style.opacity = ''; }); return Promise.resolve(list); }
    var off = { below: [0, 46, -5], above: [0, -46, 5], left: [-60, 10, -8], right: [60, 10, 8] }[from] || [0, 46, -5];
    var ps = list.map(function (el, i) {
      setTimeout(function () { if (window.SFX) window.SFX.play('deal'); }, i * stagger);
      return anim(el, [
        { transform: 'translate(' + off[0] + 'px,' + off[1] + 'px) rotate(' + off[2] + 'deg) scale(.92)', opacity: 0 },
        { transform: 'none', opacity: 1 }
      ], { duration: 440, delay: i * stagger, easing: EASE_BACK, fill: 'backwards' });
    });
    return Promise.all(ps).then(function () { return list; });
  }

  function enter(el) {
    if (!moving()) return Promise.resolve(el);
    return Promise.all([
      anim(el, [{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out', fill: 'backwards' }),
      anim(el, [{ transform: 'translateY(8px) scale(.985)' }, { transform: 'none' }], { duration: 340, easing: EASE_BACK, fill: 'backwards' })
    ]).then(function () { return el; });
  }
  function leave(el) {
    if (!moving()) return Promise.resolve(el);
    return anim(el, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-6px) scale(.99)' }], { duration: 200, easing: 'ease-in', fill: 'forwards' });
  }

  var SHAKE = [null, [2, 80, 0], [5, 100, 0], [9, 120, 0], [14, 150, 0.9]];
  function shake(level, target) {
    if (!moving()) return Promise.resolve();
    var s = SHAKE[Math.max(1, Math.min(4, Math.round(level || 1)))];
    var el = target || doc.querySelector('[data-shake]') || doc.getElementById('app') || doc.querySelector('main') || doc.body;
    var a = s[0], r = s[2];
    var frames = [
      { transform: 'translate(0,0)' },
      { transform: 'translate(' + (a * 0.25) + 'px,' + a + 'px) rotate(' + r + 'deg)' },
      { transform: 'translate(' + (-a * 0.2) + 'px,' + (-a * 0.7) + 'px) rotate(' + (-r * 0.7) + 'deg)' },
      { transform: 'translate(' + (a * 0.1) + 'px,' + (a * 0.4) + 'px) rotate(' + (r * 0.3) + 'deg)' },
      { transform: 'translate(0,' + (-a * 0.15) + 'px)' },
      { transform: 'translate(0,0)' }
    ];
    return anim(el, frames, { duration: s[1], easing: 'linear' });
  }

  function flash(el) {
    if (!el) return Promise.resolve();
    var f = el.__parts && el.__parts.flash;
    if (f) return anim(f, [{ opacity: 0.85 }, { opacity: 0 }], { duration: 300, easing: 'ease-out' });
    return anim(el, [{ filter: 'brightness(1.8)' }, { filter: 'brightness(1)' }], { duration: 300, easing: 'ease-out' });
  }
  function punch(el) {
    if (!moving()) return Promise.resolve(el);
    return anim(el, [{ transform: 'scale(1.28)' }, { transform: 'scale(1)' }], { duration: 320, easing: EASE_BACK });
  }

  function burst(el) {
    var c = centreOf(el);
    var base = Math.max(40, Math.min(c.w || 60, c.h || 60));
    if (!moving()) return Promise.resolve();
    var ps = [0, 110].map(function (delay, i) {
      var ring = mk('div', 'fx-ring', doc.body);
      ring.style.left = c.x + 'px'; ring.style.top = c.y + 'px';
      ring.style.width = ring.style.height = base + 'px';
      if (i) ring.style.borderWidth = '1.5px';
      return anim(ring, [
        { transform: 'translate(-50%,-50%) scale(.45)', opacity: 0.95 },
        { transform: 'translate(-50%,-50%) scale(' + (i ? 2.6 : 2.0) + ')', opacity: 0 }
      ], { duration: 620, delay: delay, easing: EASE_OUT, fill: 'backwards' }).then(function () { ring.remove(); });
    });
    return Promise.all(ps);
  }

  function float(target, text, kind) {
    kind = { dmg: 1, heal: 1, gain: 1, note: 1 }[kind] ? kind : 'note';
    var c = centreOf(target);
    var f = mk('div', 'fx-float ' + kind, doc.body);
    f.textContent = String(text);
    f.style.left = c.x + 'px';
    f.style.top = (c.top != null ? c.top + Math.min(20, c.h * 0.3) : c.y) + 'px';
    var rise = moving() ? 52 : 0;
    return anim(f, [
      { transform: 'translate(-50%,-100%) translateY(6px) scale(.85)', opacity: 0, offset: 0 },
      { transform: 'translate(-50%,-100%) translateY(-6px) scale(1.06)', opacity: 1, offset: 0.18 },
      { transform: 'translate(-50%,-100%) translateY(-' + (rise * 0.55) + 'px) scale(1)', opacity: 1, offset: 0.55 },
      { transform: 'translate(-50%,-100%) translateY(-' + rise + 'px) scale(1)', opacity: 0, offset: 1 }
    ], { duration: 950, easing: EASE_OUT }).then(function () { f.remove(); });
  }

  function typeIn(el, text, o) {
    o = o || {};
    var cps = o.cps || 70;
    text = String(text == null ? '' : text);
    if (!moving() || !text) { el.textContent = text; return Promise.resolve(el); }
    var shown = doc.createTextNode('');
    var fresh = mk('span', 'fx-ink-fresh');
    var rest = mk('span', 'fx-ink-rest');
    el.textContent = '';
    el.appendChild(shown); el.appendChild(fresh); el.appendChild(rest);
    rest.textContent = text;
    return new Promise(function (res) {
      var start = performance.now(), done = false, raf = 0;
      function finish() {
        if (done) return; done = true;
        cancelAnimationFrame(raf);
        doc.removeEventListener('pointerdown', skip, true);
        doc.removeEventListener('keydown', skip, true);
        el.textContent = text;
        res(el);
      }
      function skip() { finish(); }
      function step(now) {
        var n = Math.floor((now - start) / 1000 * cps);
        if (n >= text.length + 4) return finish();
        var a = Math.max(0, Math.min(text.length, n - 4)), b = Math.min(text.length, n);
        shown.nodeValue = text.slice(0, a);
        fresh.textContent = text.slice(a, b);
        rest.textContent = text.slice(b);
        raf = requestAnimationFrame(step);
      }
      doc.addEventListener('pointerdown', skip, true);
      doc.addEventListener('keydown', skip, true);
      raf = requestAnimationFrame(step);
    });
  }

  function embers() {
    if (!moving()) return Promise.resolve();
    var W = innerWidth, H = innerHeight, ps = [];
    var n = W < 600 ? 22 : 34;
    for (var i = 0; i < n; i++) {
      var e = mk('div', 'fx-ember', doc.body);
      var x = Math.random() * W, y = H * (0.6 + Math.random() * 0.45);
      var s = 3 + Math.random() * 5;
      e.style.left = x + 'px'; e.style.top = y + 'px';
      e.style.width = e.style.height = s + 'px';
      var dy = -(H * (0.3 + Math.random() * 0.35)), sway = (Math.random() - 0.5) * 70;
      var dur = 1800 + Math.random() * 1400;
      ps.push(anim(e, [
        { transform: 'translate(0,0)', opacity: 0 },
        { transform: 'translate(' + sway * 0.4 + 'px,' + dy * 0.3 + 'px)', opacity: 1, offset: 0.2 },
        { transform: 'translate(' + (-sway * 0.3) + 'px,' + dy * 0.7 + 'px)', opacity: 0.8, offset: 0.65 },
        { transform: 'translate(' + sway + 'px,' + dy + 'px)', opacity: 0 }
      ], { duration: dur, delay: Math.random() * 500, easing: 'ease-out', fill: 'backwards' }).then((function (el) { return function () { el.remove(); }; })(e)));
    }
    return Promise.all(ps);
  }

  function toast(text, ms) {
    var box = doc.querySelector('.fx-toasts') || mk('div', 'fx-toasts', doc.body);
    var t = mk('div', 'toast', box);
    t.setAttribute('role', 'status');
    t.textContent = text;
    enter(t);
    return new Promise(function (res) { setTimeout(function () { leave(t).then(function () { t.remove(); res(); }); }, ms || 2400); });
  }

  // ── foil shader (shared GL canvas, used by reveal) ──────────────────────
  var foil = { canvas: null, gl: null, p: null, tex: null, raf: 0, active: false, angle: [0, 0], target: [0, 0], strength: 0, strengthTo: 0, holo: 0, time: 0, last: 0, cover: [1, 1, 0, 0] };
  function foilInit() {
    if (foil.gl) return true;
    if (glStatus.foil.indexOf('error') === 0 || glStatus.foil === 'unavailable') return false;
    var c = doc.createElement('canvas');
    c.className = 'fx-foil-gl';
    var gl = null;
    try { gl = c.getContext('webgl', { antialias: false, alpha: false, premultipliedAlpha: false, depth: false }); } catch (e) { gl = null; }
    if (!gl) { glStatus.foil = 'unavailable'; return false; }
    try {
      foil.p = compile(gl, VERT, FOIL_FRAG, 'foil');
      foil.gl = gl; foil.canvas = c;
      foil.tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, foil.tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      glStatus.foil = 'ok';
      return true;
    } catch (e) {
      logErr('foil', e.message);
      glStatus.foil = 'error: ' + e.message;
      return false;
    }
  }
  function foilAttach(container, source, holo) {
    if (!foilInit()) return false;
    var gl = foil.gl;
    // layout size, not the transformed (tilted, wobbling) bounding box
    var r = { width: container.offsetWidth || 1, height: container.offsetHeight || 1 };
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var w = Math.max(2, Math.round(r.width * dpr)), h = Math.max(2, Math.round(r.height * dpr));
    try {
      gl.bindTexture(gl.TEXTURE_2D, foil.tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    } catch (e) {
      logErr('foil', 'texture upload failed (' + e.message + '), using CSS sheen');
      return false;
    }
    var sw = source.naturalWidth || source.width, sh = source.naturalHeight || source.height;
    var boxA = r.width / r.height, srcA = sw / sh;
    // object-fit: cover
    if (srcA > boxA) { var sx = boxA / srcA; foil.cover = [sx, 1, (1 - sx) / 2, 0]; }
    else { var sy = srcA / boxA; foil.cover = [1, sy, 0, (1 - sy) / 2]; }
    foil.canvas.width = w; foil.canvas.height = h;
    container.appendChild(foil.canvas);
    foil.holo = holo ? 1 : 0;
    foil.strength = 0;
    // Arcana Pets tuned these for dark painted faces; parchment emblems are
    // light, so the procedural face gets a gentler pass.
    var light = source.tagName === 'CANVAS';
    foil.strengthTo = holo ? (light ? 0.42 : 0.75) : (light ? 0.4 : 0.5);
    foil.active = true;
    foil.last = 0;
    if (!foil.raf) foil.raf = requestAnimationFrame(foilFrame);
    return true;
  }
  function foilFrame(now) {
    foil.raf = 0;
    if (!foil.active || !foil.gl) return;
    var dt = foil.last ? Math.min(0.1, (now - foil.last) / 1000) : 0.016;
    foil.last = now;
    if (moving()) foil.time += dt;
    foil.strength += (foil.strengthTo - foil.strength) * Math.min(1, dt * 4);
    foil.angle[0] += (foil.target[0] - foil.angle[0]) * 0.18;
    foil.angle[1] += (foil.target[1] - foil.angle[1]) * 0.18;
    var gl = foil.gl, u = foil.p.u;
    gl.viewport(0, 0, foil.canvas.width, foil.canvas.height);
    gl.useProgram(foil.p.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, foil.tex);
    gl.uniform1i(u.uTex, 0);
    gl.uniform1f(u.uTime, foil.time);
    gl.uniform1f(u.uStrength, foil.strength);
    gl.uniform2f(u.uAngle, foil.angle[0], foil.angle[1]);
    gl.uniform1f(u.uHolo, foil.holo);
    gl.uniform4fv(u.uCover, foil.cover);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    foil.raf = requestAnimationFrame(foilFrame);
  }
  function foilDetach() {
    foil.active = false;
    if (foil.raf) cancelAnimationFrame(foil.raf);
    foil.raf = 0;
    if (foil.canvas && foil.canvas.parentNode) foil.canvas.remove();
  }

  // ── reveal ──────────────────────────────────────────────────────────────
  var revealOpen = null;
  function reveal(cardOpts, o) {
    o = o || {};
    if (revealOpen) revealOpen.dismiss();
    var opts = {};
    for (var k in cardOpts) opts[k] = cardOpts[k];
    opts.size = 'l';
    opts.faceDown = true;
    opts.interactive = false;
    var wasLocked = !!opts.locked;
    var ov = mk('div', 'fx-reveal', doc.body);
    ov.setAttribute('role', 'dialog');
    ov.setAttribute('aria-modal', 'true');
    ov.setAttribute('aria-label', o.caption || opts.name || 'Card');
    var c = card(opts);
    ov.appendChild(c);
    var cap = null;
    if (o.caption || o.sub) {
      cap = mk('div', 'fx-reveal-cap plate', ov);
      if (o.caption) { var h = mk('p', 'cap', cap); h.textContent = o.caption; }
      if (o.sub) { var s = mk('p', 'sub', cap); s.textContent = o.sub; }
    }
    var hint = mk('div', 'fx-reveal-hint', ov);
    hint.textContent = 'Tap to continue';
    var ed = c.edition;
    var parts = c.__parts;

    function onMove(e) {
      var r = c.getBoundingClientRect();
      var nx = (e.clientX - (r.left + r.width / 2)) / (r.width * 0.8);
      var ny = (e.clientY - (r.top + r.height / 2)) / (r.height * 0.8);
      nx = Math.max(-1, Math.min(1, nx)); ny = Math.max(-1, Math.min(1, ny));
      foil.target = [nx, ny];
      if (moving()) {
        c.style.setProperty('--ry', (nx * 10).toFixed(2) + 'deg');
        c.style.setProperty('--rx', (-ny * 8).toFixed(2) + 'deg');
      }
      c.style.setProperty('--px', ((nx + 1) / 2).toFixed(3));
      c.style.setProperty('--py', ((ny + 1) / 2).toFixed(3));
    }
    function onTilt(e) {
      if (e.gamma == null) return;
      var nx = Math.max(-1, Math.min(1, e.gamma / 30));
      var ny = Math.max(-1, Math.min(1, (e.beta - 45) / 30));
      foil.target = [nx, ny];
      c.style.setProperty('--px', ((nx + 1) / 2).toFixed(3));
      c.style.setProperty('--py', ((ny + 1) / 2).toFixed(3));
    }
    ov.addEventListener('pointermove', onMove);
    addEventListener('deviceorientation', onTilt);

    var ready = false, resolveFn;
    var p = new Promise(function (res) { resolveFn = res; });
    function dismiss() {
      if (!revealOpen || revealOpen.el !== ov) return;
      revealOpen = null;
      removeEventListener('deviceorientation', onTilt);
      doc.removeEventListener('keydown', onKey, true);
      if (window.SFX) window.SFX.play('tap');
      leave(ov).then(function () { foilDetach(); ov.remove(); resolveFn(); });
    }
    function onKey(e) { if (ready && (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); dismiss(); } }
    ov.addEventListener('click', function () { if (ready) dismiss(); });
    doc.addEventListener('keydown', onKey, true);
    revealOpen = { el: ov, dismiss: dismiss };

    function startFoil() {
      if (ed === 'plain' || wasLocked) return;
      var img = parts.art.querySelector('img');
      var src = img && img.complete && img.naturalWidth ? img : paintEmblem(parts.chapter.index ? parts.chapter : chapterList[3]);
      if (foilAttach(parts.art, src, ed === 'holo')) {
        c.classList.add('gl-foil');
        // the CSS sheen steps aside for the real shader
        var sh = parts.face.querySelector('.tc-sheen');
        if (sh) sh.style.display = 'none';
      }
    }

    var still = !moving();
    var dealIn = still ? Promise.resolve() : anim(c, [
      { transform: 'translateY(60vh) rotate(-8deg) scale(.8)', opacity: 0 },
      { transform: 'none', opacity: 1 }
    ], { duration: 560, easing: EASE_BACK, fill: 'backwards' });
    if (!still) {
      anim(ov, [{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: 'ease-out' });
    }
    if (cap) setTimeout(function () { cap.classList.add('shown'); }, still ? 0 : 900);
    if (window.SFX) window.SFX.play('deal');
    dealIn.then(function () {
      return new Promise(function (r) { setTimeout(r, still ? 0 : 260); });
    }).then(function () {
      var f = wasLocked ? Promise.resolve() : c.flip();
      if (window.SFX) setTimeout(function () { window.SFX.play('reveal'); }, still ? 0 : 180);
      setTimeout(function () { burst(c); }, still ? 0 : 260);
      return f;
    }).then(function () {
      startFoil();
      ready = true;
      ov.classList.add('ready');
    });
    // allow dismissing even if animations are disabled or stalled
    setTimeout(function () { ready = true; ov.classList.add('ready'); }, 2200);
    return p;
  }

  // ── public API ──────────────────────────────────────────────────────────
  var FX = {
    __inadle: true,
    init: init,
    get settings() { return { crt: settings.crt, motion: settings.motion, sound: settings.sound }; },
    set: function (key, val) {
      if (!(key in settings)) return FX;
      settings[key] = !!val;
      try { localStorage.setItem(STORE, JSON.stringify(settings)); } catch (e) { /* ignore */ }
      applySettings();
      return FX;
    },
    setMood: setMood,
    get mood() { return bg.mood; },
    chapter: chapter,
    chapters: chapterList,
    card: card,
    reveal: reveal,
    deal: deal,
    enter: enter,
    leave: leave,
    shake: shake,
    flash: flash,
    punch: punch,
    burst: burst,
    float: float,
    typeIn: typeIn,
    embers: embers,
    toast: toast,
    glStatus: glStatus,
    errors: errors
  };
  applySettings();
  window.FX = FX;
})();

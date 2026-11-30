/* Inadle presentation layer: atmosphere shader, CRT finish, tarot cards and
   their materials, deck styles, the reveal ceremony and small motion helpers.
   Plain DOM + CSS + WAAPI; raw WebGL only for the background and one shared
   foil context. Exposes window.FX. */
(function () {
  'use strict';
  if (window.FX && window.FX.__inadle) return;

  var doc = document;
  var root = doc.documentElement;
  var STORE = 'inadle:fx';
  var EASE_BACK = 'cubic-bezier(.34,1.56,.64,1)';
  var EASE_OUT = 'cubic-bezier(.22,.8,.3,1)';
  var EASE_IN_OUT = 'cubic-bezier(.45,.05,.25,1)';
  var errors = [];
  var glStatus = { background: 'not started', foil: 'not started' };

  function logErr(where, msg) {
    var line = where + ': ' + msg;
    errors.push(line);
    try { console.error('[FX] ' + line); } catch (e) { /* ignore */ }
  }
  function sfx(n) { try { if (window.SFX) window.SFX.play(n); } catch (e) { /* ignore */ } }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  // ── settings ────────────────────────────────────────────────────────────
  var osReduce = false;
  try { osReduce = matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { /* ignore */ }
  // cardNames: 'hover' (art first; the name on hover, focus or a held press) or 'always'
  var settings = { crt: true, motion: !osReduce, sound: true, style: '', styleOffered: false, cardNames: 'hover' };
  try {
    var saved = JSON.parse(localStorage.getItem(STORE) || 'null');
    if (saved && typeof saved === 'object') {
      ['crt', 'motion', 'sound', 'styleOffered'].forEach(function (k) { if (typeof saved[k] === 'boolean') settings[k] = saved[k]; });
      if (typeof saved.style === 'string') settings.style = saved.style;
      if (saved.cardNames === 'always' || saved.cardNames === 'hover') settings.cardNames = saved.cardNames;
    }
  } catch (e) { /* ignore */ }
  function saveSettings() { try { localStorage.setItem(STORE, JSON.stringify(settings)); } catch (e) { /* ignore */ } }

  function applySettings() {
    root.classList.toggle('fx-nocrt', !settings.crt);
    root.classList.toggle('fx-still', !settings.motion);
    root.dataset.names = settings.cardNames;
    if (bg.running !== undefined) bgKick();
  }
  function moving() { return settings.motion; }

  // ── springs: a damped spring sampled into a CSS linear() easing ────────
  var LINEAR_OK = false;
  try { LINEAR_OK = !!(window.CSS && CSS.supports && CSS.supports('transition-timing-function', 'linear(0, 0.5, 1)')); } catch (e) { /* ignore */ }
  var springs = {};
  function spring(k, c) {
    var key = k + '/' + c;
    if (springs[key]) return springs[key];
    var x = 0, v = 0, dt = 1 / 240, t = 0, pts = [0], calm = 0;
    while (t < 2.4) {
      var a = -k * (x - 1) - c * v;
      v += a * dt; x += v * dt; t += dt;
      pts.push(x);
      if (Math.abs(x - 1) < 0.002 && Math.abs(v) < 0.02) { if (++calm > 12) break; } else calm = 0;
    }
    var n = 48, out = [];
    for (var i = 0; i <= n; i++) out.push(+pts[Math.round(i / n * (pts.length - 1))].toFixed(4));
    out[0] = 0; out[n] = 1;
    springs[key] = { easing: LINEAR_OK ? 'linear(' + out.join(', ') + ')' : EASE_BACK, duration: Math.round(t * 1000) };
    return springs[key];
  }
  // named feels: deal lands with a little overshoot; flip turns past and settles;
  // lift is heavier and barely overshoots.
  var SPRING = { deal: spring(170, 17), flip: spring(210, 19), lift: spring(230, 24), home: spring(260, 26) };
  root.style.setProperty('--spring-lift', SPRING.lift.easing);
  root.style.setProperty('--spring-lift-d', SPRING.lift.duration + 'ms');

  // ── shared textures (paper tooth, film grain) ───────────────────────────
  var texturesReady = false;
  function noiseURL(size) {
    var c = doc.createElement('canvas');
    c.width = c.height = size;
    var x = c.getContext('2d');
    var img = x.createImageData(size, size);
    for (var i = 0; i < size * size; i++) {
      var g = Math.random() * 255, o = i * 4;
      img.data[o] = img.data[o + 1] = img.data[o + 2] = g;
      img.data[o + 3] = Math.round(Math.random() * 255);
    }
    x.putImageData(img, 0, 0);
    return c.toDataURL('image/png');
  }
  function ensureTextures() {
    if (texturesReady) return;
    texturesReady = true;
    try {
      root.style.setProperty('--fx-grain', 'url(' + noiseURL(128) + ')');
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
      // Glint field for holo: sparse points of varied size, the sparkle layer.
      var gc = doc.createElement('canvas');
      gc.width = gc.height = 96;
      var gx = gc.getContext('2d');
      for (var k = 0; k < 26; k++) {
        var r = Math.random() < 0.8 ? 0.7 : 1.3;
        var gr = gx.createRadialGradient(0, 0, 0, 0, 0, r * 2.4);
        gr.addColorStop(0, 'rgba(255,250,235,1)'); gr.addColorStop(0.35, 'rgba(255,240,200,.55)'); gr.addColorStop(1, 'rgba(255,240,200,0)');
        gx.save(); gx.translate(Math.random() * 96, Math.random() * 96); gx.fillStyle = gr;
        gx.beginPath(); gx.arc(0, 0, r * 2.4, 0, Math.PI * 2); gx.fill(); gx.restore();
      }
      root.style.setProperty('--fx-glints', 'url(' + gc.toDataURL('image/png') + ')');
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
    ['Neurodevelopmental Disorders', '#4f6e3a', '✿', 'Neurodevelopmental'],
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
    for (var i = 0; i < chapterList.length; i++) {
      if (norm(chapterList[i].short) === k || (k.length > 5 && norm(chapterList[i].name).indexOf(k) === 0)) return chapterList[i];
    }
    return UNKNOWN;
  }

  // ── procedural emblem (woodcut pip face): the placeholder for every card ─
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
    var g = x.createRadialGradient(W / 2, H * 0.45, 20, W / 2, H * 0.45, H * 0.7);
    g.addColorStop(0, '#f3e6c6'); g.addColorStop(0.6, '#e6d4a8'); g.addColorStop(1, '#c9b07c');
    x.fillStyle = g; x.fillRect(0, 0, W, H);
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
    x.beginPath(); x.arc(0, 0, 88, 0, Math.PI * 2); x.fillStyle = '#f2e4c2'; x.fill();
    x.lineWidth = 4; x.strokeStyle = '#1a1410'; x.stroke();
    x.beginPath(); x.arc(0, 0, 80, 0, Math.PI * 2); x.lineWidth = 2; x.strokeStyle = col; x.stroke();
    x.beginPath(); x.arc(0, 0, 74, 0, Math.PI * 2); x.lineWidth = 1; x.strokeStyle = '#b38f2a'; x.stroke();
    for (var m = 0; m < 24; m++) {
      x.save(); x.rotate(m / 24 * Math.PI * 2);
      x.fillStyle = '#1a1410'; x.globalAlpha = 0.55;
      x.fillRect(-0.8, -88, 1.6, m % 6 === 0 ? 10 : 5);
      x.restore();
    }
    x.globalAlpha = 1;
    x.font = '96px "Segoe UI Symbol","Noto Sans Symbols","Noto Sans Symbols 2","Apple Symbols","DejaVu Sans",serif';
    x.textAlign = 'center'; x.textBaseline = 'middle';
    x.lineJoin = 'round';
    x.lineWidth = 6; x.strokeStyle = '#1a1410'; x.strokeText(ch.glyph, 0, 4);
    x.fillStyle = col; x.fillText(ch.glyph, 0, 4);
    x.restore();
    function pip(px, py, s) {
      x.save(); x.translate(px, py); x.rotate(Math.PI / 4);
      x.fillStyle = col; x.fillRect(-s, -s, s * 2, s * 2);
      x.lineWidth = 2; x.strokeStyle = '#1a1410'; x.strokeRect(-s, -s, s * 2, s * 2);
      x.restore();
    }
    pip(W / 2 - 54, H * 0.82, 7); pip(W / 2, H * 0.85, 9); pip(W / 2 + 54, H * 0.82, 7);
    pip(W / 2 - 70, H * 0.11, 5); pip(W / 2 + 70, H * 0.11, 5);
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
  // One stylesheet rule per chapter, so 134 cards share one copy of each
  // emblem instead of each carrying the data URL in an inline style.
  var emblemSheet = null, emblemRuled = {};
  function emblemRule(ch) {
    var key = ch.index;
    if (emblemRuled[key]) return key;
    emblemRuled[key] = true;
    var url = emblemFor(ch);
    if (!url) return key;
    try {
      if (!emblemSheet) { emblemSheet = doc.createElement('style'); emblemSheet.id = 'fx-emblems'; doc.head.appendChild(emblemSheet); }
      emblemSheet.sheet.insertRule('.tc-art[data-ch="' + key + '"]{background-image:url(' + url + ')}', emblemSheet.sheet.cssRules.length);
    } catch (e) { logErr('emblem', e.message); }
    return key;
  }

  // ── deck styles: styles.json + one manifest, only the chosen one ───────
  var ART = { base: 'art/', list: null, def: '', id: '', meta: null, man: null, ready: null, fixture: false, listeners: [] };
  function isLocal() { return /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname); }
  function fixtureMode() {
    try { return isLocal() && new URLSearchParams(location.search).get('art') === 'fixture'; } catch (e) { return false; }
  }
  function artPath(p) {
    if (!p || typeof p !== 'string') return null;
    return p.indexOf('art/') === 0 ? ART.base + p.slice(4) : p;
  }
  function getJSON(u) {
    return fetch(u, { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); });
  }
  function normMan(m) { m = m || {}; return { dx: m.dx && typeof m.dx === 'object' ? m.dx : {}, extras: m.extras && typeof m.extras === 'object' ? m.extras : {} }; }
  function styleMeta(id) {
    if (!ART.list) return null;
    for (var i = 0; i < ART.list.length; i++) if (ART.list[i].id === id) return ART.list[i];
    return null;
  }
  var STYLE_KNOWN = { linocut: 1, riso: 1, pastel: 1, rws: 1 };
  // Which styles she may deal with (the ones she has opened). null: all of them.
  ART.allowed = null;
  function allowed(id) { return !ART.allowed || ART.allowed.indexOf(id) >= 0; }
  // Another style's manifest, for a box or an opening, without switching to it.
  var manCache = {};
  function styleManifest(id) {
    if (!manCache[id]) manCache[id] = (ART.ready || Promise.resolve()).then(function () { return getJSON(ART.base + id + '/manifest.json'); })
      .then(normMan, function () { return null; });
    return manCache[id];
  }
  function manUrl(man, key) {
    if (!man || !key) return null;
    var i = key.indexOf(':'), kind = key.slice(0, i), id = key.slice(i + 1);
    if (kind === 'dx') { var d = man.dx[id]; return d ? artPath(typeof d === 'string' ? d : d.art) : null; }
    return artPath(man.extras[id]);
  }
  function applyRootStyle() {
    var m = ART.man && ART.meta;
    if (m) {
      root.dataset.deckStyle = ART.id;
      root.dataset.ground = m.ground === 'light' ? 'light' : 'dark';
      if (/^#[0-9a-f]{6}$/i.test(m.accent || '')) root.style.setProperty('--deck-accent', m.accent);
    } else {
      delete root.dataset.deckStyle; delete root.dataset.ground;
      root.style.removeProperty('--deck-accent');
    }
  }
  function useStyle(id) {
    return getJSON(ART.base + id + '/manifest.json').then(function (m) {
      ART.id = id; ART.meta = styleMeta(id); ART.man = normMan(m);
      applyRootStyle();
    });
  }
  function loadArt() {
    if (ART.ready) return ART.ready;
    ART.fixture = fixtureMode();
    ART.base = ART.fixture ? 'art-fixture/' : 'art/';
    ART.ready = getJSON(ART.base + 'styles.json').then(function (s) {
      var list = (s && Array.isArray(s.styles) ? s.styles : []).filter(function (x) { return x && typeof x.id === 'string' && /^[a-z0-9_-]+$/i.test(x.id); });
      if (!list.length) throw new Error('no styles');
      // localhost only: ?unship=pastel,rws pretends those styles are not printed yet
      if (isLocal()) {
        var un = (new URLSearchParams(location.search).get('unship') || '').split(',');
        list = list.filter(function (x) { return x.id === 'linocut' || un.indexOf(x.id) < 0; });
      }
      ART.list = list;
      ART.def = styleMeta(s.default) ? s.default : list[0].id;
      // her preference stands, but only a deck she has opened is dealt
      var want = styleMeta(settings.style) && allowed(settings.style) ? settings.style : ART.def;
      return useStyle(want).catch(function (e) {
        // the saved style may not be printed yet: fall back to the default
        if (want !== ART.def) return useStyle(ART.def);
        throw e;
      });
    }).catch(function () {
      if (ART.list) { ART.man = null; applyRootStyle(); return; }
      // older single-manifest layout (art/manifest.json), one unnamed style
      return getJSON(ART.base + 'manifest.json').then(function (m) { ART.man = normMan(m); ART.id = ''; ART.meta = null; applyRootStyle(); }).catch(function () { ART.man = null; });
    }).then(function () { return artApi; });
    return ART.ready;
  }
  function artUrl(key) {
    if (!ART.man || !key) return null;
    var i = key.indexOf(':'), kind = key.slice(0, i), id = key.slice(i + 1);
    if (kind === 'dx') { var d = ART.man.dx[id]; return d ? artPath(typeof d === 'string' ? d : d.art) : null; }
    if (kind === 'extra') return artPath(ART.man.extras[id]);
    return null;
  }
  function artRetina(url) { return url ? url.replace(/(\.[a-z0-9]+)$/i, '@2$1') : null; }
  function styleFor(key) { return ART.id && artUrl(key) ? ART.id : ''; }
  var artApi = {
    load: loadArt,
    get available() { return !!(ART.list && ART.list.length); },
    get fixture() { return ART.fixture; },
    get current() { return ART.id; },
    get styles() { return (ART.list || []).map(function (s) { return { id: s.id, name: s.name || s.id, blurb: s.blurb || '', ground: s.ground === 'light' ? 'light' : 'dark', accent: s.accent || '', sample: artPath(s.sample) }; }); },
    url: artUrl,
    title: function (dx) { var d = ART.man && ART.man.dx[dx]; return d && typeof d === 'object' && d.title ? String(d.title) : null; },
    allow: function (ids) { ART.allowed = Array.isArray(ids) ? ids.slice() : null; },
    allowed: allowed,
    get shipped() { return (ART.list || []).map(function (s) { return s.id; }); },
    onChange: function (fn) { ART.listeners.push(fn); }
  };

  // ── on-screen tracking for idle motion and name fitting ─────────────────
  var io = null;
  if ('IntersectionObserver' in window) {
    io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        e.target.classList.toggle('on', e.isIntersecting);
        if (e.isIntersecting && !e.target.__fitted) fitName(e.target);   // defined below; hoisted
      });
    }, { rootMargin: '40px' });
  }

  // Names are never shrunk to fit. The name has one size, set in CSS against a legible floor that
  // follows the root font size (max(.75rem, …)); here we only ask whether the WHOLE name fits on
  // this card at that size: no word wider than the banner, the banner no taller than NAME_ROOM of
  // the card. If it fits, the card may show it (hover, focus, a held press, or "Always"); if not,
  // the name goes to a caption line outside the card wherever the screen has one.
  var NAME_ROOM = 0.6;
  function fitName(el) {
    var n = el.querySelector('.tc-name'), b = el.querySelector('.tc-banner');
    if (!n || !b) return;
    if (!n.textContent || !el.isConnected) { el.classList.remove('nm-fit'); return; }
    var h = el.offsetHeight;
    if (!h || !n.clientWidth) return;       // not laid out yet: try again when it is
    el.__fitted = true;
    var ok = b.offsetHeight > 0 && n.scrollWidth <= n.clientWidth + 1 && b.offsetHeight <= h * NAME_ROOM;
    el.classList.toggle('nm-fit', ok);
  }
  var ro = null;
  if ('ResizeObserver' in window) ro = new ResizeObserver(function (es) { es.forEach(function (e) { fitName(e.target); }); });
  function refitAll() {
    var all = doc.querySelectorAll('.tcard');
    for (var i = 0; i < all.length; i++) { all[i].__fitted = false; fitName(all[i]); }
  }
  if (doc.fonts && doc.fonts.ready) doc.fonts.ready.then(refitAll);
  var refitT = 0;
  addEventListener('resize', function () { clearTimeout(refitT); refitT = setTimeout(refitAll, 120); });

  // ── names on demand: hover (with intent), keyboard focus, a held press ──
  // Delegated once for every card. A card says what happened with a bubbling 'tc-name' event
  // ({on, via, fit, name}) so a screen's caption line can carry the name when the card cannot.
  var PEEK_DELAY = 150, HOLD_MS = 380;
  var peek = { el: null, via: null, timer: 0, hover: null, hold: null };
  function nameOf(c) { return c && c.__name || ''; }
  function canPeek(c) {
    return !!c && !!c.__name && !c.classList.contains('locked') && !c.classList.contains('is-down') &&
      !c.classList.contains('nm-never') && !c.classList.contains('nm-tap') && !c.__dismissed;
  }
  function tell(c, on, via) {
    try { c.dispatchEvent(new CustomEvent('tc-name', { bubbles: true, detail: { on: on, via: via, fit: c.classList.contains('nm-fit'), name: nameOf(c), cat: c.__cat || '' } })); } catch (e) { /* ignore */ }
  }
  function peekOn(c, via) {
    if (peek.el && peek.el !== c) peekOff(peek.el);
    if (!c.__fitted) fitName(c);
    peek.el = c; peek.via = via;
    c.classList.add('name-on');
    tell(c, true, via);
  }
  function peekOff(c) {
    if (!c) return;
    c.classList.remove('name-on');
    if (peek.el === c) { peek.el = null; peek.via = null; }
    tell(c, false, null);
  }
  function cardIn(t) {
    if (!t || !t.closest) return null;
    var c = t.closest('.tcard');
    if (c) return c;
    // a focusable wrapper around one card (a lay card, a node, a strip button)
    var inner = t.querySelectorAll ? t.querySelectorAll('.tcard') : [];
    return inner.length === 1 ? inner[0] : null;
  }
  doc.addEventListener('pointerover', function (e) {
    if (e.pointerType !== 'mouse') return;
    var c = e.target.closest && e.target.closest('.tcard');
    if (c === peek.hover) return;
    clearTimeout(peek.timer);
    if (peek.hover && peek.via === 'hover') peekOff(peek.hover);
    peek.hover = c;
    if (!canPeek(c)) return;
    peek.timer = setTimeout(function () { if (peek.hover === c && canPeek(c)) peekOn(c, 'hover'); }, PEEK_DELAY);
  }, true);
  doc.addEventListener('pointerout', function (e) {
    if (e.pointerType !== 'mouse' || !peek.hover) return;
    if (e.relatedTarget && peek.hover.contains(e.relatedTarget)) return;
    var c = peek.hover;
    peek.hover = null;
    clearTimeout(peek.timer);
    c.__dismissed = false;
    if (peek.via === 'hover' && peek.el === c) peekOff(c);
  }, true);
  doc.addEventListener('focusin', function (e) {
    var t = e.target;
    var vis = false;
    try { vis = t.matches(':focus-visible'); } catch (x) { vis = true; }
    if (!vis) return;
    var c = cardIn(t);
    if (canPeek(c)) peekOn(c, 'focus');
  });
  doc.addEventListener('focusout', function (e) {
    var c = cardIn(e.target);
    if (c) { c.__dismissed = false; if (peek.el === c && peek.via === 'focus') peekOff(c); }
  });
  doc.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' || !peek.el) return;
    var c = peek.el;
    c.__dismissed = true;          // stays down until the pointer or focus leaves
    peekOff(c);
  }, true);
  // touch and pen: press and hold peeks; the name leaves with the finger
  doc.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'mouse') return;
    var c = e.target.closest && e.target.closest('.tcard');
    if (!canPeek(c)) return;
    var st = { c: c, x: e.clientX, y: e.clientY, id: e.pointerId, on: false };
    st.t = setTimeout(function () { if (peek.hold === st) { st.on = true; c.__heldAt = Date.now(); peekOn(c, 'hold'); } }, HOLD_MS);
    peek.hold = st;
  }, true);
  function holdEnd(e, moved) {
    var st = peek.hold;
    if (!st || e.pointerId !== st.id) return;
    if (moved && Math.hypot(e.clientX - st.x, e.clientY - st.y) < 10) return;
    clearTimeout(st.t);
    peek.hold = null;
    if (st.on) { st.c.__heldAt = Date.now(); peekOff(st.c); }
  }
  doc.addEventListener('pointermove', function (e) { holdEnd(e, true); }, true);
  doc.addEventListener('pointerup', function (e) { holdEnd(e, false); }, true);
  doc.addEventListener('pointercancel', function (e) { holdEnd(e, false); }, true);
  // a held press is a look, not a tap: swallow the click (and the long-press menu) that follows it
  function wasHeld(t) {
    var c = t && t.closest ? (t.closest('.tcard') || cardIn(t)) : null;
    if (!c || !c.__heldAt || Date.now() - c.__heldAt > 900) return false;
    c.__heldAt = 0;
    return true;
  }
  doc.addEventListener('click', function (e) { if (wasHeld(e.target)) { e.stopPropagation(); e.preventDefault(); } }, true);
  doc.addEventListener('contextmenu', function (e) { if (e.target.closest && e.target.closest('.tcard')) e.preventDefault(); }, true);

  // A caption line outside the card: plain type on the cloth, a reserved height so nothing moves.
  // It carries the name of whichever card in `scope` is held, focused, or hovered without room on
  // the card; set(name) pins one (the selected card) until set(null).
  function nameLine(scope, o) {
    o = o || {};
    var line = mk('p', 'fx-nameline' + (o.cls ? ' ' + o.cls : ''));
    line.setAttribute('aria-hidden', 'true');
    var pinned = null, live = null;
    function show() {
      var t = live || pinned;
      if (t) { line.textContent = t; line.classList.add('on'); }
      else line.classList.remove('on');
    }
    scope.addEventListener('tc-name', function (e) {
      var d = e.detail;
      // a held press or keyboard focus always says it here (a thumb covers the card's foot);
      // a hover or a tap only when the card itself has no room for the whole name
      if (d.on && (d.via === 'hold' || d.via === 'focus' || !d.fit)) live = d.name; else if (!d.on) live = null;
      show();
    });
    line.set = function (t) { pinned = t || null; show(); return line; };
    return line;
  }

  // ── images that wait for themselves: procedural stays until art arrives ─
  // Returns an <img> that is invisible until decoded, then fades in; on error
  // it removes itself. Never a broken-image icon, never a layout shift (the
  // caller sizes the box).
  function softImg(url, cls, eager) {
    var img = doc.createElement('img');
    img.className = 'fx-soft' + (cls ? ' ' + cls : '');
    img.alt = '';
    img.decoding = 'async';
    img.draggable = false;
    if (!eager) img.loading = 'lazy';
    img.__src = url;
    var settle;
    img.__ready = new Promise(function (r) { settle = r; });
    img.onload = function () { img.classList.add('in'); settle(true); };
    img.onerror = function () { settle(false); img.remove(); };
    img.src = url;
    // already decoded (a cached or preloaded file): show it now, no fade
    if (img.complete && img.naturalWidth) { img.classList.add('in'); settle(true); }
    return img;
  }
  // Art for screens (title, end, boss) and medals. data-art-key lets a style
  // change find and cross-fade it later.
  function artImg(key, cls, o) {
    o = o || {};
    var url = artUrl(key);
    if (!url) return null;
    var img = softImg(url, cls, o.eager);
    img.dataset.artKey = key;
    if (o.retina) { img.srcset = url + ' 1x, ' + artRetina(url) + ' 2x'; img.dataset.retina = '1'; }
    // a missing @2 file should not lose the 1x art
    if (o.retina) img.onerror = function () { if (img.srcset) { img.removeAttribute('srcset'); img.src = url; } else img.remove(); };
    return img;
  }

  // ── card ────────────────────────────────────────────────────────────────
  function mk(tag, cls, parent) { var e = doc.createElement(tag); if (cls) e.className = cls; if (parent) parent.appendChild(e); return e; }
  var ED_RANK = { plain: 0, foil: 1, holo: 2 };

  function card(opts) {
    opts = opts || {};
    ensureTextures();
    var ch = chapter(opts.cat);
    var size = { xs: 1, s: 1, m: 1, l: 1 }[opts.size] ? opts.size : 'm';
    var el = mk('div', 'tcard s-' + size);
    el.style.setProperty('--suit', ch.color);
    el.style.setProperty('--suit-light', ch.light);
    el.style.setProperty('--phase', (-Math.random() * 9).toFixed(2) + 's');
    el.dataset.cat = ch.short;
    if (opts.quiet) el.classList.add('quiet');

    mk('div', 'tc-shadow', el);
    var tilt = mk('div', 'tc-tilt', el);
    var lift = mk('div', 'tc-lift', tilt);
    var wob = mk('div', 'tc-wobble', lift);
    var flip = mk('div', 'tc-flip', wob);
    var face = mk('div', 'tc-face', flip);
    var art = mk('div', 'tc-art', face);
    art.dataset.ch = emblemRule(ch.index ? ch : chapterList[3]);
    var sheen = mk('div', 'tc-sheen', face);
    mk('i', 'tc-leaf', sheen); mk('i', 'tc-band', sheen); mk('i', 'tc-prism', sheen); mk('i', 'tc-glint', sheen);
    mk('div', 'tc-frame', face);
    ['c1', 'c2', 'c3', 'c4'].forEach(function (c) { mk('i', 'tc-corner ' + c, face); });
    var plate = mk('div', 'tc-plate', face);
    var num = mk('span', 'tc-num', plate); num.textContent = ch.numeral;
    var gl = mk('span', 'tc-glyph', plate); gl.textContent = ch.glyph + '︎'; gl.setAttribute('aria-hidden', 'true');
    var banner = mk('div', 'tc-banner', face);
    var nameEl = mk('span', 'tc-name', banner);
    var titleEl = mk('span', 'tc-title', banner);
    var wipe = mk('div', 'tc-wipe', face);
    mk('div', 'tc-flash', face);

    var back = mk('div', 'tc-back', flip);
    var backArt = mk('div', 'tc-back-art', back);
    var backBody = mk('div', 'tc-back-body', back);
    function buildBack(b, locked) {
      backBody.textContent = '';
      el.classList.toggle('has-reading', !!(b && (b.heading || b.text) && !locked));
      if (b && (b.heading || b.text) && !locked) {
        var r = mk('div', 'tc-reading', backBody);
        if (b.heading) { var hh = mk('h4', '', r); hh.textContent = b.heading; }
        if (b.text) { var p = mk('p', '', r); p.textContent = b.text; }
      } else {
        mk('i', 'tc-star t', backBody); mk('i', 'tc-star b', backBody);
        var md = mk('div', 'tc-medal', backBody);
        var sp = mk('span', '', md); sp.textContent = locked ? '?' : '✦';
        if (!locked) { sp.style.fontFamily = 'var(--font-glyph)'; sp.style.fontSize = '2em'; }
      }
    }

    // secret: a card whose name would answer an open puzzle. No name anywhere in the DOM.
    var secret = !!opts.secret;
    var name = secret ? '' : String(opts.name || '');
    nameEl.textContent = name.replace(/\//g, '/​');
    el.__name = name; el.__cat = ch.short;
    if (opts.title) titleEl.textContent = opts.title;
    var locked = !!opts.locked;
    if (locked) el.classList.add('locked');
    // names: 'hover' (the default, or "Always" from the setting), 'show' (the name is the point:
    // a reveal, a result), 'tap' (the lifted card: named on the first tap), 'never'
    var names = opts.names === 'show' || opts.names === 'tap' || opts.names === 'never' ? opts.names : 'hover';
    if (secret || locked) names = 'never';
    el.classList.add('nm-' + names);
    // the banner is drawn, never read twice: the card's own label carries the name
    banner.setAttribute('aria-hidden', 'true');
    if (!opts.interactive) el.setAttribute('role', 'img');
    el.setAttribute('aria-label', locked ? 'Unknown card' : secret ? (ch.index ? ch.numeral + ', ' + ch.short : 'A card') : (name + (opts.title ? ', ' + opts.title : '') + (ch.index ? ' (' + ch.short + ')' : '')));
    buildBack(opts.back, locked);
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

    // Earned marks. mended: a gold kintsugi seam across the art (leaf, not light).
    // sealed: a small red wax seal in the top corner, clear of plate and banner.
    // reversed: the art hangs upside down; every plate stays upright.
    var mendEl = null, sealEl = null;
    el.setMarks = function (m) {
      m = m || {};
      if ('reversed' in m) el.classList.toggle('reversed', !!m.reversed);
      if ('mended' in m) {
        el.classList.toggle('mended', !!m.mended);
        if (m.mended && !mendEl) { mendEl = mendSeam(name || ch.short); face.insertBefore(mendEl, sheen.nextSibling); }
        if (!m.mended && mendEl) { mendEl.remove(); mendEl = null; }
      }
      if ('sealed' in m) {
        el.classList.toggle('sealed', !!m.sealed);
        if (m.sealed && !sealEl) { sealEl = mk('i', 'tc-seal', face); sealEl.setAttribute('aria-hidden', 'true'); mk('b', '', sealEl).textContent = '✦'; }
        if (!m.sealed && sealEl) { sealEl.remove(); sealEl = null; }
      }
      var marks = [el.classList.contains('mended') && 'mended', el.classList.contains('sealed') && 'sealed', el.classList.contains('reversed') && 'reversed'].filter(Boolean);
      if (marks.length && !locked) el.setAttribute('aria-label', el.getAttribute('aria-label').replace(/ \[.*\]$/, '') + ' [' + marks.join(', ') + ']');
      return el;
    };
    el.setMarks({ mended: !!opts.mended, sealed: !!opts.sealed, reversed: !!opts.reversed });

    // Art: an explicit URL wins; otherwise the key is resolved in the chosen
    // style. The style class goes on only when this card has art in it, so a
    // partial set never mixes looks within one card.
    var artKey = opts.artKey || null;
    var explicitArt = opts.art || null;
    var explicitStyle = opts.style || null;
    var settleArt;
    el.__artReady = new Promise(function (r) { settleArt = r; });
    function setFace(url, styleId, snap) {
      if (styleId) el.dataset.style = styleId; else delete el.dataset.style;
      var cur = art.querySelector('img.tc-img:not(.going)');
      if (!url) {
        if (cur) cur.remove();
        el.classList.remove('art-in'); el.style.removeProperty('--art-mask');
        settleArt(false);
        return;
      }
      if (cur && cur.__src === url) return;
      var img = softImg(url, 'tc-img' + (snap ? ' snap' : ''), opts.eager || snap);
      art.appendChild(img);
      img.__ready.then(function (ok) {
        settleArt(ok);
        if (!ok) {
          // a missing file: the card goes back to the plain parchment deck, whole
          if (!art.querySelector('img.tc-img')) { el.classList.remove('art-in'); if (!explicitStyle) delete el.dataset.style; }
          return;
        }
        el.classList.add('art-in');
        el.style.setProperty('--art-mask', 'url("' + url + '")');
        if (cur) { cur.classList.add('going'); setTimeout(function () { cur.remove(); }, snap ? 0 : 500); }
      });
    }
    function setBack(url) {
      var cur = backArt.querySelector('img');
      if (!url) { if (cur) cur.remove(); el.classList.remove('back-art'); return; }
      if (cur && cur.__src === url) return;
      var img = softImg(url, 'tc-img', opts.eager);
      backArt.appendChild(img);
      el.classList.add('back-art');
      img.__ready.then(function (ok) { if (!ok) { if (!backArt.querySelector('img')) el.classList.remove('back-art'); return; } if (cur) cur.remove(); });
    }
    el.__restyle = function (snap) {
      var url = explicitArt || artUrl(artKey);
      setFace(url, explicitStyle || (explicitArt ? ART.id : styleFor(artKey)), snap);
      setBack(opts.noBackArt ? null : opts.backArt || artUrl('extra:card_back'));
      if (artKey && artKey.indexOf('dx:') === 0 && !opts.title) {
        var t = artApi.title(artKey.slice(3));
        titleEl.textContent = t || '';
      }
    };
    el.__restyle(false);
    el.__artNow = function () { return explicitArt || artUrl(artKey); };
    el.setArt = function (url) { explicitArt = url || null; el.__restyle(false); return el; };

    el.flip = function () { return turn(el); };
    el.__parts = { art: art, face: face, flip: flip, lift: lift, tilt: tilt, wipe: wipe, sheen: sheen, back: back, flash: face.querySelector('.tc-flash'), chapter: ch };

    if (opts.interactive) {
      el.classList.add('interactive');
      el.tabIndex = 0;
      el.setAttribute('role', 'button');
      bindTilt(el);
    }
    // the lifted card: the first tap (or Enter) names it; the next turns it
    el.showName = function (on) { el.classList.toggle('name-on', on !== false); tell(el, on !== false, 'tap'); return el; };
    if (io) io.observe(el); else el.classList.add('on');
    if (ro) ro.observe(el);
    return el;
  }

  // A kintsugi seam: one jagged crack across the art, seeded by the card's
  // name so each card's repair is its own and stays the same every time.
  var SVGNS = 'http://www.w3.org/2000/svg';
  var mendId = 0;
  function mendSeam(seedText) {
    var h = 0; for (var i = 0; i < seedText.length; i++) h = (h * 31 + seedText.charCodeAt(i)) | 0;
    var rnd = seeded(Math.abs(h) % 9973 + 1);
    var svg = doc.createElementNS(SVGNS, 'svg');
    svg.setAttribute('class', 'tc-mend');
    svg.setAttribute('viewBox', '0 0 100 140');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true');
    var gid = 'mend' + (++mendId);
    svg.innerHTML = '<defs><linearGradient id="' + gid + '" x1="0" y1="0" x2="1" y2="1">' +
      '<stop offset="0" stop-color="#8f6418"/><stop offset=".3" stop-color="#f6dc86"/><stop offset=".55" stop-color="#b8861f"/>' +
      '<stop offset=".8" stop-color="#f1d273"/><stop offset="1" stop-color="#7d5512"/></linearGradient></defs>';
    // from one edge to another, wandering, with one short branch
    var y0 = 20 + rnd() * 40, y1 = 80 + rnd() * 45, pts = [[0, y0]];
    for (var k = 1; k < 9; k++) {
      var t = k / 9;
      pts.push([t * 100 + (rnd() - 0.5) * 6, y0 + (y1 - y0) * t + (rnd() - 0.5) * 16]);
    }
    pts.push([100, y1]);
    var d = 'M' + pts.map(function (p) { return p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join(' L');
    var b = pts[3 + Math.floor(rnd() * 3)];
    var d2 = 'M' + b[0].toFixed(1) + ' ' + b[1].toFixed(1) + ' l' + (6 + rnd() * 8).toFixed(1) + ' ' + (-10 - rnd() * 12).toFixed(1) + ' l' + (4 + rnd() * 5).toFixed(1) + ' ' + (-4 - rnd() * 6).toFixed(1);
    [[d, 2.6], [d2, 1.8]].forEach(function (s) {
      var under = doc.createElementNS(SVGNS, 'path');
      under.setAttribute('d', s[0]); under.setAttribute('class', 'tc-mend-under');
      under.setAttribute('stroke-width', s[1] + 1.4);
      var seam = doc.createElementNS(SVGNS, 'path');
      seam.setAttribute('d', s[0]); seam.setAttribute('stroke', 'url(#' + gid + ')');
      seam.setAttribute('stroke-width', s[1]);
      seam.setAttribute('class', 'tc-mend-seam');
      svg.appendChild(under); svg.appendChild(seam);
    });
    return svg;
  }

  // A physical turn: the card lifts as it rotates, passes the far side a
  // little and settles back. CSS holds the end state; WAAPI only carries it.
  function turn(el, o) {
    o = o || {};
    if (el.classList.contains('locked')) return Promise.resolve(el);
    var p = el.__parts;
    var toDown = o.down != null ? !!o.down : !el.classList.contains('is-down');
    if (toDown === el.classList.contains('is-down')) return Promise.resolve(el);
    if (!o.silent) sfx('flip');
    if (!moving()) {
      el.classList.toggle('is-down', toDown);
      el.dispatchEvent(new CustomEvent('tc-turn', { detail: { down: toDown } }));
      return Promise.resolve(el);
    }
    var a0 = toDown ? 0 : 180, a1 = toDown ? 180 : 0;
    var sp = o.slow ? { easing: EASE_IN_OUT, duration: o.slow } : SPRING.flip;
    p.flip.style.transition = 'none';
    el.classList.toggle('is-down', toDown);
    el.dispatchEvent(new CustomEvent('tc-turn', { detail: { down: toDown } }));
    var shadow = el.querySelector('.tc-shadow');
    var up = o.slow ? 0.10 : 0.06;
    anim(p.lift, [
      { transform: 'none' },
      { transform: 'translateY(-' + (up * 70).toFixed(1) + '%) scale(' + (1 + up) + ')', offset: 0.42 },
      { transform: 'none' }
    ], { duration: Math.min(sp.duration, o.slow ? o.slow : 620), easing: EASE_OUT });
    if (shadow) anim(shadow, [
      { opacity: 0 , transform: 'none' },
      { opacity: 0.75, transform: 'translateY(9%) scale(1.08)', offset: 0.42 },
      { opacity: 0, transform: 'none' }
    ], { duration: Math.min(sp.duration, o.slow ? o.slow : 620), easing: EASE_OUT });
    return anim(p.flip, [{ transform: 'rotateY(' + a0 + 'deg)' }, { transform: 'rotateY(' + a1 + 'deg)' }], { duration: sp.duration, easing: sp.easing })
      .then(function () { p.flip.style.transition = ''; return el; });
  }

  function bindTilt(el) {
    var raf = 0, lx = 0, ly = 0;
    function apply() {
      raf = 0;
      if (!moving() || el.classList.contains('is-down')) return;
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

  // The card material. One program, four inks:
  //   uStyle 0 procedural parchment, 1 night linocut (gold leaf on the lines),
  //   2 risograph (a halftoned metallic third ink, a hair off-register),
  //   3 pastel (pearl lifting out of the lights), 4 classic (gilt on the yellows).
  // uHolo adds the one rainbow in the game: a fine-grained diffraction masked
  // by the art's luminance, plus a sparkle layer that sits above the art and
  // moves the other way, so the card has depth. uSweep >= 0 drives one pass of
  // light across the card (reveal and upgrade); otherwise the light follows uLight.
  var FOIL_FRAG = PREC + [
    'varying vec2 vUv;',
    'uniform sampler2D uTex; uniform float uTime; uniform float uStrength; uniform vec2 uLight;',
    'uniform float uHolo; uniform vec4 uCover; uniform float uStyle; uniform float uGround; uniform float uSweep; uniform float uDepth;',
    NOISE_GLSL,
    'vec3 spectrum(float t){ return 0.5+0.5*cos(6.28318*(t+vec3(0.0,0.33,0.67))); }',
    'vec3 screenB(vec3 a, vec3 b){ return 1.0-(1.0-a)*(1.0-b); }',
    'vec3 tex(vec2 u){ return texture2D(uTex, clamp(u,0.0,1.0)*uCover.xy+uCover.zw).rgb; }',
    'void main(){',
    '  vec2 uv = vec2(vUv.x, 1.0-vUv.y);',
    '  vec2 au = (uv-0.5)*(1.0-0.035*uDepth)+0.5 - uLight*0.012*uDepth;',
    '  vec3 base = tex(au);',
    '  float lum = dot(base, vec3(0.299,0.587,0.114));',
    '  vec2 dir = normalize(vec2(0.82,0.57));',
    '  float along = dot(uv-0.5, dir);',
    '  float centre = uSweep >= 0.0 ? mix(-1.0, 1.0, uSweep) : (-uLight.x*0.42 + uLight.y*0.30);',
    '  float w = (uStyle > 2.5 && uStyle < 3.5) ? 0.30 : 0.15;',
    '  float spec = exp(-pow((along-centre)/w, 2.0));',
    '  float fine = vnoise(uv*vec2(120.0,170.0));',
    '  float crinkle = vnoise(uv*vec2(16.0,23.0)+3.1);',
    '  vec3 col = base;',
    '  if (uStyle < 0.5) {',
    '    float m = smoothstep(0.15,0.95,lum);',
    '    col = base + vec3(1.0,0.86,0.52)*spec*uStrength*(0.35+m*0.85)*0.8;',
    '  } else if (uStyle < 1.5) {',
    '    float warm = smoothstep(-0.02, 0.12, base.r - base.b);',
    '    float m = smoothstep(0.30,0.72,lum) * (0.30 + 0.70*warm);',
    '    vec3 leaf = mix(vec3(0.46,0.30,0.07), vec3(1.0,0.86,0.50), 0.30 + 0.50*crinkle + 0.20*fine);',
    '    vec3 lit = leaf*(0.80 + 1.45*spec) + vec3(1.0,0.97,0.86)*pow(spec,6.0)*0.55;',
    '    col = mix(base, lit, m*0.92*uStrength);',
    '    float star = smoothstep(0.78,0.95,lum)*(1.0-warm);',
    '    col += vec3(1.0,0.95,0.82)*star*spec*0.55*uStrength;',
    '  } else if (uStyle < 2.5) {',
    '    vec3 b2 = tex(au+vec2(0.005,-0.004));',
    '    float ink = 1.0 - smoothstep(0.50,0.84,dot(b2,vec3(0.299,0.587,0.114)));',
    '    vec2 cell = mat2(0.966,0.259,-0.259,0.966)*(uv*vec2(58.0,83.0));',
    '    float dotr = length(fract(cell)-0.5);',
    '    float rad = 0.12 + 0.30*sqrt(ink);',
    '    float dots = 1.0 - smoothstep(rad-0.05, rad+0.02, dotr);',
    '    vec3 metal = mix(vec3(0.58,0.52,0.38), vec3(0.99,0.93,0.76), 0.25+0.75*spec);',
    '    float m = dots*ink;',
    '    col = mix(base, metal, m*0.62*uStrength);',
    '    col += vec3(1.0,0.96,0.84)*pow(spec,3.0)*m*0.30*uStrength;',
    '  } else if (uStyle < 3.5) {',
    '    float m = smoothstep(0.20,0.70,lum);',
    '    float shift = sin(along*8.0 + uLight.x*2.2 + crinkle*2.5)*0.5+0.5;',
    '    vec3 pearl = mix(vec3(1.0,0.95,0.90), vec3(0.88,0.94,1.0), shift);',
    '    col = screenB(base, pearl*(0.12 + 0.55*spec)*m*uStrength);',
    '  } else {',
    '    float yellow = smoothstep(0.10, 0.32, min(base.r, base.g) - base.b);',
    '    float m = clamp(yellow + 0.20*smoothstep(0.80,0.96,lum), 0.0, 1.0);',
    '    vec3 gilt = mix(vec3(0.70,0.50,0.12), vec3(1.0,0.90,0.56), 0.35+0.65*crinkle);',
    '    col = mix(base, gilt*(0.88+1.25*spec), m*0.62*uStrength);',
    '  }',
    '  if (uHolo > 0.0) {',
    '    float grain = hash21(floor(uv*vec2(230.0,330.0)));',
    '    float hue = along*4.2 + uv.y*0.8 + uLight.x*1.1 - uLight.y*0.7 + grain*0.12 + crinkle*0.35 + uTime*0.015;',
    '    vec3 rb = spectrum(hue);',
    '    rb = mix(vec3(dot(rb,vec3(0.3333))), rb, 0.85);',
    '    float grating = 0.70 + 0.30*sin(along*240.0 + grain*2.5);',
    '    float hm = mix(0.05 + 0.95*smoothstep(0.18,0.70,lum), 0.20 + 0.65*(1.0-smoothstep(0.45,0.95,lum)), uGround);',
    '    float amt = (0.30 + 0.80*spec) * grating * (0.75 + 0.40*grain) * hm * uHolo * uStrength;',
    '    vec3 lit = mix(screenB(col, rb*0.85), col*mix(vec3(1.0), rb*1.7, 0.55), uGround);',
    '    col = mix(col, lit, clamp(amt,0.0,1.0));',
    '    vec2 su = uv + uLight*0.022*uDepth;',
    '    vec2 g = su*vec2(24.0,34.0);',
    '    vec2 id = floor(g); vec2 f = fract(g)-0.5;',
    '    float r = hash21(id);',
    '    vec2 p = vec2(hash21(id+7.1), hash21(id+3.7))-0.5;',
    '    float d = length(f - p*0.6);',
    '    float tw = pow(max(0.0, cos(r*40.0 + uLight.x*6.0 + uLight.y*5.0 + uTime*0.7)), 22.0);',
    '    float sp = smoothstep(0.09, 0.0, d) * tw * step(0.52, r);',
    '    col += mix(vec3(1.0,0.95,0.86), spectrum(r*3.0+hue), 0.35) * sp * 0.85 * uHolo * uStrength;',
    '  }',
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
    if (bg.tw < 1) {
      bg.tw = Math.min(1, bg.tw + dt / 1.4);
      var k = bg.tw < 0.5 ? 2 * bg.tw * bg.tw : 1 - Math.pow(-2 * bg.tw + 2, 2) / 2;
      ['a', 'b', 'c'].forEach(function (key) { for (var j = 0; j < 3; j++) bg.cur[key][j] = bg.from[key][j] + (bg.to[key][j] - bg.from[key][j]) * k; });
      bg.cur.i = bg.from.i + (bg.to.i - bg.from.i) * k;
      bg.cur.s = bg.from.s + (bg.to.s - bg.from.s) * k;
    }
    if (moving()) bg.time = (bg.time + dt * bg.cur.s) % 3600;
    bgDraw();
    frameTimes.push(dt);
    if (frameTimes.length >= 45) {
      var avg = frameTimes.reduce(function (s, v) { return s + v; }, 0) / frameTimes.length;
      frameTimes.length = 0;
      if (avg > 0.05 && bg.scale > 0.26) { bg.scale = Math.max(0.25, bg.scale - 0.1); bgResize(); }
    }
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
    if (!el || !el.animate) return Promise.resolve(el);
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

  // Cards land with weight: a spring with a little overshoot, a shadow that
  // starts wide and soft (the card is in the air) and tightens as it lands.
  function deal(elements, o) {
    o = o || {};
    var stagger = o.stagger == null ? 70 : o.stagger;
    var from = o.from || 'below';
    var list = Array.prototype.slice.call(elements || []);
    if (!moving()) { list.forEach(function (e) { e.style.opacity = ''; }); return Promise.resolve(list); }
    var off = { below: [0, 46, -5], above: [0, -46, 5], left: [-60, 10, -8], right: [60, 10, 8] }[from] || [0, 46, -5];
    var sp = SPRING.deal;
    var ps = list.map(function (el, i) {
      var delay = i * stagger;
      if (!o.silent && (!o.sounds || i < o.sounds)) setTimeout(function () { sfx('deal'); }, delay);
      var j = ((i * 37) % 7 - 3) * 0.6;
      var target = el.classList && el.classList.contains('tcard') ? el : el.querySelector && el.querySelector('.tcard');
      var sh = target && target.querySelector('.tc-shadow');
      if (sh) anim(sh, [{ opacity: 0.65, transform: 'translateY(16%) scale(1.12)' }, { opacity: 0, transform: 'none' }], { duration: sp.duration, delay: delay, easing: sp.easing, fill: 'backwards' });
      return Promise.all([
        anim(el, [{ opacity: 0 }, { opacity: 1 }], { duration: 160, delay: delay, easing: 'ease-out', fill: 'backwards' }),
        anim(el, [
          { transform: 'translate(' + off[0] + 'px,' + off[1] + 'px) rotate(' + (off[2] + j) + 'deg) scale(.94)' },
          { transform: 'none' }
        ], { duration: sp.duration, delay: delay, easing: sp.easing, fill: 'backwards' })
      ]);
    });
    return Promise.all(ps).then(function () { return list; });
  }

  // Deal a container's cards in the first time it scrolls into view. Before
  // that its cards are held invisible (class pre-deal) so nothing flashes.
  var dealIO = null;
  function dealWhenSeen(container, o) {
    if (!moving() || !('IntersectionObserver' in window)) return;
    container.classList.add('pre-deal');
    if (!dealIO) {
      dealIO = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
          if (!e.isIntersecting) return;
          dealIO.unobserve(e.target);
          var c = e.target, oo = c.__dealOpts || {};
          var kids = Array.prototype.slice.call(c.children);
          deal(kids, oo);
          c.classList.remove('pre-deal');
        });
      }, { rootMargin: '0px 0px -10% 0px' });
    }
    container.__dealOpts = o || {};
    dealIO.observe(container);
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

  // One fine gold ring. Kept for holo and for upgrades into holo only.
  function burst(el, o) {
    o = o || {};
    var c = centreOf(el);
    var base = Math.max(40, Math.min(c.w || 60, c.h || 60));
    if (!moving()) return Promise.resolve();
    var rings = o.single ? [0] : [0, 110];
    var ps = rings.map(function (delay, i) {
      var ring = mk('div', 'fx-ring', doc.body);
      ring.style.left = c.x + 'px'; ring.style.top = c.y + 'px';
      ring.style.width = ring.style.height = base + 'px';
      if (i || o.fine) ring.style.borderWidth = '1.5px';
      return anim(ring, [
        { transform: 'translate(-50%,-50%) scale(.6)', opacity: 0.9 },
        { transform: 'translate(-50%,-50%) scale(' + (i ? 2.6 : 2.1) + ')', opacity: 0 }
      ], { duration: o.slow ? 1100 : 620, delay: delay, easing: EASE_OUT, fill: 'backwards' }).then(function () { ring.remove(); });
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

  // Lamp-lit dust rising: kept for callers that ask for it by name.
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

  // Gold motes: a dozen specks drifting up off a holo card. Holo only.
  function motes(target) {
    if (!moving()) return Promise.resolve();
    var c = centreOf(target), ps = [];
    var n = 14;
    for (var i = 0; i < n; i++) {
      var e = mk('div', 'fx-mote', doc.body);
      var side = i % 2 ? 1 : -1;
      var x = c.x + side * (c.w * (0.30 + Math.random() * 0.3)), y = c.y + (Math.random() - 0.2) * c.h * 0.6;
      var s = 2 + Math.random() * 2.5;
      e.style.left = x + 'px'; e.style.top = y + 'px';
      e.style.width = e.style.height = s + 'px';
      var dy = -(60 + Math.random() * 110), sway = side * (6 + Math.random() * 22);
      ps.push(anim(e, [
        { transform: 'translate(0,0)', opacity: 0 },
        { transform: 'translate(' + sway * 0.3 + 'px,' + dy * 0.25 + 'px)', opacity: 0.95, offset: 0.2 },
        { transform: 'translate(' + sway + 'px,' + dy + 'px)', opacity: 0 }
      ], { duration: 1700 + Math.random() * 1100, delay: 80 + Math.random() * 600, easing: 'cubic-bezier(.2,.6,.4,1)', fill: 'backwards' }).then((function (el) { return function () { el.remove(); }; })(e)));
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

  // ── light: pointer, device tilt, or a slow drift when there is neither ──
  var light = { x: 0, y: 0, src: 'drift', last: 0, tiltOn: false, tiltAsked: false, listeners: 0 };
  function tiltNeedsPermission() {
    return typeof window.DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function' && !light.tiltOn;
  }
  function onOrient(e) {
    if (e.gamma == null) return;
    light.tiltOn = true;
    light.x = Math.max(-1, Math.min(1, e.gamma / 28));
    light.y = Math.max(-1, Math.min(1, ((e.beta || 45) - 45) / 28));
    light.src = 'tilt'; light.last = performance.now();
  }
  function listenTilt(on) {
    light.listeners += on ? 1 : -1;
    if (light.listeners === 1 && on) addEventListener('deviceorientation', onOrient);
    if (light.listeners <= 0) { light.listeners = 0; removeEventListener('deviceorientation', onOrient); }
  }
  // Must be called from a tap. iOS asks once; elsewhere it resolves at once.
  function requestTilt() {
    light.tiltAsked = true;
    if (!tiltNeedsPermission()) return Promise.resolve(true);
    return DeviceOrientationEvent.requestPermission().then(function (s) { return s === 'granted'; }, function () { return false; });
  }
  function lightAt(now) {
    if (now - light.last > 1600) {
      // nobody is steering: let the lamp drift slowly round the card
      var t = now / 1000;
      return [Math.sin(t * 0.33) * 0.55, Math.cos(t * 0.23) * 0.35];
    }
    return [light.x, light.y];
  }
  function pointerLight(e, el) {
    var r = el.getBoundingClientRect();
    light.x = Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / (r.width * 0.75)));
    light.y = Math.max(-1, Math.min(1, (e.clientY - (r.top + r.height / 2)) / (r.height * 0.75)));
    light.src = 'pointer'; light.last = performance.now();
  }

  // ── the shared foil context ─────────────────────────────────────────────
  var STYLE_NUM = { linocut: 1, riso: 2, pastel: 3, rws: 4 };
  var foil = { canvas: null, gl: null, p: null, tex: null, raf: 0, active: false, angle: [0, 0], strength: 0, strengthTo: 0, holo: 0, time: 0, last: 0, cover: [1, 1, 0, 0], style: 0, ground: 1, sweep: -1, sweepT: 0, sweepDur: 0, host: null };
  function foilInit() {
    if (foil.gl) return true;
    if (glStatus.foil.indexOf('error') === 0 || glStatus.foil === 'unavailable') return false;
    var c = doc.createElement('canvas');
    c.className = 'fx-foil-gl';
    var gl = null;
    try { gl = c.getContext('webgl', { antialias: false, alpha: false, premultipliedAlpha: false, depth: false, powerPreference: 'low-power' }); } catch (e) { gl = null; }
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
      c.addEventListener('webglcontextlost', function (e) { e.preventDefault(); logErr('foil', 'context lost'); foilDetach(); foil.gl = null; glStatus.foil = 'error: context lost'; });
      doc.addEventListener('visibilitychange', function () { if (doc.hidden) { if (foil.raf) cancelAnimationFrame(foil.raf); foil.raf = 0; } else if (foil.active && !foil.raf) { foil.last = 0; foil.raf = requestAnimationFrame(foilFrame); } });
      glStatus.foil = 'ok';
      return true;
    } catch (e) {
      logErr('foil', e.message);
      glStatus.foil = 'error: ' + e.message;
      return false;
    }
  }
  // Put the foil canvas over a card's art. The card's own CSS sheen steps aside
  // while it is there. Returns false (CSS stays) if GL is unavailable.
  function foilAttach(cardEl, o) {
    o = o || {};
    var p = cardEl.__parts;
    if (!p || cardEl.edition === 'plain' || cardEl.classList.contains('is-down') && !o.evenDown) return false;
    if (!foilInit()) return false;
    foilDetach();
    var gl = foil.gl, container = p.art;
    var img = container.querySelector('img.tc-img.in:not(.going)');
    var source = img && img.complete && img.naturalWidth ? img : paintEmblem(p.chapter.index ? p.chapter : chapterList[3]);
    var r = { width: container.offsetWidth || 1, height: container.offsetHeight || 1 };
    var dpr = Math.min(1.5, window.devicePixelRatio || 1);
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
    if (srcA > boxA) { var sx = boxA / srcA; foil.cover = [sx, 1, (1 - sx) / 2, 0]; }
    else { var sy = srcA / boxA; foil.cover = [1, sy, 0, (1 - sy) / 2]; }
    foil.canvas.width = w; foil.canvas.height = h;
    container.appendChild(foil.canvas);
    var styled = source.tagName === 'IMG' && cardEl.dataset.style;
    foil.style = styled ? (STYLE_NUM[cardEl.dataset.style] || 1) : 0;
    var meta = styled ? styleMeta(cardEl.dataset.style) : null;
    foil.ground = !styled ? 1 : (meta ? (meta.ground === 'light' ? 1 : 0) : (foil.style === 2 || foil.style === 4 ? 1 : 0));
    foil.holo = cardEl.edition === 'holo' ? 1 : 0;
    foil.strength = o.instant ? 1 : 0;
    foil.strengthTo = 1;
    foil.sweep = -1;
    foil.host = cardEl;
    foil.active = true;
    foil.last = 0;
    cardEl.classList.add('gl-foil');
    if (o.sweep) sweep(o.sweep);
    if (!foil.raf) foil.raf = requestAnimationFrame(foilFrame);
    return true;
  }
  function sweep(ms) { foil.sweepT = 0; foil.sweepDur = ms || 1000; foil.sweep = 0; }
  function foilFrame(now) {
    foil.raf = 0;
    if (!foil.active || !foil.gl || doc.hidden) return;
    var dt = foil.last ? Math.min(0.1, (now - foil.last) / 1000) : 0.016;
    foil.last = now;
    var live = moving();
    if (live) foil.time += dt;
    foil.strength += (foil.strengthTo - foil.strength) * (live ? Math.min(1, dt * 5) : 1);
    var target = live ? lightAt(now) : [-0.35, -0.2];
    var k = light.src === 'drift' ? 0.06 : 0.2;
    foil.angle[0] += (target[0] - foil.angle[0]) * (live ? k : 1);
    foil.angle[1] += (target[1] - foil.angle[1]) * (live ? k : 1);
    if (foil.sweep >= 0) {
      foil.sweepT += dt * 1000;
      var s = Math.min(1, foil.sweepT / foil.sweepDur);
      foil.sweep = s < 1 ? s * s * (3 - 2 * s) : -1;
      if (!live) foil.sweep = -1;
    }
    if (foil.host) {
      // the CSS tilt follows the same light, so frame and art agree
      foil.host.style.setProperty('--ry', (foil.angle[0] * 9).toFixed(2) + 'deg');
      foil.host.style.setProperty('--rx', (-foil.angle[1] * 7).toFixed(2) + 'deg');
    }
    var gl = foil.gl, u = foil.p.u;
    gl.viewport(0, 0, foil.canvas.width, foil.canvas.height);
    gl.useProgram(foil.p.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, foil.tex);
    gl.uniform1i(u.uTex, 0);
    gl.uniform1f(u.uTime, foil.time);
    gl.uniform1f(u.uStrength, foil.strength);
    gl.uniform2f(u.uLight, foil.angle[0], foil.angle[1]);
    gl.uniform1f(u.uHolo, foil.holo);
    gl.uniform4fv(u.uCover, foil.cover);
    gl.uniform1f(u.uStyle, foil.style);
    gl.uniform1f(u.uGround, foil.ground);
    gl.uniform1f(u.uSweep, foil.sweep);
    gl.uniform1f(u.uDepth, live ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // with motion off one settled frame is enough
    if (live || foil.sweep >= 0 || Math.abs(foil.strengthTo - foil.strength) > 0.01) foil.raf = requestAnimationFrame(foilFrame);
  }
  function foilDetach(cardEl) {
    if (cardEl && foil.host !== cardEl) return;
    foil.active = false;
    if (foil.raf) cancelAnimationFrame(foil.raf);
    foil.raf = 0;
    if (foil.host) { foil.host.classList.remove('gl-foil'); }
    foil.host = null;
    if (foil.canvas && foil.canvas.parentNode) foil.canvas.remove();
  }

  // ── reveal: the signature moment, scaled by rarity ──────────────────────
  // tiers: plain (dealt, turned, settles, a soft knock), foil (a held beat,
  // light sweeps the leaf once, a warm bell), holo (the room dims further, the
  // card rises and turns slowly through its rainbow, one ring, gold motes, a
  // chord). 'upgrade' turns an owned card into its new edition; 'return' is a
  // card already held at this edition: shown quietly, no ceremony.
  var revealOpen = null;
  function reveal(cardOpts, o) {
    o = o || {};
    if (revealOpen) revealOpen.dismiss(true);
    var opts = {};
    for (var k in cardOpts) opts[k] = cardOpts[k];
    var to = opts.edition === 'foil' || opts.edition === 'holo' ? opts.edition : 'plain';
    var from = o.from && ED_RANK[o.from] != null && ED_RANK[o.from] < ED_RANK[to] ? o.from : null;
    var tier = from ? 'upgrade' : o.quiet ? 'return' : to;
    opts.size = 'l';
    opts.faceDown = tier !== 'upgrade';
    opts.interactive = false;
    opts.eager = true;
    if (opts.names !== 'never') opts.names = 'show';   // she has just named it
    if (from) opts.edition = from;
    var wasLocked = !!opts.locked;
    var ov = mk('div', 'fx-reveal t-' + tier, doc.body);
    ov.setAttribute('role', 'dialog');
    ov.setAttribute('aria-modal', 'true');
    ov.setAttribute('aria-label', o.caption || opts.name || 'Card');
    var lamp = mk('div', 'fx-reveal-lamp', ov);
    lamp.setAttribute('aria-hidden', 'true');
    var c = card(opts);
    ov.appendChild(c);
    var cap = null;
    if (o.caption || o.sub) {
      cap = mk('div', 'fx-reveal-cap plate', ov);
      if (o.caption) { var hh = mk('p', 'cap', cap); hh.textContent = o.caption; }
      if (o.sub) { var s = mk('p', 'sub', cap); s.textContent = o.sub; }
    }
    var hint = mk('div', 'fx-reveal-hint', ov);
    hint.textContent = 'Tap to continue';

    function onMove(e) { if (e.pointerType === 'mouse' || e.buttons) pointerLight(e, c); }
    ov.addEventListener('pointermove', onMove);
    listenTilt(true);

    var ready = false, closed = false, resolveFn;
    var p = new Promise(function (res) { resolveFn = res; });
    function dismiss(now) {
      if (closed) return;
      closed = true;
      if (revealOpen && revealOpen.el === ov) revealOpen = null;
      listenTilt(false);
      doc.removeEventListener('keydown', onKey, true);
      if (!now) sfx('tap');
      var out = now ? Promise.resolve() : leave(ov);
      out.then(function () { foilDetach(c); ov.remove(); resolveFn(); });
    }
    function onKey(e) { if (ready && (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); dismiss(); } }
    ov.addEventListener('click', function () { if (ready) dismiss(); });
    doc.addEventListener('keydown', onKey, true);
    revealOpen = { el: ov, dismiss: dismiss };
    function setReady() { if (ready) return; ready = true; ov.classList.add('ready'); }
    function showCap() {
      // a name too long for the card at her text size is said under it instead
      fitName(c);
      if (c.__name && !c.classList.contains('nm-fit')) {
        if (!cap) { cap = mk('div', 'fx-reveal-cap plate', ov); ov.insertBefore(cap, hint); }
        var nm = mk('p', 'nm'); nm.textContent = c.__name; cap.insertBefore(nm, cap.firstChild);
      }
      if (cap) cap.classList.add('shown');
    }
    var artWait = Promise.race([c.__artReady, wait(1400)]);

    var still = !moving();
    if (still) {
      // No motion: the finished card, its material, its caption, its sound.
      artWait.then(function () {
        if (from) c.setEdition(to);
        if (!wasLocked) c.classList.remove('is-down');
        ov.classList.add('lit');
        if (tier !== 'return') foilAttach(c, { instant: true });
        showCap(); setReady();
      });
      sfx({ plain: 'knock', foil: 'bell', holo: 'chord', upgrade: to === 'holo' ? 'prism' : 'leaf', 'return': 'knock' }[tier]);
      return p;
    }

    anim(ov, [{ opacity: 0 }, { opacity: 1 }], { duration: { plain: 220, 'return': 220, foil: 320, holo: 520, upgrade: 260 }[tier], easing: 'ease-out' });
    setTimeout(setReady, tier === 'holo' ? 4200 : 2600);   // dismissable even if a timeline stalls

    var sp = SPRING.deal;
    function dealIn(dist) {
      sfx('deal');
      var sh = c.querySelector('.tc-shadow');
      if (sh) anim(sh, [{ opacity: 0.7, transform: 'translateY(18%) scale(1.15)' }, { opacity: 0, transform: 'none' }], { duration: sp.duration, easing: sp.easing, fill: 'backwards' });
      return anim(c, [
        { transform: 'translateY(' + dist + 'vh) rotate(-7deg) scale(.82)', opacity: 0 },
        { transform: 'translateY(' + (dist * 0.25).toFixed(1) + 'vh) rotate(-2deg) scale(.95)', opacity: 1, offset: 0.25 },
        { transform: 'none', opacity: 1 }
      ], { duration: sp.duration + 120, easing: sp.easing, fill: 'backwards' });
    }
    function settle() {
      c.classList.remove('lifted', 'risen');
      return wait(SPRING.lift.duration * 0.5);
    }

    if (tier === 'plain' || tier === 'return') {
      dealIn(50).then(function () { return Promise.all([artWait, wait(140)]); })
        .then(function () { return wasLocked ? null : turn(c, { silent: false }); })
        .then(function () { sfx('knock'); ov.classList.add('lit'); showCap(); setReady(); });
      return p;
    }

    if (tier === 'foil') {
      dealIn(50).then(function () {
        // the held beat: the card comes up off the felt under the lamp
        c.classList.add('lifted'); sfx('lift');
        ov.classList.add('lit');
        return Promise.all([artWait, wait(520)]);
      }).then(function () {
        var t = turn(c);
        setTimeout(function () { foilAttach(c, { sweep: 1100 }); }, 160);
        return t;
      }).then(function () {
        sfx('bell');
        return settle();
      }).then(function () { showCap(); setReady(); });
      return p;
    }

    if (tier === 'holo') {
      ov.classList.add('dim');
      dealIn(56).then(function () {
        c.classList.add('risen'); sfx('lift');
        ov.classList.add('lit');
        return Promise.all([artWait, wait(720)]);
      }).then(function () {
        // the face is live while it turns, so the rainbow is seen turning
        var t = turn(c, { slow: 1350 });
        setTimeout(function () { foilAttach(c, { sweep: 1700 }); }, 120);
        setTimeout(function () { sfx('chord'); }, 520);
        return t;
      }).then(function () {
        burst(c, { single: true, fine: true, slow: true });
        motes(c);
        return wait(650);
      }).then(function () {
        c.classList.remove('risen'); c.classList.add('lifted');
        return wait(380);
      }).then(function () { showCap(); setReady(); });
      return p;
    }

    // upgrade: the owned card, face up, becomes its new edition
    anim(c, [{ transform: 'translateY(4vh) scale(.94)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: SPRING.lift.duration, easing: SPRING.lift.easing, fill: 'backwards' });
    Promise.all([artWait, wait(SPRING.lift.duration * 0.6 + 380)]).then(function () {
      c.classList.add('lifted');
      ov.classList.add('lit');
      sfx(to === 'holo' ? 'prism' : 'leaf');
      var w = c.__parts.wipe;
      w.className = 'tc-wipe to-' + to;
      return anim(w, [
        { clipPath: 'inset(0 100% 0 0)', opacity: 1 },
        { clipPath: 'inset(0 0% 0 0)', opacity: 1, offset: 0.7 },
        { clipPath: 'inset(0 0% 0 0)', opacity: 1 }
      ], { duration: 640, easing: EASE_IN_OUT, fill: 'forwards' });
    }).then(function () {
      c.setEdition(to);
      foilAttach(c, { sweep: 1000 });
      var w = c.__parts.wipe;
      return anim(w, [{ opacity: 1 }, { opacity: 0 }], { duration: 420, easing: 'ease-out', fill: 'forwards' });
    }).then(function () {
      if (to === 'holo') burst(c, { single: true, fine: true });
      return settle();
    }).then(function () { showCap(); setReady(); });
    return p;
  }

  // ── lift a card out of a grid to read it ────────────────────────────────
  // The grid card's twin rises from where it sat to the centre, can be turned
  // to its reverse, and is sent home when dismissed.
  var liftOpen = null;
  function liftCard(cardOpts, src, o) {
    o = o || {};
    if (liftOpen) liftOpen.close(true);
    var opts = {};
    for (var k in cardOpts) opts[k] = cardOpts[k];
    opts.size = 'l'; opts.interactive = false; opts.eager = true; opts.faceDown = false;
    // Art first: she can guess before she looks. "Always" skips the guess.
    var guessing = settings.cardNames !== 'always' && !opts.locked && !!opts.name;
    opts.names = guessing ? 'tap' : 'show';
    var named = !guessing;
    var ov = mk('div', 'fx-lift', doc.body);
    ov.setAttribute('role', 'dialog');
    ov.setAttribute('aria-modal', 'true');
    ov.setAttribute('aria-label', o.label || opts.name || 'Card');
    var stage = mk('div', 'fx-lift-stage', ov);
    var c = card(opts);
    c.tabIndex = 0;
    c.setAttribute('role', 'button');
    stage.appendChild(c);
    // the name, when it is too long for the card at her text size
    var nameCap = nameLine(ov, { cls: 'fx-lift-name' });
    ov.appendChild(nameCap);
    var turnHint = o.hint || 'Tap the card to turn it.';
    var hint = mk('p', 'fx-lift-hint', ov);
    hint.textContent = guessing ? 'Tap the card.' : turnHint;
    function nameIt() {
      named = true;
      c.showName(true);
      hint.textContent = turnHint;
      if (!c.classList.contains('nm-fit')) nameCap.set(c.__name);
      sfx('tap');
    }
    function act() { if (!named) nameIt(); else turn(c); }
    // optional lines under the hint: what the card's marks mean
    (o.notes || []).forEach(function (t) { var n = mk('p', 'fx-lift-note', ov); n.textContent = t; ov.insertBefore(n, hint); });
    var row = mk('div', 'fx-lift-row', ov);
    var tiltBtn = null;
    var closeBtn = mk('button', 'btn ghost', row);
    // Offer tilt only where the sensor needs asking (iOS) and has not already
    // spoken: if orientation events arrive on their own, no button.
    if (opts.edition && opts.edition !== 'plain' && moving() && !light.tiltAsked) {
      setTimeout(function () {
        if (closed || !tiltNeedsPermission() || light.tiltOn) return;
        tiltBtn = doc.createElement('button');
        tiltBtn.className = 'btn ghost small';
        tiltBtn.type = 'button';
        tiltBtn.textContent = 'Tilt to catch the light';
        tiltBtn.onclick = function (e) { e.stopPropagation(); requestTilt().then(function (ok) { tiltBtn.remove(); if (!ok) toast('Tilt is off; drag across the card instead.'); }); };
        row.insertBefore(tiltBtn, closeBtn);
        enter(tiltBtn);
      }, 900);
    }
    closeBtn.type = 'button';
    closeBtn.textContent = 'Close';

    var srcRect = src && src.getBoundingClientRect ? src.getBoundingClientRect() : null;
    function fromTransform() {
      if (!srcRect || !srcRect.width) return null;
      var r = c.getBoundingClientRect();
      if (!r.width) return null;
      var s = srcRect.width / r.width;
      var dx = (srcRect.left + srcRect.width / 2) - (r.left + r.width / 2);
      var dy = (srcRect.top + srcRect.height / 2) - (r.top + r.height / 2);
      return 'translate(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px) scale(' + s.toFixed(4) + ')';
    }

    function onMove(e) { if (e.pointerType === 'mouse' || e.buttons) pointerLight(e, c); }
    ov.addEventListener('pointermove', onMove);
    listenTilt(true);
    c.addEventListener('tc-turn', function (e) {
      if (e.detail.down) { foilDetach(c); c.style.setProperty('--rx', '0deg'); c.style.setProperty('--ry', '0deg'); }
      else setTimeout(function () { if (!c.classList.contains('is-down') && liftOpen && liftOpen.el === ov) foilAttach(c); }, moving() ? 260 : 0);
    });
    c.addEventListener('click', function (e) { e.stopPropagation(); act(); });
    c.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); } });

    var closed = false;
    function close(now) {
      if (closed) return;
      closed = true;
      if (liftOpen && liftOpen.el === ov) liftOpen = null;
      listenTilt(false);
      doc.removeEventListener('keydown', onKey, true);
      foilDetach(c);
      var home = null;
      if (!now && moving() && src && src.isConnected) {
        var r = src.getBoundingClientRect();
        if (r.bottom > 0 && r.top < innerHeight) { srcRect = r; home = fromTransform(); }
      }
      var done = function () {
        ov.remove();
        if (src) { src.style.visibility = ''; if (moving() && home) { sfx('knock'); anim(src, [{ transform: 'scale(1.04)' }, { transform: 'none' }], { duration: SPRING.home.duration, easing: SPRING.home.easing }); } }
        if (o.onClose) o.onClose();
      };
      if (now || !moving()) { done(); return; }
      if (c.classList.contains('is-down')) turn(c, { silent: true });
      c.classList.remove('lifted');
      anim(ov, [{ backgroundColor: getComputedStyle(ov).backgroundColor }, { backgroundColor: 'rgba(7,5,4,0)' }], { duration: 320, easing: 'ease-in', fill: 'forwards' });
      [hint, row].forEach(function (x) { anim(x, [{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: 'forwards' }); });
      if (home) {
        anim(c, [{ transform: 'none' }, { transform: home }], { duration: 380, easing: 'cubic-bezier(.5,0,.3,1)', fill: 'forwards' }).then(done);
      } else {
        leave(ov).then(done);
      }
    }
    function onKey(e) { if (e.key === 'Escape') { e.preventDefault(); close(); } }
    doc.addEventListener('keydown', onKey, true);
    closeBtn.onclick = function (e) { e.stopPropagation(); sfx('tap'); close(); };
    ov.addEventListener('click', function (e) { if (e.target === ov || e.target === stage) close(); });
    liftOpen = { el: ov, close: close, card: c };

    if (src) src.style.visibility = 'hidden';
    if (moving()) {
      var t = fromTransform();
      sfx('lift');
      anim(ov, [{ backgroundColor: 'rgba(7,5,4,0)' }, { backgroundColor: getComputedStyle(ov).backgroundColor }], { duration: 300, easing: 'ease-out' });
      [hint, row].forEach(function (x) { anim(x, [{ opacity: 0 }, { opacity: 1 }], { duration: 260, delay: 220, fill: 'backwards' }); });
      var sh = c.querySelector('.tc-shadow');
      if (sh) anim(sh, [{ opacity: 0 }, { opacity: 0 }], { duration: SPRING.lift.duration, easing: 'ease-out' });
      anim(c, t ? [{ transform: t }, { transform: 'none' }] : [{ transform: 'translateY(5vh) scale(.92)', opacity: 0 }, { transform: 'none', opacity: 1 }],
        { duration: SPRING.lift.duration + 80, easing: SPRING.lift.easing })
        .then(function () { c.classList.add('lifted'); return Promise.race([c.__artReady, wait(900)]); })
        .then(function () { if (!closed && !c.classList.contains('is-down')) foilAttach(c, { sweep: c.edition === 'plain' ? 0 : 900 }); });
    } else {
      Promise.race([c.__artReady, wait(900)]).then(function () { if (!closed) foilAttach(c, { instant: true }); });
    }
    c.focus({ preventScroll: true });
    if (named) requestAnimationFrame(function () { fitName(c); if (!c.classList.contains('nm-fit')) nameCap.set(c.__name); });
    return liftOpen;
  }

  // ── an earned mark, given on the card itself ───────────────────────────
  // The card (face up, as she holds it) comes in quietly; then the mark is
  // made: a mended seam is drawn in gold from one edge to the other, a seal is
  // pressed into the corner. One caption says why. Not a reveal: no lamp, no
  // ring, no motes. Resolves when dismissed.
  function markMoment(cardOpts, o) {
    o = o || {};
    if (revealOpen) revealOpen.dismiss(true);
    var opts = {};
    for (var k in cardOpts) opts[k] = cardOpts[k];
    var mark = o.mark === 'sealed' ? 'sealed' : 'mended';
    opts.size = 'l'; opts.faceDown = false; opts.interactive = false; opts.eager = true; opts.names = 'show';
    opts[mark] = false;
    var ov = mk('div', 'fx-reveal t-return fx-mark m-' + mark, doc.body);
    ov.setAttribute('role', 'dialog');
    ov.setAttribute('aria-modal', 'true');
    ov.setAttribute('aria-label', o.caption || mark);
    var c = card(opts);
    ov.appendChild(c);
    var cap = mk('div', 'fx-reveal-cap plate', ov);
    if (o.caption) { var hh = mk('p', 'cap', cap); hh.textContent = o.caption; }
    if (o.sub) { var s = mk('p', 'sub', cap); s.textContent = o.sub; }
    var hint = mk('div', 'fx-reveal-hint', ov);
    hint.textContent = 'Tap to continue';
    var ready = false, closed = false, resolveFn;
    var p = new Promise(function (res) { resolveFn = res; });
    function dismiss(now) {
      if (closed) return;
      closed = true;
      if (revealOpen && revealOpen.el === ov) revealOpen = null;
      doc.removeEventListener('keydown', onKey, true);
      if (!now) sfx('tap');
      (now ? Promise.resolve() : leave(ov)).then(function () { ov.remove(); resolveFn(); });
    }
    function onKey(e) { if (ready && (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); dismiss(); } }
    ov.addEventListener('click', function () { if (ready) dismiss(); });
    doc.addEventListener('keydown', onKey, true);
    revealOpen = { el: ov, dismiss: dismiss };
    function finish() { if (closed) return; cap.classList.add('shown'); ready = true; ov.classList.add('ready', 'lit'); }
    var artWait = Promise.race([c.__artReady, wait(900)]);
    if (!moving()) {
      artWait.then(function () { c.setMarks(mark === 'sealed' ? { sealed: true } : { mended: true }); sfx(mark === 'sealed' ? 'knock' : 'leaf'); finish(); });
      return p;
    }
    setTimeout(function () { if (!ready) finish(); }, 3200);   // dismissable even if a timeline stalls
    anim(ov, [{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' });
    anim(c, [{ transform: 'translateY(4vh) scale(.94)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: SPRING.lift.duration, easing: SPRING.lift.easing, fill: 'backwards' });
    Promise.all([artWait, wait(SPRING.lift.duration * 0.6 + 260)]).then(function () {
      c.classList.add('lifted');
      if (mark === 'mended') {
        c.setMarks({ mended: true });
        sfx('leaf');
        var paths = Array.prototype.slice.call(c.querySelectorAll('.tc-mend path'));
        return Promise.all(paths.map(function (pa, i) {
          var len = pa.getTotalLength ? pa.getTotalLength() : 200;
          pa.style.strokeDasharray = len + ' ' + len;
          var br = i >= 2;  // the short branch follows the main seam
          return anim(pa, [{ strokeDashoffset: len }, { strokeDashoffset: 0 }], { duration: br ? 380 : 1100, delay: br ? 900 : 0, easing: EASE_IN_OUT, fill: 'backwards' })
            .then(function () { pa.style.strokeDasharray = ''; });
        }));
      }
      c.setMarks({ sealed: true });
      var seal = c.querySelector('.tc-seal');
      sfx('knock');
      return Promise.all([
        anim(seal, [{ transform: 'scale(2.4) rotate(-18deg)', opacity: 0 }, { transform: 'scale(.92) rotate(2deg)', opacity: 1, offset: 0.7 }, { transform: 'none', opacity: 1 }], { duration: 520, easing: EASE_OUT, fill: 'backwards' }),
        wait(360).then(function () { return anim(c.__parts.lift, [{ transform: 'translateY(-3%) scale(1.035)' }, { transform: 'translateY(-2%) scale(1.02)' }, { transform: 'translateY(-3%) scale(1.035)' }], { duration: 220, easing: 'ease-out' }); })
      ]);
    }).then(function () { return wait(160); }).then(finish);
    return p;
  }

  // ── a little physical turn for map nodes and other single cards ─────────
  function pick(el) {
    if (!el || !el.__parts) return Promise.resolve(el);
    if (!moving()) { el.classList.remove('is-down'); sfx('flip'); return Promise.resolve(el); }
    el.classList.add('lifted');
    sfx('lift');
    return wait(SPRING.lift.duration * 0.35)
      .then(function () { return el.classList.contains('is-down') ? turn(el) : el; })
      .then(function () { el.classList.remove('lifted'); sfx('knock'); return wait(180); })
      .then(function () { return el; });
  }

  // ── deck styles: choose, and the wave that reprints the table ───────────
  function preload(url, ms) {
    if (!url) return Promise.resolve(false);
    return Promise.race([new Promise(function (res) {
      var i = new Image(); i.decoding = 'async';
      i.onload = function () { (i.decode ? i.decode() : Promise.resolve()).then(function () { res(true); }, function () { res(true); }); };
      i.onerror = function () { res(false); };
      i.src = url;
    }), wait(ms || 1500).then(function () { return false; })]);
  }
  function inView(el) {
    var r = el.getBoundingClientRect();
    return r.width > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth ? r : null;
  }
  function restyleImages(instant) {
    var imgs = doc.querySelectorAll('img[data-art-key]');
    Array.prototype.forEach.call(imgs, function (img) {
      var url = artUrl(img.dataset.artKey);
      if (!url) { img.remove(); return; }
      if (img.__src === url) return;
      var swap = function () {
        img.__src = url;
        if (img.dataset.retina) img.srcset = url + ' 1x, ' + artRetina(url) + ' 2x';
        img.src = url;
      };
      if (instant || !moving()) { swap(); return; }
      preload(url).then(function () {
        anim(img, [{ opacity: 1 }, { opacity: 0 }], { duration: 220, fill: 'forwards' }).then(function () {
          swap();
          anim(img, [{ opacity: 0 }, { opacity: 1 }], { duration: 360, easing: 'ease-out' });
        });
      });
    });
  }
  var switching = false;
  function setStyle(id) {
    if (switching || !styleMeta(id) || !allowed(id)) return Promise.resolve(false);
    if (id === ART.id && ART.man) { settings.style = id; saveSettings(); return Promise.resolve(true); }
    switching = true;
    var prev = { id: ART.id, meta: ART.meta, man: ART.man };
    return getJSON(ART.base + id + '/manifest.json').then(function (m) {
      var next = normMan(m);
      var cards = Array.prototype.slice.call(doc.querySelectorAll('.tcard')).filter(function (c) { return c.__restyle && !c.closest('.fx-chooser'); });
      var seen = [];
      cards.forEach(function (c) { var r = moving() && c.classList.contains('on') ? inView(c) : null; if (r) seen.push({ c: c, r: r }); });
      seen.sort(function (a, b) { return (a.r.top - b.r.top) || (a.r.left - b.r.left); });
      seen = seen.slice(0, 30);
      // commit the new style, then reprint
      ART.id = id; ART.meta = styleMeta(id); ART.man = next;
      settings.style = id; saveSettings();
      applyRootStyle();
      var off = cards.filter(function (c) { return seen.every(function (s) { return s.c !== c; }); });
      off.forEach(function (c) { c.__restyle(false); });
      restyleImages(false);
      if (!seen.length) return true;
      // preload what will be seen, briefly, so the wave lands on art, not on placeholders
      return Promise.all(seen.map(function (s) { return preload(s.c.__artNow(), 900); })).then(function () {
        return Promise.all(seen.map(function (s, i) {
          var c = s.c, lift = c.__parts.lift;
          return wait(i * 45).then(function () {
            if (i % 3 === 0) sfx('flip');
            return anim(lift, [{ transform: 'none' }, { transform: 'rotateY(90deg) scale(1.03)' }], { duration: 170, easing: 'cubic-bezier(.5,0,.9,.6)' });
          }).then(function () {
            c.__restyle(true);
            return anim(lift, [{ transform: 'rotateY(-90deg) scale(1.03)' }, { transform: 'none' }], { duration: SPRING.flip.duration, easing: SPRING.flip.easing });
          });
        }));
      }).then(function () { return true; });
    }).catch(function (e) {
      ART.id = prev.id; ART.meta = prev.meta; ART.man = prev.man; applyRootStyle();
      logErr('style', e.message || String(e));
      toast('That deck is not printed yet.');
      return false;
    }).then(function (ok) {
      switching = false;
      if (ok) ART.listeners.forEach(function (fn) { try { fn(ART.id); } catch (e) { /* ignore */ } });
      return ok;
    });
  }

  // The chooser: each style as a real card, its name and one line.
  function chooseStyle(o) {
    o = o || {};
    var styles = artApi.styles;
    if (!styles.length) return Promise.resolve(false);
    var old = doc.querySelector('.fx-chooser'); if (old) old.remove();
    var ov = mk('div', 'fx-chooser', doc.body);
    ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', 'Deck style');
    var panel = mk('div', 'fx-chooser-panel panel', ov);
    var hh = mk('h3', '', panel); hh.textContent = 'Deck style';
    var lede = mk('p', 'fx-chooser-lede', panel); lede.textContent = o.lede || 'How your cards are printed. The collection is the same in every style.';
    var grid = mk('div', 'fx-chooser-grid', panel);
    var resolve;
    var p = new Promise(function (r) { resolve = r; });
    function close(picked) {
      if (!ov.isConnected) return;
      doc.removeEventListener('keydown', onKey, true);
      leave(ov).then(function () { ov.remove(); });
      if (picked && picked !== ART.id) setStyle(picked).then(resolve);
      else resolve(false);
    }
    function onKey(e) { if (e.key === 'Escape') { e.preventDefault(); close(null); } }
    doc.addEventListener('keydown', onKey, true);
    var cards = [];
    // three states: in use, earned (opened: selectable), sealed (a box with its objective and progress)
    var goals = o.goals || [];
    var closedGoal = function (id) { return goals.filter(function (g) { return g.style === id && g.state !== 'opened'; })[0]; };
    styles.filter(function (s) { return allowed(s.id) && !closedGoal(s.id); }).forEach(function (s) {
      var b = mk('button', 'fx-style-opt' + (s.id === ART.id ? ' on' : ''), grid);
      b.type = 'button';
      b.setAttribute('aria-pressed', s.id === ART.id ? 'true' : 'false');
      // a real card: the sample's own diagnosis when the caller can name it
      var m = /\/dx\/([^/.]+)\.[a-z0-9]+$/i.exec(s.sample || '');
      var who = m && o.nameFor ? o.nameFor(m[1]) : null;
      var c = card({ name: who ? who.name : s.name, cat: who ? who.cat : 'Anxiety Disorders', size: 's', art: s.sample, style: s.id, edition: 'plain', noBackArt: true });
      c.setAttribute('aria-hidden', 'true');
      b.appendChild(c); cards.push(c);
      var t = mk('span', 'fx-style-text', b);
      var nm = mk('b', '', t); nm.textContent = s.name;
      var bl = mk('span', '', t); bl.textContent = s.blurb;
      if (s.id === ART.id) { var u = mk('small', 'fx-style-in', t); u.textContent = 'In use'; }
      b.onclick = function () {
        sfx('tap');
        if (moving()) { c.classList.add('lifted'); setTimeout(function () { close(s.id); }, 220); } else close(s.id);
      };
      // an opened box can be watched again, only when asked
      var won = goals.filter(function (g) { return g.style === s.id && g.state === 'opened'; })[0];
      if (won && o.onWatch) {
        var wa = mk('span', 'fx-watch', b); wa.setAttribute('role', 'button'); wa.tabIndex = 0; wa.textContent = 'Watch again';
        var watch = function (e) { e.stopPropagation(); e.preventDefault(); close(null); o.onWatch(won); };
        wa.onclick = watch;
        wa.onkeydown = function (e) { if (e.key === 'Enter' || e.key === ' ') watch(e); };
      }
    });
    goals.filter(function (g) { return g.state !== 'opened'; }).forEach(function (g) {
      var waiting = g.state === 'waiting';
      var b = mk(waiting ? 'button' : 'div', 'fx-style-opt boxed st-' + g.state, grid);
      if (waiting) b.type = 'button';
      var bx = deckBox({ style: g.style, state: g.state, size: 86 });
      b.appendChild(bx);
      var t = mk('span', 'fx-style-text', b);
      var nm = mk('b', '', t); nm.textContent = g.name;
      if (g.state === 'arriving') { var ar = mk('small', 'fx-style-in', t); ar.textContent = 'Arriving soon'; }
      else if (g.state === 'sealed') { var rl = mk('span', '', t); rl.textContent = g.rule; t.appendChild(meter(g)); }
      if (waiting) {
        b.setAttribute('aria-label', g.name);
        b.onclick = function () { close(null); if (o.onOpen) o.onOpen(g); };
      }
    });
    var foot = mk('div', 'fx-chooser-foot', panel);
    var later = mk('button', 'btn ghost', foot);
    later.type = 'button';
    later.textContent = o.dismiss || 'Close';
    later.onclick = function () { sfx('tap'); close(null); };
    ov.addEventListener('click', function (e) { if (e.target === ov) close(null); });
    enter(panel);
    deal(cards, { stagger: 60, sounds: 2 });
    return p;
  }

  // ── earned decks: the tuck box, its progress, and the opening ───────────
  // Each style's box is printed in that style's own stock and card back (its art when the style has
  // shipped, else a woodcut pattern in its ink), tied with a paper band and sealed in red wax.
  var BOX_LOOK = {
    linocut: { stock: '#141a40', ink: '#d8b45a', band: '#efe0b4' },
    riso:    { stock: '#efe5d2', ink: '#d4483f', band: '#1d5a5a' },
    rws:     { stock: '#f4efe2', ink: '#1a1714', band: '#c9a227' },
    pastel:  { stock: '#2a2521', ink: '#e2b6a8', band: '#efe6d6' }
  };
  function deckBox(o) {
    o = o || {};
    var look = BOX_LOOK[o.style] || BOX_LOOK.linocut;
    var el = mk('div', 'fx-box st-' + (o.state || 'sealed'));
    el.style.setProperty('--bw', (o.size || 90) + 'px');
    el.style.setProperty('--box-stock', look.stock);
    el.style.setProperty('--box-ink', look.ink);
    el.style.setProperty('--box-band', look.band);
    el.dataset.style = o.style || '';
    el.setAttribute('aria-hidden', 'true');
    var body = mk('div', 'fx-box-body', el);
    mk('i', 'fx-box-shadow', el);
    var back = mk('div', 'fx-box-face b-back', body);
    var side = mk('div', 'fx-box-face b-side', body);
    var front = mk('div', 'fx-box-face b-front', body);
    var lid = mk('div', 'fx-box-lid', body);
    mk('div', 'fx-box-face b-top', lid);
    mk('div', 'fx-box-face b-flap', lid);
    var printed = mk('div', 'fx-box-print', front);
    var band = mk('div', 'fx-box-band', front);
    var seal = mk('div', 'fx-box-seal', front);
    mk('i', 'half l', seal); mk('i', 'half r', seal);
    mk('b', '', seal).textContent = '✦';
    // the crack that grows while she presses
    var crack = doc.createElementNS(SVGNS, 'svg');
    crack.setAttribute('class', 'fx-box-crack'); crack.setAttribute('viewBox', '0 0 40 40');
    crack.innerHTML = '<path d="M20 2 L17 11 L23 17 L18 25 L22 31 L19 38" pathLength="1"/>';
    seal.appendChild(crack);
    if (o.style) {
      styleManifest(o.style).then(function (man) {
        var u = manUrl(man, 'extra:card_back');
        if (u) { var im = softImg(u, 'fx-box-art', true); printed.appendChild(im); }
      });
    }
    el.__parts = { body: body, front: front, lid: lid, band: band, seal: seal, crack: crack, back: back, side: side };
    return el;
  }

  // Progress as a shape, not a sentence: 19 chapter pips, 5 holo diamonds, one Grand Rounds seal.
  // fillFrom: how many she had already seen; the rest fill in, one by one, small.
  function meter(g, o) {
    o = o || {};
    var el = mk('span', 'fx-meter m-' + g.meter);
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', g.have + ' of ' + g.need);
    var n = g.need, fresh = [];
    var from = o.fillFrom == null ? g.have : Math.min(o.fillFrom, g.have);
    var filled = [];
    if (g.meter === 'pips' && g.held) filled = g.held.slice(0, n);
    else for (var i = 0; i < n; i++) filled.push(i < g.have);
    // which filled pips are the new ones: the last (have - from) of them
    var newCount = g.have - from, idx = [];
    filled.forEach(function (f, i) { if (f) idx.push(i); });
    var newSet = idx.slice(idx.length - newCount);
    filled.forEach(function (f, i) {
      var p = mk('i', f ? 'on' : '', el);
      if (g.meter === 'pips') {
        var ch = chapterList[i];
        if (ch) p.style.setProperty('--pip', ch.light);
      }
      if (f && newSet.indexOf(i) >= 0) { p.classList.add('fresh'); fresh.push(p); }
    });
    el.fill = function (delay) {
      fresh.forEach(function (p, k) {
        setTimeout(function () {
          p.classList.add('filling');
          if (k < 3) sfx('tap');
        }, (delay || 0) + k * 220);
      });
      return wait((delay || 0) + fresh.length * 220 + 300);
    };
    if (!o.fillFrom && o.fillFrom !== 0) fresh.forEach(function (p) { p.classList.add('filling'); });
    return el;
  }

  // The box arrives and sets down with weight, then waits.
  function boxArrive(el) {
    el.classList.remove('pre-arrive');
    if (!moving()) { return anim(el, [{ opacity: 0 }, { opacity: 1 }], { duration: 320, easing: 'ease-out', fill: 'backwards' }); }
    var b = el.__parts.body, sh = el.querySelector('.fx-box-shadow');
    if (sh) anim(sh, [{ opacity: 0, transform: 'scale(.5)' }, { opacity: 0.2, transform: 'scale(.7)', offset: 0.6 }, { opacity: 1, transform: 'none' }], { duration: 620, easing: 'ease-in' });
    var p = anim(el, [{ transform: 'translateY(-70px) rotate(-4deg)', opacity: 0 }, { opacity: 1, offset: 0.3 }, { transform: 'translateY(0) rotate(0deg)', opacity: 1, offset: 0.78 }, { transform: 'translateY(-3px)' , offset: 0.88 }, { transform: 'none' }], { duration: 640, easing: 'cubic-bezier(.5,0,.75,0)', fill: 'backwards' });
    setTimeout(function () { sfx('step'); }, 500);
    return p;
  }

  // ── the opening ─────────────────────────────────────────────────────────
  // o: { style, name, cards: [{dx, name, cat, edition, secret}], preview, auto, at: 'settled',
  //      onOpened(), onUse(), onKeep() }. Resolves 'use' | 'keep'.
  // Beats (motion on): she breaks the seal (press and hold, drag across, or tap; it gives under her
  // finger) · wax cracks (0) · band slides (350) · lid lifts (700) · a held beat of dark (1250) ·
  // cards rise out of the box (1900) and fan face down (2600) · they turn left to right, quickening
  // (3400, 3920, 4360, 4720, then the last held a little longer at 5150) · a low chord (5650) · two choices (6150).
  var unboxOpen = null;
  function unbox(o) {
    o = o || {};
    if (unboxOpen) unboxOpen.close();
    var ov = mk('div', 'fx-unbox', doc.body);
    ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', o.name || 'Deck');
    mk('div', 'fx-unbox-lamp', ov);
    var dark = mk('div', 'fx-unbox-dark', ov);
    var title = mk('h3', 'fx-unbox-name', ov); title.textContent = o.name || '';
    var stage = mk('div', 'fx-unbox-stage', ov);
    var box = deckBox({ style: o.style, state: 'waiting', size: Math.round(Math.min(innerWidth * 0.5, 200, innerHeight * 0.26)) });
    box.classList.add('big');
    stage.style.setProperty('--bh', Math.round(Math.min(innerWidth * 0.5, 200, innerHeight * 0.26) * 1.43) + 'px');
    stage.appendChild(box);
    var fan = mk('div', 'fx-unbox-fan', stage);
    var row = mk('div', 'fx-unbox-row', ov);
    var useB = mk('button', 'btn primary', row); useB.type = 'button'; useB.textContent = 'Use this deck';
    var keepB = mk('button', 'btn ghost', row); keepB.type = 'button'; keepB.textContent = 'Keep the current one';
    var P = box.__parts;
    var resolveFn, p = new Promise(function (r) { resolveFn = r; });
    var broken = false, settled = false, closed = false, timers = [];
    var later = function (ms, fn) { timers.push(setTimeout(function () { if (!settled && !closed) fn(); }, ms)); };

    // her cards, printed in the new style, face down in its back
    var cards = [], manP = styleManifest(o.style);
    var N = Math.min(5, (o.cards || []).length);
    var angles = [-16, -8, 0, 8, 16].slice(0, N);
    (o.cards || []).slice(0, N).forEach(function (cd, i) {
      var c = card({ name: cd.name, cat: cd.cat, edition: cd.edition || 'plain', size: 's', faceDown: true, quiet: true, eager: true, secret: !!cd.secret, names: cd.secret ? 'never' : 'hover', noBackArt: true, style: o.style });
      var slot = mk('div', 'fx-unbox-slot', fan);
      slot.style.setProperty('--a', angles[i] + 'deg');
      slot.style.setProperty('--x', ((i - (N - 1) / 2) * 1) + '');
      slot.style.setProperty('--y', Math.abs(i - (N - 1) / 2) * Math.abs(i - (N - 1) / 2) + '');
      slot.appendChild(c);
      cards.push(c);
    });
    manP.then(function (man) {
      var back = manUrl(man, 'extra:card_back');
      (o.cards || []).slice(0, N).forEach(function (cd, i) {
        var u = manUrl(man, 'dx:' + cd.dx);
        if (u) cards[i].setArt(u);
        if (back) { cards[i].__parts.back.style.backgroundImage = 'url("' + back + '")'; cards[i].classList.add('ub-back'); }
      });
    });

    function settle() {
      if (settled) return;
      settled = true;
      timers.forEach(clearTimeout);
      ov.getAnimations({ subtree: true }).forEach(function (a) { try { a.finish(); } catch (e) { /* ignore */ } });
      ov.classList.add('broken', 'banded', 'lidded', 'risen', 'fanned', 'done');
      ov.classList.remove('dim');
      cards.forEach(function (c) { c.classList.remove('is-down'); });
      if (o.onOpened && !o.preview) o.onOpened();
      ov.classList.add('choose');
      useB.focus({ preventScroll: true });
    }
    function close(how) {
      if (closed) return;
      closed = true;
      timers.forEach(clearTimeout);
      doc.removeEventListener('keydown', onKey, true);
      if (unboxOpen && unboxOpen.el === ov) unboxOpen = null;
      (moving() ? anim(ov, [{ opacity: 1 }, { opacity: 0 }], { duration: 260, easing: 'ease-in', fill: 'forwards' }) : Promise.resolve()).then(function () { ov.remove(); });
      resolveFn(how || 'keep');
    }

    // the sequence once the seal gives
    var brokeAt = 0;
    function run() {
      if (broken) return;
      broken = true; brokeAt = Date.now();
      box.classList.remove('pressing');
      var still = !moving();
      ov.classList.add('broken');
      sfx('flip'); setTimeout(function () { sfx('knock'); }, 60);            // the wax cracks
      if (still) {
        // the same beats as cross-fades
        later(300, function () { ov.classList.add('banded', 'lidded'); });
        later(800, function () { ov.classList.add('dim'); });
        later(1400, function () { ov.classList.remove('dim'); ov.classList.add('risen', 'fanned'); sfx('deal'); });
        var tt = [2000, 2450, 2850, 3200, 3650];
        cards.forEach(function (c, i) { later(tt[i], function () { c.classList.remove('is-down'); sfx(i === cards.length - 1 ? 'chord' : 'knock'); }); });
        later((tt[cards.length - 1] || 2000) + 500, settle);
        return;
      }
      later(350, function () { ov.classList.add('banded'); sfx('lift'); });          // paper slide
      later(700, function () { ov.classList.add('lidded'); sfx('deal'); });          // the lid lifts
      later(1250, function () { ov.classList.add('dim'); });                         // a held beat of dark
      later(1900, function () { ov.classList.add('risen'); sfx('lift'); });          // they rise
      later(2600, function () { ov.classList.remove('dim'); ov.classList.add('fanned'); sfx('deal'); });
      var times = [3400, 3920, 4360, 4720, 5150];                                     // quickening, the last held
      cards.forEach(function (c, i) {
        var last = i === cards.length - 1;
        later(times[i] || 3150, function () {
          turn(c, { silent: true });
          sfx('flip');
          later(last ? 380 : 260, function () { sfx('tap' + Math.min(5, i + 1)); });
        });
      });
      later(5650, function () { sfx('chord'); });
      later(6150, settle);
    }

    // the seal answers her touch: it gives under a press; a hold cracks it; a drag across breaks it
    var press = null;
    function down(e) {
      if (broken) return;
      e.preventDefault();
      box.classList.add('pressing');
      press = { x: e.clientX, y: e.clientY, t: Date.now(), id: e.pointerId };
      press.timer = setTimeout(function () { if (press) { press = null; run(); } }, 650);
    }
    function move(e) {
      if (!press || e.pointerId !== press.id) return;
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > 28) { clearTimeout(press.timer); press = null; run(); }
    }
    function up(e) {
      if (!press || e.pointerId !== press.id) return;
      clearTimeout(press.timer); press = null;
      // a tap works too: the seal is pressed for a moment, then gives
      setTimeout(run, moving() ? 120 : 0);
    }
    box.addEventListener('pointerdown', down);
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', function (e) { if (press && e.pointerId === press.id) { clearTimeout(press.timer); press = null; box.classList.remove('pressing'); } });
    box.tabIndex = 0; box.setAttribute('role', 'button'); box.setAttribute('aria-label', o.name || 'Deck');
    box.removeAttribute('aria-hidden');

    // never trapped: once it has begun, a tap anywhere jumps to the fanned cards
    ov.addEventListener('click', function (e) {
      if (!broken || settled) return;
      if (row.contains(e.target)) return;
      if (Date.now() - brokeAt < 600) return;   // the click that came with breaking the seal

      settle();
    });
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); if (!broken) close('keep'); else if (!settled) settle(); else close('keep'); }
      else if ((e.key === 'Enter' || e.key === ' ') && !broken && doc.activeElement === box) { e.preventDefault(); run(); }
    }
    doc.addEventListener('keydown', onKey, true);
    useB.onclick = function (e) { e.stopPropagation(); sfx('tap'); close('use'); if (o.onUse && !o.preview) o.onUse(); };
    keepB.onclick = function (e) { e.stopPropagation(); sfx('tap'); close('keep'); };

    // it arrives, sets down, and waits for her
    if (moving()) anim(ov, [{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: 'ease-out' });
    boxArrive(box);
    setTimeout(function () { try { box.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }, 50);
    if (o.at === 'settled') { broken = true; settle(); }
    else if (o.auto) setTimeout(run, 700);
    unboxOpen = { el: ov, close: close, settle: settle, run: run };
    return p;
  }

  // ── public API ──────────────────────────────────────────────────────────
  var FX = {
    __inadle: true,
    init: init,
    get settings() { return { crt: settings.crt, motion: settings.motion, sound: settings.sound, style: settings.style, styleOffered: settings.styleOffered, cardNames: settings.cardNames }; },
    set: function (key, val) {
      if (!(key in settings)) return FX;
      if (key === 'cardNames') settings.cardNames = val === 'always' ? 'always' : 'hover';
      else settings[key] = key === 'style' ? String(val || '') : !!val;
      saveSettings();
      applySettings();
      if (key === 'cardNames') refitAll();
      return FX;
    },
    setMood: setMood,
    get mood() { return bg.mood; },
    chapter: chapter,
    chapters: chapterList,
    card: card,
    nameLine: nameLine,
    deckBox: deckBox,
    meter: meter,
    boxArrive: boxArrive,
    unbox: unbox,
    wasHeld: wasHeld,
    refitNames: refitAll,
    turn: turn,
    pick: pick,
    reveal: reveal,
    lift: liftCard,
    mark: markMoment,
    deal: deal,
    dealWhenSeen: dealWhenSeen,
    enter: enter,
    leave: leave,
    shake: shake,
    flash: flash,
    punch: punch,
    burst: burst,
    motes: motes,
    float: float,
    typeIn: typeIn,
    embers: embers,
    toast: toast,
    art: artApi,
    artImg: artImg,
    setStyle: setStyle,
    chooseStyle: chooseStyle,
    requestTilt: requestTilt,
    spring: spring,
    glStatus: glStatus,
    errors: errors
  };
  applySettings();
  window.FX = FX;
})();

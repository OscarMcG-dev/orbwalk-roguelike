"use strict";
/* inadle: the Reading. Screens and presentation; the rules live in run.js. */
const $ = (s, el = document) => el.querySelector(s);
const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === "class") el.className = v;
    else if (k === "style") el.setAttribute("style", v);
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k.nodeType ? k : document.createTextNode(k));
  return el;
};

/* ?preview=unbox-<style>: plays a deck's opening with sample cards, anywhere, and writes nothing. */
const PREVIEW = (() => { try { const m = /^unbox-([a-z0-9_-]+)$/i.exec(new URLSearchParams(location.search).get("preview") || ""); return m ? m[1] : null; } catch { return null; } })();
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem("inadle:" + k)) ?? d; } catch { return d; } },
  set(k, v) { if (PREVIEW) return; try { localStorage.setItem("inadle:" + k, JSON.stringify(v)); } catch {} },
  del(k) { if (PREVIEW) return; try { localStorage.removeItem("inadle:" + k); } catch {} },
};

/* Presentation layer, with a quiet fallback so a missing fx.js never breaks play. */
const noop = () => Promise.resolve();
const FX = window.FX || {
  init() {}, setMood() {}, chapter: () => ({ index: 0, numeral: "0", color: "#7c2b2b", light: "#e0a0a0", glyph: "✦", short: "" }),
  card: o => { const d = h("div", { class: "tcard s-" + (o.size || "m") }, o.locked ? "?" : o.name || ""); d.flip = noop; d.setEdition = () => d; d.setArt = () => d; return d; },
  reveal: noop, deal: noop, enter: noop, leave: noop, shake: noop, flash: noop, punch: noop, burst: noop, float: noop,
  typeIn: (el, t) => { el.textContent = t; return Promise.resolve(el); }, embers: noop, toast: noop, settings: { crt: true, motion: true, sound: true }, set() {},
  art: { load: noop, url: () => null, title: () => null, available: false, styles: [], onChange() {}, allow() {}, shipped: [] }, artImg: () => null,
  deckBox: () => h("div"), meter: () => h("span"), boxArrive: noop, unbox: noop,
  lift() {}, pick: noop, dealWhenSeen() {}, chooseStyle: noop, mark: noop,
  nameLine: () => { const p = h("p", { class: "fx-nameline" }); p.set = () => p; return p; }, wasHeld: () => false,
};
/* Art for the chosen deck style; null when there is none (the procedural faces stand in). */
const artUrl = key => FX.art.url(key);
const medalFace = (id, glyph) => [g(glyph), FX.artImg("extra:relic_" + id, "medal-art")];
const SFX = window.SFX || { play() {} };
const sfx = n => { try { SFX.play(n); } catch {} };

const APP_VERSION = "6";
const R = window.Run;
let C, DX, meta, run = null, screen = "title", ctx = { items: [], state: {}, ref: "" };
let lay = null;          // the spread being laid: { seed, at: {past|present|future: {dx, rev}|null}, held, dealt }
let speak = null;        // what the last action made the spread say: { lines: Map(note -> line), spoke: [pos], mended: [pos], candles }
let pendingMarks = [];   // Mended / Sealed moments waiting for a quiet beat
let L;           // study lists: mode -> day indices
let study = null; // { mode, idx }

/* ---------------- history from the existing per-puzzle keys ---------------- */
const KIND_MODE = { case: "case", groups: "groups", duel: "duel" };
function playHistory() {
  const lp = store.get("lastplayed", {});
  const played = {}, struggled = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    const m = /^inadle:((case|groups|duel):.*)$/.exec(k || "");
    if (!m) continue;
    const key = m[1], s = store.get(key, {});
    const active = (s.tries && s.tries.length) || (s.found && s.found.length) || s.miss || (s.picks && s.picks.length) || s.done;
    if (!active) continue;
    played[key] = lp[key] || 0;
    if (m[2] === "case" && s.done && (!s.won || s.tries.length >= 4)) struggled[key] = true;
  }
  return { played, struggled };
}
const env = () => ({ C, history: playHistory(), deck: meta.deck });

function record(mode, item, won, n) {
  const key = R.keyOf[mode](item);
  const lp = store.get("lastplayed", {}); lp[key] = Date.now(); store.set("lastplayed", lp);
  const st = store.get("stats:" + mode, { played: 0, won: 0, streak: 0, best: 0, seen: {} });
  st.seen = st.seen || {};
  if (key in st.seen) return;
  st.seen[key] = won ? (n || 1) : 0;
  st.played++; if (won) st.won++;
  st.streak = won ? st.streak + 1 : 0;
  st.best = Math.max(st.best, st.streak);
  store.set("stats:" + mode, st);
}
/* Write an encounter back in the original per-puzzle format, so Study and stats agree with the Reading. */
function saveLegacy(enc) {
  if (enc.kind === "case") store.set(R.keyOf.case(C.days[enc.day].case), { tries: enc.tries, done: enc.done, won: enc.won });
  if (enc.kind === "groups") store.set(R.keyOf.groups(C.days[enc.day].groups), { found: enc.found, miss: enc.done && !enc.won ? Math.max(enc.miss, 4) : enc.miss, sel: enc.sel, log: enc.log });
  if (enc.kind === "duel") {
    const n = C.days[enc.day].duel.length;
    const picks = []; for (let i = 0; i < n && enc.picks[i] != null; i++) picks.push(enc.picks[i]);
    store.set(R.keyOf.duel(C.days[enc.day].duel), { picks: enc.done ? enc.picks : picks, cur: enc.done ? n : enc.pos });
  }
}
function onPlayed(f, enc) {
  const mode = f.kind;
  const item = C.days[f.day][mode];
  saveLegacy(enc);
  record(mode, item, f.won, f.n);
}

/* ---------------- boot ---------------- */
async function boot() {
  try { C = await (await fetch("content.json", { cache: "no-cache" })).json(); }
  catch { $("#app").append(h("p", { class: "empty" }, "The cards are still being written. Check back soon.")); return; }
  C.dx.forEach(d => { d.name = demojibake(d.name); d.alt = demojibake(d.alt || ""); });
  DX = Object.fromEntries(C.dx.map(d => [d.id, d]));
  L = { case: [], groups: [], duel: [] };
  C.days.forEach((d, i) => { if (d.case) L.case.push(i); if (d.groups?.length === 4) L.groups.push(i); if (d.duel?.length) L.duel.push(i); });
  meta = R.migrateMeta(store.get("meta", {}));
  importHistory();
  // Goals already met wait as sealed boxes; only opened decks are dealt (her choice is kept for later).
  meta = R.syncStyles(meta, C); store.set("meta", meta);
  FX.art.allow(meta.styles.opened);
  try { await FX.art.load(); } catch {}
  // A new style reprints the cards already on screen; the title has none, so redraw it for its art.
  FX.art.onChange(() => { if (screen === "title") render(); });
  try { FX.init(); } catch {}
  $("#fb-cancel").onclick = () => $("#fb").close();
  $("#fb").addEventListener("close", () => rec?.stop());
  setupMic();
  if (PREVIEW) { go("title"); openBox(R.STYLE_GOALS.find(x => x.style === PREVIEW) || { style: PREVIEW, name: PREVIEW }, { preview: true }); return; }
  if (testHook()) return;
  run = R.migrateRun(store.get("run", null));
  if (run && (typeof run.v !== "number" || run.v > 2 || !run.map)) run = null;
  addEventListener("hashchange", route);
  route(true);
}
function route(first) {
  const m = /^#study(?:\/(case|groups|duel))?(?:\/(\d+))?/.exec(location.hash);
  if (m) {
    const mode = m[1] || store.get("studyMode", "case");
    let idx = m[2] != null ? Math.max(0, Math.min(L[mode].length - 1, +m[2] - 1)) : studyPos(mode);
    store.set("pos:" + mode, idx); store.set("studyMode", mode);
    study = { mode, idx }; go("study"); return;
  }
  if (location.hash === "#deck") { go("deck"); return; }
  if (first === true && run && !run.outcome) { go("run"); return; }
  if (first === true && run && run.outcome && run.phase === "end") { go("run"); return; }
  go("title");
}
function go(s) { screen = s; render(); window.scrollTo(0, 0); }

/* Some names arrive as UTF-8 read as Latin-1 ("â€”"); repair for display only. */
function demojibake(s) { if (!/[\u00c2-\u00f4][\u0080-\u00bf]/.test(s)) return s; try { return decodeURIComponent(escape(s)); } catch { return s; } }

/* The original game's results become the first cards in the Deck. */
function importHistory() {
  if (meta.imported) return;
  C.days.forEach(d => {
    const s = store.get(R.keyOf.case(d.case), null);
    if (s && s.won) meta.deck = R.awardCard(meta.deck, d.case.dx, R.editionFor({ talismans: [] }, s.tries.length, false));
    const g = d.groups?.length === 4 ? store.get(R.keyOf.groups(d.groups), null) : null;
    if (g && g.found) g.found.forEach(i => { meta.deck = R.awardCard(meta.deck, d.groups[i].dx, "plain"); });
  });
  meta.imported = true; store.set("meta", meta);
}

/* ---------------- dispatch ---------------- */
function save() { store.set("run", run); store.set("meta", meta); }
function dispatch(action) {
  const before = run;
  const deckBefore = { ...meta.deck };
  const marksBefore = JSON.parse(JSON.stringify(meta.marks || {}));
  const r = R.act(run, action, env());
  run = r.run;
  meta = R.syncStyles(R.applyFx(meta, r.fx, run), C);
  r.fx.filter(f => f.type === "played").forEach(f => onPlayed(f, run.enc || before.enc));
  speak = spreadSpeech(r.fx, before, run);
  save();
  render();
  present(r.fx, before, deckBefore, marksBefore);
}

/* The spread's notes, told with the card that caused them. Everything after the colon is run.js's
   own sentence; only the card's name and the position are added. */
const POS_KEY = { Past: "past", Present: "present", Future: "future" };
const cardTitle = dx => (FX.art.title && FX.art.title(String(dx))) || DX[dx].name;
function spreadSpeech(fx, before, after) {
  const out = { lines: new Map(), spoke: [], mended: [], candles: null };
  const b = before && before.spread, a = after && after.spread;
  if (!a) return out;
  if (b) {
    for (const s of R.SLOTS) {
      const x = b[s], y = a[s];
      if (!x || !y || y.rev) continue;
      const mendedNow = y.mendUsed && !x.mendUsed;
      if (mendedNow) out.mended.push(s);
      if (y.speaks - (mendedNow ? 1 : 0) < x.speaks) out.spoke.push(s);
    }
    if (a.candles < b.candles) out.candles = { from: b.candles, to: a.candles };
  }
  for (const f of fx) {
    if (f.type !== "note") continue;
    let m = /^(Past|Present|Future): (.+)$/.exec(f.text);
    if (m && a[POS_KEY[m[1]]]) {
      const s = POS_KEY[m[1]], who = cardTitle(a[s].dx);
      out.lines.set(f.text, out.spoke.includes(s) ? `${who} speaks from the ${m[1]}: ${m[2]}` : `${who}, in the ${m[1]}: ${m[2]}`);
      continue;
    }
    m = /^Mended \((Past|Present|Future)\): (.+)$/.exec(f.text);
    if (m && a[POS_KEY[m[1]]]) out.lines.set(f.text, `${cardTitle(a[POS_KEY[m[1]]].dx)}, mended, in the ${m[1]}: ${m[2]}`);
  }
  return out;
}

/* ---------------- presentation of outcomes ---------------- */
function present(fx, before, deckBefore, marksBefore) {
  // A card in the spread speaks: the little card lifts and turns, a soft bell, and the line in the dock.
  if (speak && (speak.spoke.length || speak.mended.length)) {
    sfx("bell");
    [...speak.spoke, ...speak.mended].forEach((s, i) => {
      const el = document.querySelector(`#bar .sp-mini[data-pos="${s}"]`);
      if (el) setTimeout(() => { el.classList.add("speaking"); setTimeout(() => el.classList.remove("speaking"), 1300); }, i * 160);
    });
  }
  if (speak && speak.candles) {
    document.querySelectorAll("#bar .candle").forEach((el, i) => { if (i >= speak.candles.to && i < speak.candles.from) el.classList.add("snuffed"); });
  }
  if (fx.some(f => f.type === "laid") && run && run.spread) {
    sfx("deal");
    FX.deal(document.querySelectorAll("#bar .sp-mini .sp-card"), { stagger: 110, from: "below", silent: true });
  }
  const heartEls = [...document.querySelectorAll("#bar .hearts .heart")];
  for (const f of fx) {
    if (f.type === "hurt") {
      sfx("hurt"); FX.shake(1);
      const lost = heartEls.slice(run.hp, run.hp + f.n);
      lost.forEach(el => { FX.punch(el); });
      if (lost[0] || heartEls[0]) FX.float(lost[0] || heartEls[0], "−" + f.n, "dmg");
    }
    if (f.type === "wrong" && !fx.some(x => x.type === "hurt")) { sfx("wrong"); FX.shake(1); }
    if (f.type === "heal") { sfx("heal"); const el = heartEls[Math.max(0, run.hp - 1)] || $("#bar .hearts"); if (el) FX.float(el, "+" + f.n, "heal"); }
    if (f.type === "insight") { const el = $("#bar .insight"); if (el) { FX.float(el, "+" + f.n, "gain"); } sfx("coin"); }
    if (f.type === "spend") sfx("coin");
    if (f.type === "right" && f.group != null) sfx("right");
    if (f.type === "talisman") sfx("reveal");
  }
  const end = fx.find(f => f.type === "end");
  // Victory keeps its chord and its lamp-lit mood; motes and rings belong to holo cards alone.
  if (end) { if (end.outcome === "victory") sfx("win"); else sfx("lose"); }
  const cards = fx.filter(f => f.type === "card");
  // in Study the encounter lives in studyRun, and there may be no Reading at all
  const cur = screen === "study" && studyRun ? studyRun : run;
  const enc = (cur && cur.enc) || (before && before.enc);
  let revealed = null;
  if (enc && enc.kind === "case" && enc.done && enc.won && cards.length) {
    const c = cards[0];
    const cap = c.isNew ? (enc.final ? "Grand Rounds, named" : "A new card") : c.upgraded ? `Raised to ${c.edition}` : "Already in your deck";
    const at = `Named on clue ${enc.shown}` + (c.edition !== "plain" ? ` · ${c.edition}` : "");
    sfx("right");
    // New cards get the ceremony of their rarity; a raised card is transformed from what she
    // held; a card already held at this edition is shown quietly, as she owns it.
    const held = meta.deck[c.dx] || c.edition;
    // The reveal shows the card with the marks it had before; a new mark gets its own moment after.
    const was = (marksBefore && marksBefore[c.dx]) || {};
    const marks = { mended: !!was.mended, sealed: !!was.sealed };
    if (cur.study || (!c.isNew && !c.upgraded)) revealed = FX.reveal(cardOpts(c.dx, held, marks), { caption: cap, sub: at, quiet: true });
    else revealed = FX.reveal(cardOpts(c.dx, c.edition, marks), { caption: cap, sub: at, from: c.upgraded ? (deckBefore && deckBefore[c.dx]) || "plain" : null });
  } else if (enc && enc.kind === "case" && enc.done && !enc.won) {
    sfx("lose");
  }
  if (enc && enc.kind === "groups" && enc.done && enc.won) sfx("win");
  if (marksBefore) {
    for (const c of cards) {
      const now = (meta.marks || {})[c.dx] || {}, was = marksBefore[c.dx] || {};
      if (now.mended && !was.mended && !pendingMarks.some(p => p.dx === c.dx && p.mark === "mended")) pendingMarks.push({ dx: c.dx, mark: "mended" });
      if (now.sealed && !was.sealed && !pendingMarks.some(p => p.dx === c.dx && p.mark === "sealed")) pendingMarks.push({ dx: c.dx, mark: "sealed" });
    }
  }
  flushMarks(revealed);
}

/* Mended and Sealed are earned: each gets a short moment on the card itself, after the normal reveal,
   and never in the middle of an encounter (a differential holds them until its score is shown). */
const MARK_WHY = {
  mended: "You missed this card once. Now you have named it.",
  sealed: "Named at Grand Rounds.",
};
let marksPlaying = false;
function flushMarks(after) {
  if (marksPlaying || !pendingMarks.length) return;
  const r = run;
  if (screen === "run" && r && r.phase === "enc" && r.enc && !r.enc.done) return;
  marksPlaying = true;
  (after || Promise.resolve()).then(async () => {
    while (pendingMarks.length) {
      const m = pendingMarks.shift();
      if (!DX[m.dx]) continue;
      const mk = (meta.marks || {})[m.dx] || {};
      await FX.mark(cardOpts(m.dx, meta.deck[m.dx] || "plain", { mended: m.mark === "mended" ? false : !!mk.mended, sealed: m.mark === "sealed" ? false : !!mk.sealed }),
        { mark: m.mark, caption: m.mark === "mended" ? "Mended" : "Sealed", sub: MARK_WHY[m.mark] });
    }
  }).finally(() => { marksPlaying = false; });
}

const marksOf = dx => (meta && meta.marks && meta.marks[dx]) || {};
const cardOpts = (dx, edition, extra = {}) => ({ name: DX[dx].name, cat: DX[dx].cat, artKey: "dx:" + dx, edition: edition || "plain", mended: !!marksOf(dx).mended, sealed: !!marksOf(dx).sealed, ...extra });

/* ---------------- render ---------------- */
function render() {
  document.body.dataset.screen = screen;
  const app = $("#app"), bar = $("#bar");
  app.replaceChildren(); bar.replaceChildren(); untell();
  ctx = { items: [], state: {}, ref: "" };
  if (screen === "title") return renderTitle(app);
  if (screen === "deck") { renderMiniBar(bar, ""); return renderDeck(app); }
  if (screen === "study") { renderMiniBar(bar, "Study"); return renderStudy(app); }
  if (screen === "run") {
    if (!run) return go("title");
    if (run.phase === "spread") { renderLayBar(bar); return renderLay(app); }
    if (run.phase === "end") { renderMiniBar(bar, "The reading"); return renderEnd(app); }
    renderBar(bar);
    if (run.phase === "reward") return renderReward(app);
    if (run.phase === "map") return renderMap(app);
    if (run.phase === "enc") return renderEncounter(app, run, dispatch);
  }
}

/* ---------------- top bar ---------------- */
const TAL_GLYPH = { lantern: "☼", hourglass: "⧗", smelling_salts: "⚱", reflex_hammer: "⚒", owl_feather: "➶", tea_cup: "☕", magnifier: "⌕", stethoscope: "∿", quill: "✒", prism: "◬", silver_bell: "♪" };
const TIN_GLYPH = { second_opinion: "❷", steady_hand: "✋", tonic: "✚" };
const KIND_GLYPH = { case: "⚕", groups: "❖", duel: "⚖", rest: "☾", shop: "⚗", event: "✣", final: "☉" };
const g = s => s + "︎";
const ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];

function hearts(n, max) {
  return h("span", { class: "hearts", role: "img", "aria-label": `Composure ${n} of ${max}` },
    ...Array.from({ length: max }, (_, i) => h("i", { class: "heart" + (i < n ? "" : " gone") })));
}
function renderMiniBar(bar, title) {
  bar.append(h("div", { class: "bar-row" },
    h("button", { class: "icon-btn", "aria-label": "Back to the table", onclick: () => { if (location.hash) history.replaceState(null, "", location.pathname + location.search); go(run && !run.outcome ? "run" : "title"); } }, g("←")),
    h("span", { class: "bar-title" }, title),
    h("span", { class: "spacer" }),
    feedbackButton()));
}
function feedbackButton() {
  return h("button", { class: "icon-btn", "aria-label": "Send a note to Oscar", title: "Feedback", onclick: openFeedback },
    h("span", { class: "fb-ico", "aria-hidden": "true" }, g("✎")));
}
function renderBar(bar) {
  const fb = feedbackButton();
  const row = run.at ? R.nodeOf(run, run.at).row : -1;
  const vials = h("span", { class: "vials", role: "group", "aria-label": `Tinctures ${run.tinctures.length} of ${R.TINCTURE_CAP}` },
    ...Array.from({ length: R.TINCTURE_CAP }, (_, i) => {
      const id = run.tinctures[i];
      return id ? h("button", { class: "vial full", "aria-label": R.TINCTURES[id].name, onclick: () => itemSheet("tincture", id) }, h("span", {}, g(TIN_GLYPH[id])))
        : h("span", { class: "vial", "aria-hidden": "true" });
    }));
  const ladder = h("span", { class: "ladder", role: "img", "aria-label": `Row ${row + 1} of ${R.ROWS + 1}` },
    ...Array.from({ length: R.ROWS + 1 }, (_, i) => h("i", { class: i < row ? "past" : i === row ? "here" : "" })));
  const where = h("span", { class: "where", "aria-hidden": "true" }, h("b", {}, row < 0 ? "–" : ROMAN[row + 1]));
  bar.append(
    h("div", { class: "bar-row" },
      h("button", { class: "icon-btn", "aria-label": "Menu", onclick: openMenu }, g("☰")),
      hearts(run.hp, run.maxHp),
      h("span", { class: "insight", "aria-label": `Insight ${run.insight}` }, h("i", { class: "coin" }), h("b", {}, run.insight)),
      vials,
      h("span", { class: "spacer" }),
      where, ladder),
    h("div", { class: "bar-row second" },
      h("span", { class: "talismans", role: "group", "aria-label": "Talismans" },
        run.talismans.length ? run.talismans.map(id => h("button", { class: "medal", "aria-label": R.TALISMANS[id].name, onclick: () => itemSheet("talisman", id) },
          medalFace(id, TAL_GLYPH[id])))
          : null),
      h("span", { class: "spacer" }),
      fb));
  const strip = spreadStrip();
  if (strip) bar.append(strip);
}

/* The one cost indicator: a heart and a number beside the control she is about to use. In a
   consultation it follows the diagnosis she has highlighted, so a Past card's cover shows before she
   commits. Tap it for the sentence. */
function costChip(guess) {
  const enc = run.enc;
  if (run.study || run.phase !== "enc" || !enc || enc.done) return null;
  const el = h("button", { class: "cost", type: "button", onclick: () => sheet(h("div", { class: "sheet-body" }, h("p", { class: "effect" }, el.title))) });
  fillCostChip(el, guess);
  return el;
}
function fillCostChip(el, guess) {
  const enc = run.enc;
  let label, risky = false, title, past = false;
  if (enc.kind === "case") {
    const p = R.previewCase(run, guess ? guess.cat : null);
    past = pastCovers(p);
    risky = p.other.cost > 0;
    const n = c => c ? "−" + c : "0";
    label = p.inChapter.cost === p.other.cost ? n(p.other.cost) : `${n(p.inChapter.cost)}/${n(p.other.cost)}`;
    title = caseCostSentence(p, guess);
  } else if (enc.kind === "groups" || enc.kind === "duel") {
    const p = R.previewMistake(run);
    risky = p.cost > 0;
    label = p.cost ? "−" + p.cost : "0";
    past = p.cause === "past";
    title = mistakeSentence(p, enc.kind);
  } else { el.hidden = true; return; }
  el.className = "cost" + (risky ? " risky" : "") + (past ? " past" : "");
  el.title = title; el.setAttribute("aria-label", title);
  el.replaceChildren(h("i", { class: "heart" + (risky ? "" : " gone") }), h("b", {}, label));
}
const pastCovers = p => p.inChapter.cause === "past" || p.other.cause === "past";
const CAUSE_SHORT = { glance: "right chapter, glancing", free: "thinking aloud", hammer: "Reflex Hammer", steady: "Steady Hand", cap: "this case has taken its 3 composure", past: "your Past card" };
/* p: previewCase(run, chapter of the highlighted diagnosis); guess: that diagnosis, or null. */
function caseCostSentence(p, guess) {
  const last = p.other.last && p.other.cause !== "cap" ? " This is the last clue: running out costs 1 more composure." : "";
  const part = p.other.cause === "past" && p.other.cost > 0 ? " Your Past card covers part of it." : "";
  const who = guess ? `If ${guess.name} is wrong, it` : "A wrong guess now";
  let s;
  if (!p.inChapter.cost && !p.other.cost) s = `${who} costs nothing (${CAUSE_SHORT[p.other.cause] || CAUSE_SHORT[p.inChapter.cause]}).`;
  else if (p.inChapter.cost === p.other.cost) s = `${who} costs ${p.other.cost} composure.` + part;
  else s = guess ? `${who} costs ${p.inChapter.cost ? p.inChapter.cost + " composure" : "nothing"} if it shares the answer's chapter, ${p.other.cost} composure if not.` + part
    : `A wrong guess in the right chapter ${p.inChapter.cost ? "costs " + p.inChapter.cost : "is free"}; any other costs ${p.other.cost} composure.`;
  // Nothing highlighted yet: say plainly where her Past card would help.
  if (!guess && p.past && p.past.other.cost < p.other.cost) {
    s += ` A guess from ${FX.chapter(p.past.cat).short || p.past.cat} costs ${p.past.other.cost ? "at most " + p.past.other.cost : "nothing"} (your Past card).`;
  }
  return s + last;
}
/* For the autocomplete: does her Past card cover a miss on this diagnosis? */
function pastTag(d) {
  const base = R.previewCase(run);
  if (!base.past || d.cat !== base.past.cat) return null;
  const p = R.previewCase(run, d.cat);
  if (!pastCovers(p)) return null;
  return p.other.cost ? `Past covers part` : "Past: a miss is free";
}
function mistakeSentence(p, kind) {
  const what = kind === "groups" ? "A wrong group" : "A miss";
  if (!p.cost) return `${what} now is free (${p.cause === "steady" ? "Steady Hand" : p.cause === "past" ? "your Past card holds one of these chapters" : kind === "groups" ? "first mistake on the board" : "first miss in a differential"}).`;
  return `${what} now costs ${p.cost} composure.`;
}

/* ---------------- the spread in play: a slim strip under the bar ---------------- */
function spreadStrip() {
  if (!run.spread || run.phase === "spread" || run.phase === "end") return null;
  const pv = R.previewSpread(run);
  if (!pv.laid) return null;
  const row = h("div", { class: "bar-row spread-row", role: "group", "aria-label": "Your spread" });
  R.SLOTS.forEach(s => {
    const sl = pv.slots[s];
    if (!sl) { row.append(h("span", { class: "sp-mini none", "aria-hidden": "true" }, h("span", { class: "sp-card" }, h("i", { class: "sp-ghost" })), h("small", {}, R.POSITIONS[s].name))); return; }
    const count = sl.rev ? (pv.rev[R.POSITIONS[s].kind] || 0) : sl.speaks;
    const c = FX.card(cardOpts(sl.dx, sl.edition, { size: "xs", reversed: sl.rev, quiet: true }));
    row.append(h("button", { class: `sp-mini st-${sl.status}`, "data-pos": s, "aria-label": `${sl.position}: ${DX[sl.dx].name}. ${sl.why}`, onclick: () => spreadSheet(s) },
      h("span", { class: "sp-card" }, c), h("small", {}, sl.position), h("b", { class: "sp-count" + (sl.rev ? " rev" : "") }, String(count))));
  });
  row.append(h("span", { class: "spacer" }), candleButton(pv));
  return row;
}
function candleButton(pv) {
  const n = R.NUM.candles;
  return h("button", { class: "candles", "aria-label": `${pv.candles} of ${n} candles left`, onclick: () => candleSheet() },
    ...Array.from({ length: n }, (_, i) => h("i", { class: "candle" + (i < pv.candles ? " lit" : "") })));
}
function candleSheet() {
  const pv = R.previewSpread(run);
  sheet(h("div", { class: "sheet-body" },
    h("div", { class: "sheet-head" }, h("span", { class: "candles big", "aria-hidden": "true" }, ...Array.from({ length: R.NUM.candles }, (_, i) => h("i", { class: "candle" + (i < pv.candles ? " lit" : "") }))),
      h("div", {}, h("h3", {}, "Candles"), h("div", { class: "muted kind" }, `${pv.candles} of ${R.NUM.candles} left this Reading`))),
    h("p", { class: "effect" }, pv.candlesRule)));
}
/* One laid card: its rule, why it has or has not spoken, and what its marks do. All text from run.js. */
function spreadSheet(s) {
  const pv = R.previewSpread(run), sl = pv.slots[s];
  if (!sl) return;
  const c = FX.card(cardOpts(sl.dx, sl.edition, { size: "s", reversed: sl.rev, quiet: true }));
  sheet(h("div", { class: "sheet-body sp-sheet" },
    h("div", { class: "sheet-head" }, c,
      h("div", {}, h("div", { class: "muted kind" }, sl.position + (sl.rev ? ", reversed" : "")), h("h3", {}, DX[sl.dx].name), h("div", { class: "muted kind" }, sl.cat))),
    h("p", { class: "effect" }, sl.rule),
    h("p", { class: "sp-status st-" + sl.status }, sl.why),
    h("ul", { class: "sp-marks" }, sl.marks.map(m => h("li", {}, m.rule))),
    !sl.rev && sl.status !== "spent" && (s === "past" || s === "present") ? h("p", { class: "muted small" }, `${pv.candles} of ${R.NUM.candles} candles left. ${pv.candlesRule}`) : null,
    h("p", { class: "muted small" }, R.SPREAD_TEXT.touch)));
}

/* Bottom sheet: exact effect of a talisman or tincture, in one sentence. */
function itemSheet(type, id) {
  const T = type === "talisman" ? R.TALISMANS[id] : R.TINCTURES[id];
  const usable = type === "tincture" && run && !run.outcome && tinctureUsable(id);
  const pairs = type === "talisman" ? (T.pairs || []).map(p => R.TALISMANS[p].name) : [];
  sheet(h("div", { class: "sheet-body" },
    h("div", { class: "sheet-head" }, h("span", { class: "medal big" }, medalFace(id, type === "talisman" ? TAL_GLYPH[id] : TIN_GLYPH[id])),
      h("div", {}, h("h3", {}, T.name), h("div", { class: "muted kind" }, type === "talisman" ? "Talisman, always on" : "Tincture, single use"))),
    h("p", { class: "effect" }, T.desc),
    T.flavour ? h("p", { class: "flavour" }, T.flavour) : null,
    pairs.length ? h("p", { class: "muted pairs" }, "Works well with " + pairs.join(" and ") + ".") : null,
    type === "tincture" ? h("div", { class: "sheet-actions" },
      h("button", { class: "btn primary", disabled: !usable, onclick: () => { closeSheet(); sfx("tap"); dispatch({ t: "use", id }); } }, "Use it now"),
      !usable ? h("p", { class: "muted small" }, tinctureWhy(id)) : null) : null));
}
function tinctureUsable(id) {
  const enc = run.enc;
  if (R.TINCTURES[id].where === "case") {
    if (!(enc && enc.kind === "case" && !enc.done)) return false;
    if (id === "second_opinion" && enc.chapter) return false;
    return true;
  }
  if (id === "tonic") return run.hp < run.maxHp;
  return true;
}
function tinctureWhy(id) {
  if (R.TINCTURES[id].where === "case") return "Only during a consultation in progress.";
  if (id === "tonic") return "Composure is already full.";
  return "";
}
function sheet(body) {
  closeSheet();
  const s = h("div", { class: "sheet-wrap", onclick: e => { if (e.target === s) closeSheet(); } },
    h("div", { class: "sheet panel", role: "dialog", "aria-modal": "true" }, body, h("button", { class: "btn ghost close", onclick: closeSheet }, "Close")));
  document.body.append(s);
  FX.enter(s.firstChild);
  sfx("tap");
}
function closeSheet() { document.querySelectorAll(".sheet-wrap").forEach(e => e.remove()); }

function openMenu() {
  sheet(h("div", { class: "sheet-body menu" },
    h("h3", {}, "The table"),
    h("button", { class: "btn", onclick: () => { closeSheet(); go("deck"); } }, "The Deck"),
    h("button", { class: "btn", onclick: () => { closeSheet(); go("title"); } }, "Title"),
    h("button", { class: "btn", onclick: () => { closeSheet(); openFeedback(); } }, "Feedback"),
    settingsBlock(),
    run && !run.outcome ? h("button", { class: "btn danger", onclick: e => {
      if (e.target.dataset.sure) { closeSheet(); dispatch({ t: "abandon" }); return; }
      e.target.dataset.sure = 1; e.target.textContent = "Tap again to close the Reading";
    } }, "Close this Reading") : null));
}
function settingsBlock() {
  const row = (key, label) => {
    const box = h("input", { type: "checkbox", id: "set-" + key });
    box.checked = !!FX.settings[key];
    box.onchange = () => { FX.set(key, box.checked); sfx("tap"); };
    return h("label", { class: "toggle", for: "set-" + key }, box, h("span", {}, label));
  };
  return h("div", { class: "settings" }, row("sound", "Sound"), row("crt", "Film finish"), row("motion", "Motion"), namesChoice(), styleButton());
}
/* Card names: art first (the name on hover, focus or a held press) or always on the card. */
function namesChoice() {
  const opts = [["hover", "On hover"], ["always", "Always"]];
  const btns = opts.map(([v, label]) => h("button", { type: "button", role: "radio", class: "seg-opt", "data-v": v }, label));
  const draw = () => btns.forEach(b => { const on = (FX.settings.cardNames || "hover") === b.dataset.v; b.setAttribute("aria-checked", on ? "true" : "false"); b.classList.toggle("on", on); });
  btns.forEach(b => b.onclick = () => { FX.set("cardNames", b.dataset.v); sfx("tap"); draw(); });
  draw();
  return h("div", { class: "seg", role: "radiogroup", "aria-label": "Card names" }, h("span", { class: "seg-label", "aria-hidden": "true" }, "Card names"), ...btns);
}
const chooseDeckStyle = () => FX.chooseStyle({ nameFor: id => DX[id] ? { name: DX[id].name, cat: DX[id].cat } : null,
  goals: styleGoals(), onOpen: g => openBox(g), onWatch: g => openBox(g) });

/* ---------------- earned decks ----------------
   Night linocut is the starting deck; the others are earned (run.js STYLE_GOALS). A met goal
   leaves a sealed box: on the title, at the end of a Reading and in the chooser. She opens it
   when she chooses. Never on encounter screens. */
const styleGoals = () => R.styleProgress(meta, C, FX.art.shipped && FX.art.shipped.length ? FX.art.shipped : null);
const presented = new Set();   // boxes that have arrived this session: they wait, they do not arrive again
/* Her best five for the opening: holo, then foil, then the most recently won; unowned art fills the rest. */
function bestCards() {
  const rank = { holo: 0, foil: 1, plain: 2 };
  const recent = run && run.log ? run.log.cards.map(c => c.dx).reverse() : [];
  const owned = Object.keys(meta.deck).filter(id => DX[id]).map(Number)
    .sort((a, b) => (rank[meta.deck[a]] - rank[meta.deck[b]]) || ((recent.indexOf(a) < 0 ? 99 : recent.indexOf(a)) - (recent.indexOf(b) < 0 ? 99 : recent.indexOf(b))) || b - a)
    .slice(0, 5).map(id => ({ dx: id, name: DX[id].name, cat: DX[id].cat, edition: meta.deck[id] }));
  // unowned: art only, no name
  for (const d of C.dx) { if (owned.length >= 5) break; if (!meta.deck[d.id]) owned.push({ dx: d.id, cat: d.cat, edition: "plain", secret: true }); }
  return owned;
}
const SAMPLE = [[22, "holo"], [12, "holo"], [48, "foil"], [53, "foil"], [40, "plain"]];
function openBox(g, o = {}) {
  const cards = o.preview ? SAMPLE.filter(([id]) => DX[id]).map(([id, ed]) => ({ dx: id, name: DX[id].name, cat: DX[id].cat, edition: ed })) : bestCards();
  return FX.unbox({ style: g.style, name: g.name, cards, preview: !!o.preview, auto: !!o.auto, at: o.at,
    onOpened: () => { meta = R.openStyle(meta, g.style); store.set("meta", meta); FX.art.allow(meta.styles.opened); } })
    .then(how => {
      if (o.preview) return;
      if (screen === "title" || (screen === "run" && run && run.phase === "end")) render();
      if (how === "use") FX.setStyle(g.style);
    });
}
/* The boxes not yet opened, each with its progress; new pips fill, a newly met goal's box arrives.
   fromEnd: the end of a Reading (larger, with the rule under a sealed box). */
function styleBoxes(o = {}) {
  const gs = styleGoals().filter(g => g.state !== "opened" && (!o.only || o.only(g)));
  if (!gs.length) return null;
  const wrap = h("div", { class: "style-boxes" + (o.cls ? " " + o.cls : "") });
  const later = [];
  gs.forEach(g => {
    const box = FX.deckBox({ style: g.style, state: g.state, size: o.size || 54 });
    const m = g.state === "sealed" ? FX.meter(g, { fillFrom: g.seen }) : null;
    const waiting = g.state === "waiting";
    const item = h(waiting ? "button" : "div", { class: "style-box st-" + g.state, type: waiting ? "button" : null,
      "aria-label": g.name + (g.state === "sealed" ? ". " + g.rule + ` ${g.have} of ${g.need}.` : "") },
      box, h("span", { class: "sb-name", "aria-hidden": "true" }, g.name), o.rule && g.state === "sealed" ? h("span", { class: "sb-rule", "aria-hidden": "true" }, g.rule) : null, m);
    item.onclick = waiting ? () => { sfx("tap"); openBox(g); } : () => { sfx("tap"); chooseDeckStyle(); };
    if (waiting && !presented.has(g.style)) { presented.add(g.style); box.classList.add("pre-arrive"); later.push(() => FX.boxArrive(box)); }
    if (m && g.seen < g.have) later.push(() => m.fill(0));
    wrap.append(item);
  });
  // after the screen has settled: arrivals and fills, then she has seen them
  setTimeout(() => { later.forEach((f, i) => setTimeout(f, i * 260)); }, o.delay || 500);
  meta = R.markStylesSeen(meta, C); store.set("meta", meta);
  return wrap;
}
function styleButton() {
  if (!FX.art.available) return null;
  const cur = FX.art.styles.find(s => s.id === FX.art.current);
  return h("button", { class: "btn ghost small style-btn", onclick: () => { closeSheet(); sfx("tap"); chooseDeckStyle(); } },
    "Deck style", cur ? h("small", {}, " · " + cur.name) : null);
}
/* Offered once, gently, the first time printed art exists: a note on the title, never a modal. */
function styleOffer() {
  const open = FX.art.styles.filter(s => !FX.art.allowed || FX.art.allowed(s.id));
  if (PREVIEW || !FX.art.available || FX.settings.styleOffered || open.length < 2) return null;
  FX.set("styleOffered", true);
  const note = h("div", { class: "style-offer plate" },
    h("p", {}, "The deck has been printed in ", ["", "", "two", "three", "four"][open.length] || open.length, " styles."),
    h("div", { class: "row" },
      h("button", { class: "btn small", onclick: () => { note.remove(); chooseDeckStyle(); } }, "Choose a style"),
      h("button", { class: "btn ghost small", onclick: () => { note.remove(); sfx("tap"); } }, "Not now")));
  return note;
}

/* ---------------- title ---------------- */
function renderTitle(app) {
  FX.setMood("title");
  const active = run && !run.outcome;
  const depthPick = meta.depthUnlocked > 0 ? depthPicker() : null;
  const owned = Object.keys(meta.deck).length;
  app.append(h("section", { class: "title" },
    artUrl("extra:title") ? h("div", { class: "art-box title-art" }, FX.artImg("extra:title", "", { retina: true, eager: true })) : null,
    h("h1", { class: "h-title" }, "inadle"),
    h("p", { class: "h-sub" }, "A reading in diagnoses."),
    styleOffer(),
    h("div", { class: "title-actions" },
      active ? h("button", { class: "btn primary", onclick: () => go("run") }, "Continue the Reading") : null,
      h("button", { class: "btn" + (active ? "" : " primary"), onclick: e => {
        if (active && !e.target.dataset.sure) { e.target.dataset.sure = 1; e.target.textContent = "Tap again to close the Reading"; return; }
        beginReading();
      } }, active ? "Begin a new Reading" : "Begin a Reading"),
      depthPick,
      h("button", { class: "btn ghost", onclick: () => go("deck") }, `The Deck · ${owned} of ${C.dx.length}`),
      h("a", { class: "btn ghost", href: "#study" }, "Study")),
    PREVIEW ? null : styleBoxes({ cls: "title-boxes", size: 48 }),
    meta.readings ? h("p", { class: "muted record" }, `${meta.readings} reading${meta.readings === 1 ? "" : "s"} · ${meta.wins} won · streak ${meta.streak} · best streak ${meta.bestStreak}`) : null,
    h("div", { class: "title-foot" }, settingsBlock(), h("button", { class: "btn ghost small", onclick: openFeedback }, "Feedback")),
    h("p", { class: "muted disclaimer" }, "AI-written practice cases. Not clinical advice.")));
}
function depthPicker() {
  const wrap = h("div", { class: "depth plate" });
  const draw = () => {
    wrap.replaceChildren(h("div", { class: "depth-head" }, h("b", {}, "Depth"),
      h("span", { class: "depth-steps" }, ...Array.from({ length: meta.depthUnlocked + 1 }, (_, d) =>
        h("button", { class: "step" + (meta.depth === d ? " on" : ""), "aria-pressed": meta.depth === d ? "true" : "false", onclick: () => { meta.depth = d; store.set("meta", meta); sfx("tap"); draw(); } }, d ? ROMAN[d] : "0")))),
      meta.depth ? h("ul", { class: "depth-list" }, ...R.DEPTHS.slice(1, meta.depth + 1).map(x => h("li", {}, h("b", {}, x.name + ". "), x.desc))) : h("p", { class: "muted" }, "The table as it was first laid."));
  };
  draw();
  return wrap;
}
function beginReading() {
  run = R.newRun({ seed: Math.floor(Math.random() * 2 ** 31), meta, now: Date.now() });
  save(); sfx("deal");
  go("run");
}

/* ---------------- laying the spread ----------------
   Five dealt cards in a shallow fan; three places on a dark cloth. Pick a card up and set it down
   (tap, then tap a place; or drag). Tap a laid card to turn it reversed; the corner button takes it
   back. Every line about what a card will do comes from layPreview, so it cannot disagree with play. */
function renderLayBar(bar) {
  bar.append(h("div", { class: "bar-row" },
    h("button", { class: "icon-btn", "aria-label": "Menu", onclick: openMenu }, g("☰")),
    h("span", { class: "spacer" }),
    hearts(run.hp, run.maxHp),
    feedbackButton()));
}
/* A chapter's short label for a narrow line under a card: whole words, with soft hyphens at the joins
   of the long ones so a word that cannot fit breaks where a reader expects (never dots, never cut). */
const SHY = { Neurodevelopmental: "Neuro\u00addevelop\u00admental", Neurocognitive: "Neuro\u00adcognitive", Dissociative: "Dis\u00adsociative", Personality: "Person\u00adality", Elimination: "Elimi\u00adnation", Depressive: "Depres\u00adsive", Paraphilic: "Para\u00adphilic", "Sleep-Wake": "Sleep-Wake" };
const chapLabel = cat => { const s = FX.chapter(cat).short; return s ? (SHY[s] || s) : cat; };
const layChoice = () => Object.fromEntries(R.SLOTS.map(s => [s, lay.at[s] ? { dx: lay.at[s].dx, rev: !!lay.at[s].rev } : null]));
const laidAt = dx => R.SLOTS.find(s => lay.at[s] && lay.at[s].dx === dx) || null;
function renderLay(app) {
  FX.setMood("map");
  if (!lay || lay.seed !== run.seed) lay = { seed: run.seed, at: { past: null, present: null, future: null }, held: null, dealt: false };
  const firstTime = !(meta.tips && meta.tips.spread);
  const moving = () => FX.settings.motion;

  // "As last time": the cards she laid last Reading, where they were, if they have been dealt again.
  const last = meta.lastSpread;
  const again = last && R.SLOTS.some(s => last[s] && run.dealt.some(d => d.dx === last[s].dx)) ? h("button", { class: "btn ghost small", onclick: () => {
    R.SLOTS.forEach(s => { lay.at[s] = last[s] && run.dealt.some(d => d.dx === last[s].dx) ? { dx: last[s].dx, rev: !!last[s].rev } : null; });
    lay.held = null; sfx("deal"); update(true);
  } }, "As last time") : null;

  const head = h("header", { class: "lay-head" },
    h("div", { class: "lay-title" }, h("h2", { class: "screen-title" }, "The spread"), again),
    firstTime ? h("p", { class: "lede" }, "Five of your cards are dealt. Lay up to three, or none.") : null);

  // the cloth and its three places
  const seatsRow = h("div", { class: "places" }), linesBox = h("div", { class: "place-lines" });
  const cloth = h("div", { class: "cloth" }, seatsRow, linesBox);
  const places = {};
  R.SLOTS.forEach((s, i) => {
    const seat = h("div", { class: "seat", role: "button", tabindex: "0", "data-pos": s, "aria-label": R.POSITIONS[s].name },
      h("span", { class: "seat-mark", "aria-hidden": "true" }, ROMAN[i + 1]));
    const back = h("button", { class: "take-back", "aria-label": `Take back the ${R.POSITIONS[s].name} card`, onclick: e => { e.stopPropagation(); takeBack(s); } }, h("span", {}, g("×")));
    const chip = h("span", { class: "seat-chip" });
    const line = h("p", { class: "place-line", "aria-live": "polite" });
    seat.addEventListener("click", () => onSeat(s));
    seat.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSeat(s); } });
    seatsRow.append(h("div", { class: "place p-" + s },
      h("button", { class: "place-name", type: "button", "aria-label": `${R.POSITIONS[s].name}: what a card here does`, onclick: () => placeSheet(s) }, R.POSITIONS[s].name), h("div", { class: "seat-wrap" }, seat, back), chip));
    linesBox.append(line);
    places[s] = { seat, back, chip, line };
  });

  // the hand: one socket per dealt card, so a laid card leaves its gap and the others stay put
  const hand = h("div", { class: "hand", role: "group", "aria-label": "Your dealt cards" });
  const cards = {};
  const n = run.dealt.length;
  run.dealt.forEach((d, i) => {
    const k = i - (n - 1) / 2;
    const socket = h("div", { class: "socket", style: `--rot:${(k * 5).toFixed(1)}deg;--drop:${(k * k * 3.5).toFixed(1)}px` });
    const c = FX.card(cardOpts(d.dx, d.edition, { size: "s", mended: d.mended, sealed: d.sealed }));
    const ch = FX.chapter(DX[d.dx].cat);
    const w = h("div", { class: "lay-card", role: "button", tabindex: "0", "data-dx": d.dx }, c);
    socket.append(w, h("span", { class: "socket-chip", style: `color:${ch.light}` }, chapLabel(DX[d.dx].cat)));
    hand.append(socket);
    cards[d.dx] = { w, c, socket, rot: k * 5 };
    bindLayCard(w, d.dx);
  });

  const caption = h("p", { class: "lay-caption", "aria-live": "polite" });
  const none = h("button", { class: "btn ghost", onclick: () => commit(true) }, "Read without cards");
  const layBtn = h("button", { class: "btn primary", onclick: () => commit(false) }, "Lay");
  // caption above the hand: when it grows, the dock grows upwards and the cards under her thumb stay put
  const dock = h("div", { class: "dock lay-dock" }, caption, hand, h("div", { class: "dock-row lay-actions" }, none, layBtn));
  const sec = h("section", { class: "screen lay" }, head, cloth, dock);
  app.append(sec);

  function commit(empty) {
    meta.tips = meta.tips || {}; meta.tips.spread = 1; store.set("meta", meta);
    sfx(empty ? "tap" : "deal");
    const a = empty ? { t: "lay" } : { t: "lay", ...layChoice() };
    lay = null;
    dispatch(a);
  }
  function takeBack(s) { if (!lay.at[s]) return; lay.at[s] = null; sfx("tap"); update(true); }
  function setAt(s, dx) {
    const from = laidAt(dx);
    const prev = lay.at[s];
    const rev = from ? lay.at[from].rev : false;
    if (from) lay.at[from] = prev && prev.dx !== dx ? prev : null;   // moving between places swaps them
    lay.at[s] = { dx, rev };
    lay.held = null;
    sfx("knock");
  }
  function onSeat(s) {
    if (lay.held != null) { setAt(s, lay.held); update(true); return; }
    if (lay.at[s]) { turnOver(s); return; }
    caption.classList.remove("nudge"); void caption.offsetWidth; caption.classList.add("nudge");
  }
  function turnOver(s) { lay.at[s].rev = !lay.at[s].rev; sfx("flip"); update(false); }
  function tap(dx) {
    const s = laidAt(dx);
    if (lay.held != null) {
      if (lay.held === dx) lay.held = null;
      else if (s) { setAt(s, lay.held); }
      else { lay.held = dx; sfx("lift"); }
      update(true); return;
    }
    if (s) { turnOver(s); return; }
    lay.held = dx; sfx("lift"); update(false);
  }

  /* Drag: a ghost follows the finger; the card itself waits, hidden, where it was. */
  function bindLayCard(w, dx) {
    let st = null;
    // The gesture is followed on window, so it survives the card being hidden under its ghost.
    w.addEventListener("pointerdown", e => {
      if (e.button > 0 || st) return;
      st = { x: e.clientX, y: e.clientY, id: e.pointerId, drag: false, ghost: null };
      addEventListener("pointermove", move);
      addEventListener("pointerup", end);
      addEventListener("pointercancel", end);
    });
    w.addEventListener("dragstart", e => e.preventDefault());
    const move = e => {
      if (!st || e.pointerId !== st.id) return;
      const dx0 = e.clientX - st.x, dy0 = e.clientY - st.y;
      if (!st.drag && Math.hypot(dx0, dy0) > 9) {
        st.drag = true;
        const r = w.getBoundingClientRect();
        st.ghost = w.cloneNode(true);
        st.ghost.className = "lay-card lay-ghost";
        Object.assign(st.ghost.style, { left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
        st.ghost.querySelector(".tcard")?.style.setProperty("--w", r.width + "px");
        document.body.append(st.ghost);
        w.style.visibility = "hidden";
        lay.held = null; sfx("lift"); refresh();
      }
      if (st.drag) {
        st.ghost.style.transform = `translate(${dx0}px,${dy0}px) rotate(${Math.max(-8, Math.min(8, dx0 / 25)).toFixed(1)}deg) scale(1.06)`;
        const over = seatAt(e.clientX, e.clientY);
        R.SLOTS.forEach(s => places[s].seat.classList.toggle("over", s === over));
      }
    };
    const end = e => {
      if (!st || e.pointerId !== st.id) return;
      const was = st; st = null;
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", end);
      removeEventListener("pointercancel", end);
      // a press held long enough to read the name is a look, not a pick
      if (!was.drag) { if (e.type === "pointerup" && w.isConnected && !FX.wasHeld(w)) tap(dx); return; }
      const over = e.type === "pointerup" ? seatAt(e.clientX, e.clientY) : null;
      const from = was.ghost.getBoundingClientRect();
      was.ghost.remove();
      w.style.visibility = "";
      R.SLOTS.forEach(s => places[s].seat.classList.remove("over"));
      if (over) setAt(over, dx);
      else { const s = laidAt(dx); if (s) { lay.at[s] = null; sfx("tap"); } else sfx("knock"); }
      update(true, { [dx]: from });
    };
    w.addEventListener("click", e => e.stopPropagation());
    w.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); tap(dx); } });
  }
  function seatAt(x, y) {
    return R.SLOTS.find(s => { const r = places[s].seat.getBoundingClientRect(); return x >= r.left - 14 && x <= r.right + 14 && y >= r.top - 14 && y <= r.bottom + 14; }) || null;
  }

  /* Move each card to where the state says it is, with a FLIP so it travels there with weight. */
  function update(animate, firstRects = {}) {
    const first = {};
    if (animate && moving()) for (const d of run.dealt) first[d.dx] = firstRects[d.dx] || cards[d.dx].w.getBoundingClientRect();
    const rotOf = {};
    for (const d of run.dealt) {
      const { w, socket } = cards[d.dx];
      const s = laidAt(d.dx);
      rotOf[d.dx] = s ? 0 : cards[d.dx].rot;
      const target = s ? places[s].seat : socket;
      if (w.parentNode !== target) target.prepend(w);
    }
    refresh();
    if (!(animate && moving())) return;
    for (const d of run.dealt) {
      const { w } = cards[d.dx];
      const a = first[d.dx], b = w.getBoundingClientRect();
      if (!a || !b.width) continue;
      const tx = (a.left + a.width / 2) - (b.left + b.width / 2), ty = (a.top + a.height / 2) - (b.top + b.height / 2);
      if (Math.abs(tx) < 1 && Math.abs(ty) < 1) continue;
      const sc = a.width / b.width;
      w.animate([{ transform: `translate(${tx}px,${ty}px) scale(${sc.toFixed(3)})` }, { transform: "none" }], { duration: 460, easing: "cubic-bezier(.2,.9,.25,1.08)" });
      const sh = w.querySelector(".tc-shadow");
      if (sh) sh.animate([{ opacity: 0.6, transform: "translateY(14%) scale(1.1)" }, { opacity: 0, transform: "none" }], { duration: 460, easing: "ease-out" });
    }
  }
  /* Classes, lines and buttons from the current choice. */
  function refresh() {
    const pv = R.layPreview(run, layChoice(), env());
    const slots = (pv && pv.slots) || {};
    for (const d of run.dealt) {
      const { w, c } = cards[d.dx];
      const s = laidAt(d.dx);
      const rev = !!(s && lay.at[s].rev);
      c.setMarks({ reversed: rev });
      w.classList.toggle("held", lay.held === d.dx);
      w.classList.toggle("laid", !!s);
      w.setAttribute("aria-pressed", lay.held === d.dx ? "true" : "false");
      w.setAttribute("aria-label", `${DX[d.dx].name}, ${DX[d.dx].cat}` + (d.edition !== "plain" ? `, ${d.edition}` : "") + (s ? `, laid in the ${R.POSITIONS[s].name}${rev ? ", reversed" : ""}. Tap to turn it.` : lay.held === d.dx ? ", picked up. Tap a place." : ""));
    }
    R.SLOTS.forEach(s => {
      const P = places[s], sl = slots[s];
      P.seat.classList.toggle("filled", !!lay.at[s]);
      P.seat.classList.toggle("target", lay.held != null);
      P.back.hidden = !lay.at[s];
      P.chip.textContent = lay.at[s] ? chapLabel(DX[lay.at[s].dx].cat) : "";
      P.chip.style.color = lay.at[s] ? FX.chapter(DX[lay.at[s].dx].cat).light : "";
      // a line only under a place with a card on it; an empty place answers a tap on its name
      P.line.className = "place-line" + (sl && sl.rev ? " rev" : "");
      P.line.hidden = !sl;
      P.line.replaceChildren(...(sl ? [h("b", { class: "pl-name" }, R.POSITIONS[s].name + " "), sl.rule, !sl.rev ? h("span", { class: "pl-why" }, " " + sl.why) : null].filter(Boolean) : []));
    });
    const count = R.SLOTS.filter(s => lay.at[s]).length;
    linesBox.hidden = !count;
    layBtn.disabled = !count;
    layBtn.textContent = count ? `Lay ${count}` : "Lay";
    drawCaption();
  }
  /* The caption: the card she is looking at (held press, keyboard focus, a hover with no room on
     the card), else the card in hand, by name; how to lay is said only the first time. The line
     keeps its height, so a name arriving moves nothing. */
  let looking = null, shownName = undefined;
  function drawCaption() {
    const name = looking != null ? looking : lay.held != null ? DX[lay.held].name : null;
    const how = firstTime ? (R.SLOTS.some(s => lay.at[s]) ? "Tap a laid card to turn it reversed." : "Tap a card, then a place. Or drag it.") : "";
    const key = name ? "n:" + name : "h:" + how;
    if (key === shownName) return;
    shownName = key;
    if (name) caption.replaceChildren(h("span", { class: "cap-name" }, h("b", {}, name)));
    else caption.replaceChildren(how ? h("span", {}, how) : "");
  }
  sec.addEventListener("tc-name", e => {
    const d = e.detail;
    looking = d.on && (d.via !== "hover" || !d.fit) ? d.name : null;
    drawCaption();
  });

  update(false);
  if (!lay.dealt) { lay.dealt = true; FX.deal([...hand.querySelectorAll(".lay-card")], { stagger: 90, from: "below" }); }
  ctx.ref = "spread"; ctx.state = { dealt: run.dealt.map(d => DX[d.dx].name), laid: layChoice() };
}

/* A place's rule, on demand: upright and reversed, in run.js's words. */
function placeSheet(s) {
  const P = R.POSITIONS[s];
  sheet(h("div", { class: "sheet-body" }, h("h3", {}, P.name), h("p", { class: "effect" }, P.rule), h("p", { class: "muted" }, P.reversed(1)), h("p", { class: "muted small" }, R.SPREAD_TEXT.touch)));
}

/* ---------------- reward: choose a talisman ---------------- */
function renderReward(app) {
  FX.setMood("map");
  const list = h("div", { class: "talisman-choice" }, run.reward.options.map(id => {
    const T = R.TALISMANS[id];
    return h("button", { class: "tal plate", onclick: () => { sfx("reveal"); dispatch({ t: "choose", id }); } },
      h("span", { class: "medal big" }, medalFace(id, TAL_GLYPH[id])),
      h("span", { class: "tal-text" }, h("b", {}, T.name), h("span", { class: "effect" }, T.desc),
        (T.pairs || []).filter(p => run.talismans.includes(p)).length ? h("span", { class: "pairs" }, "Works with your " + T.pairs.filter(p => run.talismans.includes(p)).map(p => R.TALISMANS[p].name).join(" and ") + ".") : null));
  }));
  app.append(h("section", { class: "screen reward" }, h("h2", { class: "screen-title" }, "Take one"), list,
    h("div", { class: "dock" }, h("button", { class: "btn ghost", onclick: () => dispatch({ t: "skip" }) }, "Skip"))));
  FX.deal(list.children, { stagger: 90 });
  ctx.ref = "reward"; ctx.state = { options: run.reward.options };
}

/* ---------------- the spread ---------------- */
function renderMap(app) {
  FX.setMood("map");
  const reach = R.reachable(run);
  const W = 100, rowH = 132, top = 64;
  const H = top * 2 + rowH * R.ROWS;
  const pos = n => ({ x: 50 + (n.col - (n.of - 1) / 2) * 30, y: top + (R.ROWS - n.row) * rowH });
  const board = h("div", { class: "spread", style: `height:${H}px` });
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.setAttribute("preserveAspectRatio", "none"); svg.setAttribute("class", "threads");
  const visited = new Set(run.visited);
  run.map.nodes.forEach(n => n.next.forEach(id => {
    const m = R.nodeOf(run, id), a = pos(n), b = pos(m);
    const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
    line.setAttribute("x1", a.x); line.setAttribute("y1", a.y); line.setAttribute("x2", b.x); line.setAttribute("y2", b.y);
    line.setAttribute("vector-effect", "non-scaling-stroke");
    const walked = visited.has(n.id) && visited.has(m.id) && run.visited.indexOf(m.id) === run.visited.indexOf(n.id) + 1;
    const open = (n.id === run.at || (!run.at && false)) && reach.includes(m.id);
    line.setAttribute("class", walked ? "walked" : open ? "open" : "");
    svg.append(line);
  }));
  // Future has spoken: the whole next row is open. Faint threads show the steps off the usual path.
  const cur = run.at ? R.nodeOf(run, run.at) : null;
  if (cur && run.spread && run.spread.wide) reach.filter(id => !cur.next.includes(id)).forEach(id => {
    const a = pos(cur), b = pos(R.nodeOf(run, id));
    const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
    line.setAttribute("x1", a.x); line.setAttribute("y1", a.y); line.setAttribute("x2", b.x); line.setAttribute("y2", b.y);
    line.setAttribute("vector-effect", "non-scaling-stroke");
    line.setAttribute("class", "open wide");
    svg.append(line);
  });
  board.append(svg);
  const touches = {};
  const touchOf = kind => touches[kind] || (touches[kind] = R.encounterTouches(run, kind));
  let focus = null;
  run.map.nodes.forEach(n => {
    const p = pos(n);
    const isVisited = visited.has(n.id), canGo = reach.includes(n.id), here = n.id === run.at;
    const label = R.KIND_LABEL[n.kind];
    const et = run.spread && !isVisited ? touchOf(n.kind) : null;
    const rev = !!(et && et.reversed);
    const caseDx = isVisited && (n.kind === "case" || n.kind === "final") ? visitedCase(n.id) : null;
    const c = FX.card(caseDx != null ? cardOpts(caseDx, "plain", { size: "xs" })
      : { name: label, size: "xs", faceDown: !isVisited, artKey: artUrl("extra:node_" + n.kind) ? "extra:node_" + n.kind : n.kind === "final" ? "extra:boss" : null });
    const medal = c.querySelector(".tc-medal span"); if (medal) { medal.textContent = g(KIND_GLYPH[n.kind]); medal.style.fontFamily = "var(--font-glyph)"; medal.style.fontSize = "1.9em"; }
    const pips = canGo && et && et.positions.length ? h("span", { class: "node-pips", "aria-hidden": "true" },
      et.positions.map(x => h("i", { class: "pip-" + x.position }, ROMAN[R.SLOTS.indexOf(x.position) + 1]))) : null;
    const node = h("button", { class: `node k-${n.kind}` + (canGo ? " reach" : "") + (isVisited ? " seen" : "") + (here ? " here" : "") + (!canGo && !isVisited ? " far" : "") + (rev ? " rev" : ""),
      style: `left:${p.x}%;top:${p.y}px`, disabled: !canGo,
      "aria-label": `${label}${rev ? ", read reversed" : ""}${canGo ? ", open" : isVisited ? ", visited" : ""}${pips ? ". " + et.positions.map(x => `${R.POSITIONS[x.position].name} wakes on ${x.how}`).join("; ") : ""}` },
      pips, c, h("span", { class: "node-label" }, h("i", { class: "nl-glyph", "aria-hidden": "true" }, g(KIND_GLYPH[n.kind])), label));
    if (canGo) {
      node.onclick = async () => {
        board.querySelectorAll(".node").forEach(b => b.disabled = true);
        sfx("step");
        // The chosen card comes up off the table and turns to show what it is.
        if (!isVisited) await FX.pick(c);
        dispatch({ t: "step", node: n.id });
      };
      if (!focus) focus = node;
    }
    if (here && !focus) focus = node;
    board.append(node);
  });
  const tip = run.first && !run.at ? h("p", { class: "lede center" }, "The table is laid. Every card shows what it is; the glowing ones are open to you. Begin at the bottom.") : null;
  // A reversed encounter is a cost: say it before she steps in, and only when one is open to her.
  // (Which positions a node could wake is shown by its pips; the wording is in their aria-labels.)
  let dock = null;
  if (run.spread) {
    const kinds = [...new Set(reach.map(id => R.nodeOf(run, id).kind))].filter(k => touchOf(k).reversed);
    if (kinds.length) dock = h("div", { class: "dock map-dock" }, h("ul", { class: "touches" }, kinds.map(k =>
      h("li", { class: "rev" }, h("span", { class: "tk" }, g(KIND_GLYPH[k]), " ", R.KIND_LABEL[k]), h("span", { class: "tt" }, touchOf(k).text)))));
  }
  app.append(h("section", { class: "screen map" }, tip, board, dock));
  requestAnimationFrame(() => focus?.scrollIntoView({ block: "center", behavior: "instant" }));
  ctx.ref = "map"; ctx.state = { at: run.at, reachable: reach };
}
function visitedCase(nodeId) {
  // Content days are consumed in order; find which case day this node used.
  const caseNodes = run.visited.filter(id => { const k = R.nodeOf(run, id).kind; return k === "case" || k === "final"; });
  const i = caseNodes.indexOf(nodeId);
  const day = run.used.case[i];
  return day != null ? C.days[day].case.dx : null;
}

/* ---------------- encounters ---------------- */
function renderEncounter(app, r, send) {
  const enc = r.enc;
  if (!enc) return;
  const mood = { case: enc.final ? "boss" : "encounter", groups: "encounter", duel: "encounter", rest: "rest", shop: "shop", event: "map" }[enc.kind];
  FX.setMood(mood);
  ({ case: renderCase, groups: renderGroups, duel: renderDuel, rest: renderRest, shop: renderShop, event: renderEvent }[enc.kind])(app, r, send);
  if (!r.study) {
    ctx.run = { depth: r.depth, row: r.at ? R.nodeOf(r, r.at).row + 1 : 0, hp: `${r.hp}/${r.maxHp}`, insight: r.insight, talismans: r.talismans, tinctures: r.tinctures, node: enc.kind + (enc.final ? " (Grand Rounds)" : "") };
  }
}
const TIPS = {
  case: "Name the diagnosis. Your first wrong guess is free, and a guess in the right chapter costs nothing.",
  groups: "Four diagnoses, four features each. The first mistake is free.",
  duel: "Pick the better fit. The first miss is free; four of five earns a talisman.",
};
function tipFor(r, kind) {
  if (r.study || !r.first || !TIPS[kind]) return null;
  meta.tips = meta.tips || {};
  if (meta.tips[kind] && meta.tips[kind] !== r.enc.node) return null;
  if (!meta.tips[kind]) { meta.tips[kind] = r.enc.node; store.set("meta", meta); }
  return h("p", { class: "tip" }, TIPS[kind]);
}
/* Why the last thing happened, at the moment it happened: the latest note only (a card speaking wins),
   in a reserved slot so its arrival moves nothing, and it fades. */
function ruleNotes(r) {
  let notes = (r.log && r.log.notes) || [];
  // the reversed line already stands under the heading for the whole encounter
  if (r.enc && r.enc.reversed) notes = notes.filter(t => t !== R.SPREAD_TEXT.enterReversed[r.enc.kind]);
  const said = r === run && speak ? speak.lines : null;
  const t = (said && notes.find(x => said.has(x))) || notes[notes.length - 1];
  const box = h("div", { class: "rule-notes", "aria-live": "polite" });
  if (t) box.append(said && said.has(t) ? h("p", { class: "rule-note speak fade" }, h("i", { class: "speak-card", "aria-hidden": "true" }), said.get(t)) : h("p", { class: "rule-note fade" }, t));
  return box;
}
function encHead(title, sub, r) {
  return h("header", { class: "enc-head" }, h("h2", { class: "screen-title" }, title), sub ? h("p", { class: "enc-sub" }, sub) : null, r ? revLine(r) : null);
}
/* A reversed encounter says so from the first moment to the last, in the same place, above the puzzle. */
function revLine(r) {
  const enc = r.enc;
  if (!enc || !enc.reversed || r.study) return null;
  const s = R.SLOTS.find(x => R.POSITIONS[x].kind === enc.kind);
  const sl = r.spread && r.spread[s];
  const c = sl ? FX.card(cardOpts(sl.dx, sl.edition, { size: "xs", reversed: true, quiet: true })) : null;
  return h("p", { class: "rev-line" }, c ? h("span", { class: "rev-card" }, c) : null,
    h("span", { "aria-label": (sl ? `${DX[sl.dx].name}, reversed in the ${R.POSITIONS[s].name}. ` : "") + R.SPREAD_TEXT.enterReversed[enc.kind] }, R.SPREAD_TEXT.enterReversed[enc.kind]));
}
function continueButton(r, send, label) {
  if (r.study) return studyNextButton();
  const end = r.enc.kind === "case" && r.enc.final && r.enc.won && !r.outcome ? "Close the Reading" : r.outcome ? "Continue" : label || "Continue";
  return h("button", { class: "btn primary", onclick: () => { sfx("tap"); send({ t: "done" }); } }, end);
}

/* Consultation */
function renderCase(app, r, send) {
  const enc = r.enc, c = C.days[enc.day].case, ans = DX[c.dx];
  const title = enc.final ? "Grand Rounds" : "Consultation";
  const sub = enc.final ? "The examiner is unforgiving: no free guess, no glancing miss." : r.study ? "No stakes." : null;
  const sec = h("section", { class: "screen enc case" + (enc.final ? " final" : "") }, encHead(title, sub, r),
    enc.final && artUrl("extra:boss") ? h("div", { class: "art-box boss-art" }, FX.artImg("extra:boss", "", { retina: true, eager: true })) : null,
    tipFor(r, "case"));
  if (enc.chapter && !enc.done) { const ch = FX.chapter(ans.cat); sec.append(h("p", { class: "chapter-hint" }, h("span", { class: "chip", style: `--chip:${ch.color}` }, `${ch.numeral} · ${ans.cat}`), " Second Opinion")); }

  const shown = enc.done ? enc.max : enc.shown;
  const list = h("ol", { class: "clues scroll-text" });
  for (let i = 0; i < enc.max; i++) {
    if (i < shown) list.append(h("li", { class: "clue" + (i === shown - 1 && !enc.done && i >= enc.open ? " new" : "") }, h("span", { class: "n" }, i + 1), h("span", { class: "t" }, c.clues[i]),
      enc.done && c.notes ? h("span", { class: "why" }, c.notes[i]) : null));
    else list.append(h("li", { class: "clue hidden", "aria-label": `Clue ${i + 1}, not yet revealed` }, h("span", { class: "n" }, i + 1), h("span", { class: "t" }, "")));
  }

  if (enc.done) {
    const won = enc.won;
    const ed = won ? (r.study ? "plain" : R.editionFor(r, enc.shown, enc.final)) : null;
    sec.append(h("div", { class: "result plate" + (won ? " win" : "") },
      h("h2", {}, ans.name),
      h("p", { class: "sub" }, won ? `Named on clue ${r.study ? enc.tries.length : enc.shown}${ed && ed !== "plain" ? " · " + ed : ""}` : "Out of clues", " · ", ans.cat),
      h("p", {}, c.why),
      c.key ? h("p", { class: "key" }, c.key) : null,
      r.study ? h("button", { class: "btn ghost small", onclick: e => share(e.target, caseShare(c, enc)) }, "Copy result") : null));
  }
  sec.append(list);

  const tries = (enc.costs && enc.costs.length ? enc.costs : enc.tries.filter(t => t !== c.dx).map(dx => ({ dx, same: DX[dx].cat === ans.cat }))).filter(t => t.dx !== c.dx);
  if (tries.length) sec.append(h("ul", { class: "tries" }, tries.map(t => h("li", { class: t.same ? "near" : "" },
    h("span", {}, DX[t.dx].name),
    h("span", { class: "tag" }, r.study ? (t.same ? "right chapter" : "") : t.cost ? h("span", { class: "lost" }, h("i", { class: "heart" }), "−" + t.cost) : (CAUSE_SHORT[t.cause] || (t.same ? "right chapter" : "")))))));

  const dock = h("div", { class: "dock" }, ruleNotes(r));
  if (!enc.done) {
    let hl = undefined, box = null;
    const chip = r.study ? null : costChip();
    // The chip follows the highlighted option, so a Past card's cover is shown before she commits.
    const showCost = d => {
      if (r.study || d === hl) return;
      hl = d;
      const p = R.previewCase(r, d ? d.cat : null);
      box?.classList.toggle("risky", p.other.cost > 0);
      if (chip) fillCostChip(chip, d);
    };
    box = guessBox(enc.tries, id => { sfx("tap"); send({ t: "guess", dx: id }); setTimeout(() => $("#guess")?.focus(), 0); }, !r.study && R.previewCase(r).other.cost > 0,
      r.study ? {} : { onHighlight: showCost, tag: pastTag });
    dock.append(h("div", { class: "guess-row" }, box, chip));
    showCost(null);
  } else dock.append(continueButton(r, send));
  sec.append(dock);
  app.append(sec);

  ctx.ref = `case=${c.id} dx=${c.dx} model=${c.model || "?"}`;
  ctx.state = { guesses: enc.tries.map(t => DX[t].name), finished: enc.done, won: enc.won, cluesShown: shown, final: !!enc.final };
  ctx.items = c.clues.slice(0, shown).map((t, i) => ({ label: `Clue ${i + 1}`, text: t }));
  if (enc.done) ctx.items.unshift({ label: "Answer and explanation", text: ans.name + ": " + c.why });
}
function caseShare(c, enc) {
  const sq = enc.tries.map(t => t === c.dx ? "🟩" : DX[t].cat === DX[c.dx].cat ? "🟨" : "⬜").join("");
  return `inadle case #${C.days.findIndex(d => d.case === c) + 1} · ${enc.won ? enc.tries.length : "X"}/6\n${sq}`;
}
function guessBox(used, onPick, risky, o = {}) {
  const wrap = h("div", { class: "guess" + (risky ? " risky" : "") });
  const input = h("input", { id: "guess", placeholder: "Your diagnosis…", autocomplete: "off", autocapitalize: "off", spellcheck: "false", enterkeyhint: "go", "aria-label": "Guess a diagnosis" });
  const menu = h("ul", { role: "listbox" });
  let opts = [], on = 0;
  const all = C.dx.filter(d => !used.includes(d.id)).sort((a, b) => a.name.localeCompare(b.name));
  const draw = () => {
    menu.replaceChildren(...opts.map((d, i) => {
      const tag = o.tag ? o.tag(d) : null;
      return h("li", { role: "option", class: (i === on ? "on" : "") + (tag ? " past" : ""), "aria-selected": i === on ? "true" : "false",
        onpointerenter: e => { if (e.pointerType === "mouse" && on !== i) { on = i; draw(); } },
        onmousedown: e => { e.preventDefault(); onPick(d.id); } }, d.name, h("small", {}, d.cat, tag ? h("span", { class: "opt-past" }, " · " + tag) : null));
    }));
    menu.hidden = !opts.length;
    if (o.onHighlight) o.onHighlight(opts[on] || null);
  };
  input.addEventListener("input", () => {
    const words = input.value.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    // Rank whole-word starts above mid-word hits: with composure at stake, "tic" must offer the tic
    // disorders first, not "Brief Psychotic Disorder".
    const score = d => {
      const n = (d.name + " " + (d.alt || "")).toLowerCase();
      if (!words.every(w => n.includes(w))) return -1;
      const starts = words.filter(w => new RegExp("(^|[^a-z0-9])" + w).test(n)).length;
      return starts * 2 + (n.startsWith(words[0]) ? 1 : 0);
    };
    opts = words.length ? all.map(d => [score(d), d]).filter(x => x[0] >= 0).sort((a, b) => b[0] - a[0]).map(x => x[1]).slice(0, 8) : [];
    on = 0; draw();
  });
  input.addEventListener("keydown", e => {
    if (e.key === "ArrowDown") { on = Math.min(on + 1, opts.length - 1); draw(); e.preventDefault(); }
    else if (e.key === "ArrowUp") { on = Math.max(on - 1, 0); draw(); e.preventDefault(); }
    else if (e.key === "Enter" && opts[on]) onPick(opts[on].id);
    else if (e.key === "Escape") { opts = []; draw(); }
  });
  input.addEventListener("blur", () => setTimeout(() => { opts = []; draw(); }, 100));
  menu.hidden = true;
  wrap.append(menu, input);
  return wrap;
}

/* Sorting */
function renderGroups(app, r, send) {
  const enc = r.enc, grp = C.days[enc.day].groups;
  const order = r.study ? R.groupsOrder(C, enc.day) : R.boardOrder(C, enc);
  const sec = h("section", { class: "screen enc groups" }, encHead("Sorting", r.study ? "No stakes." : null, r), tipFor(r, "groups"));
  const solved = h("div", { class: "solved" });
  const showGroups = enc.done ? [...enc.found, ...[0, 1, 2, 3].filter(i => !enc.found.includes(i))] : enc.found;
  showGroups.forEach(gi => {
    const ch = FX.chapter(DX[grp[gi].dx].cat);
    solved.append(h("div", { class: "band" + (enc.found.includes(gi) ? "" : " missed"), style: `--band:${ch.color}` },
      h("b", {}, DX[grp[gi].dx].name), h("span", {}, grp[gi].tiles.join(" · "))));
  });
  sec.append(solved);
  const dock = h("div", { class: "dock" }, ruleNotes(r));
  if (!enc.done) {
    const grid = h("div", { class: "grid" });
    order.filter(o => !enc.found.includes(o.gi)).forEach(o => {
      const b = h("button", { class: "tile plate" + (enc.sel.includes(o.t) ? " sel" : "") }, h("span", {}, o.t));
      b.onclick = () => {
        sfx("tap");
        send({ t: "tile", tile: o.t });
      };
      grid.append(b);
    });
    sec.append(grid);
    const allowed = enc.allowed;
    const pips = h("span", { class: "pips", role: "img", "aria-label": `${allowed - enc.miss} mistakes left of ${allowed}` }, ...Array.from({ length: allowed }, (_, i) => h("i", { class: i < allowed - enc.miss ? "" : "gone" })));
    dock.append(h("div", { class: "dock-row" }, pips, r.study ? null : costChip(), h("span", { class: "spacer" }),
      h("button", { class: "btn", disabled: !enc.sel.length, onclick: () => send({ t: "clear" }) }, "Clear"),
      h("button", { class: "btn primary", disabled: enc.sel.length !== 4, onclick: () => send({ t: "submit" }) }, "Submit")));
  } else {
    const won = enc.won;
    const em = ["🟨", "🟦", "🟩", "🟪"];
    const res = h("div", { class: "result plate" + (won ? " win" : "") }, h("h2", {}, won ? "Sorted" : "The board is closed"),
      h("p", { class: "sub" }, won ? `${enc.miss} mistake${enc.miss === 1 ? "" : "s"}` : `${enc.found.length} of 4 found`));
    if (won && !r.study) {
      const row = h("div", { class: "card-row" }, grp.map(x => FX.card(cardOpts(x.dx, meta.deck[x.dx] || "plain", { size: "xs", quiet: true }))));
      res.append(row); setTimeout(() => FX.deal(row.children, { stagger: 80 }), 50);
    }
    if (r.study) res.append(h("button", { class: "btn ghost small", onclick: e => share(e.target, `inadle groups #${enc.day + 1}\n` + enc.log.map(x => x.map(i => em[i]).join("")).join("\n")) }, "Copy result"));
    sec.insertBefore(res, solved);
    dock.append(continueButton(r, send));
  }
  sec.append(dock);
  app.append(sec);
  ctx.ref = "groups=" + grp.map(x => x.dx).join(",") + ` model=${C.models?.tiles || "?"}`;
  ctx.state = { found: enc.found.map(i => DX[grp[i].dx].name), mistakes: enc.miss, selected: enc.sel, finished: enc.done };
  ctx.items = [{ label: "The whole board", text: "" }, ...order.map(o => ({ label: "Tile: " + o.t, text: o.t }))];
}

/* Differential */
function renderDuel(app, r, send) {
  const enc = r.enc, rounds = C.days[enc.day].duel;
  const sec = h("section", { class: "screen enc duel" }, encHead("Differential", r.study ? "No stakes." : null, r), tipFor(r, "duel"));
  sec.append(h("div", { class: "progress", role: "img", "aria-label": `Round ${Math.min(enc.pos + 1, rounds.length)} of ${rounds.length}` },
    enc.order.map((ri, k) => h("i", { class: enc.picks[ri] != null ? (enc.picks[ri] === rounds[ri].answer ? "ok" : "no") : k === enc.pos ? "cur" : "" }))));
  const dock = h("div", { class: "dock" }, ruleNotes(r));
  if (enc.done) {
    const score = rounds.filter((x, i) => enc.picks[i] === x.answer).length;
    sec.append(h("div", { class: "result plate" + (score >= 4 ? " win" : "") }, h("h2", {}, `${score} of ${rounds.length}`),
      ...rounds.map((rd, i) => h("p", { class: "duel-line" }, h("b", {}, (enc.picks[i] === rd.answer ? "✓ " : "✗ ") + DX[rd.answer].name), " over ", DX[rd.other].name, ". ", h("span", { class: "muted" }, rd.disc))),
      r.study ? h("button", { class: "btn ghost small", onclick: e => share(e.target, `inadle duel #${enc.day + 1} · ${score}/${rounds.length}\n` + rounds.map((x, i) => enc.picks[i] === x.answer ? "🟩" : "🟥").join("")) }, "Copy result") : null));
    // a right pick names the diagnosis, so its card is kept: show them together, held at their edition
    const named = r.study ? [] : rounds.filter((x, i) => enc.picks[i] === x.answer).map(x => x.answer);
    if (named.length) {
      const row = h("div", { class: "card-row" }, named.map(dx => FX.card(cardOpts(dx, meta.deck[dx] || "plain", { size: "xs", quiet: true }))));
      sec.append(row);
      setTimeout(() => FX.deal(row.children, { stagger: 80 }), 50);
    }
    dock.append(continueButton(r, send, enc.reward ? "Choose a talisman" : null));
    ctx.items = rounds.map((x, i) => ({ label: `Round ${i + 1}: ${DX[x.answer].name} vs ${DX[x.other].name}`, text: x.vignette }));
  } else {
    const ri = enc.order[enc.pos], rd = rounds[ri];
    const answered = enc.picks[ri] != null;
    const opts = R.seededShuffle([rd.answer, rd.other], enc.day * 31 + ri);
    sec.append(h("div", { class: "vignette scroll-text" }, rd.vignette));
    sec.append(h("div", { class: "choices" }, opts.map(id => {
      let cls = "choice plate";
      if (answered) cls += id === rd.answer ? " right" : enc.picks[ri] === id ? " wrong" : "";
      return h("button", { class: cls, disabled: answered, onclick: () => { sfx("tap"); send({ t: "pick", dx: id }); } }, DX[id].name);
    })));
    if (answered) {
      sec.append(h("p", { class: "settle scroll-text" }, h("b", {}, enc.picks[ri] === rd.answer ? "Right. " : "Not quite. "), rd.disc));
      dock.append(h("button", { class: "btn primary", onclick: () => { sfx("tap"); send({ t: "next" }); } }, enc.pos + 1 < rounds.length ? "Next vignette" : "See the score"));
    } else {
      const chip = r.study ? null : costChip(); if (chip) dock.append(h("div", { class: "dock-row" }, chip));
      if (!r.study && r.talismans.includes("magnifier") && !enc.aside && enc.pos < rounds.length - 1)
        dock.append(h("button", { class: "btn ghost small", onclick: () => send({ t: "aside" }) }, "Magnifier: set this round aside"));
    }
    ctx.items = [{ label: `Round ${ri + 1} vignette`, text: rd.vignette }, ...(answered ? [{ label: `Round ${ri + 1} explanation`, text: rd.disc }] : [])];
    ctx.ref = `duel=${rd.id || rd.answer + "-" + rd.other} round=${ri + 1} model=${C.models?.duel || "?"}`;
  }
  sec.append(dock);
  app.append(sec);
  ctx.state = { picks: enc.picks.map(p => p != null ? DX[p].name : null), round: enc.pos + 1 };
  if (!ctx.ref) ctx.ref = "duel=" + rounds.map(x => x.id || x.answer + "-" + x.other).join(",");
}

/* Respite */
function renderRest(app, r, send) {
  const enc = r.enc;
  const sec = h("section", { class: "screen enc rest" }, encHead("Respite"));
  const wrongs = r.log.wrong.filter(w => !r.log.reflected.includes(w.dx));
  if (!enc.done) {
    const restBtn = h("button", { class: "option plate", onclick: () => send({ t: "rest" }) },
      h("b", {}, "Rest"), h("span", {}, r.hp >= r.maxHp ? `Composure is full: gain ${R.NUM.restFullInsight} insight instead.` : `Restore ${Math.min(R.NUM.restHeal, r.maxHp - r.hp)} composure.`));
    // Reflect appears only when there is something to reflect on; Rest is always there, so this room always has a way out.
    const reflect = wrongs.length ? h("div", { class: "option plate" }, h("b", {}, "Reflect"),
      h("span", {}, `Review a card you missed for ${R.NUM.reflectInsight} insight.`),
      h("div", { class: "reflect-list" }, wrongs.map(w => h("button", { class: "btn", onclick: () => send({ t: "reflect", dx: w.dx }) }, DX[w.dx].name)))) : null;
    sec.append(h("div", { class: "options" }, restBtn, reflect));
  } else if (enc.choice === "reflect") {
    const k = R.keyFor(C, enc.dx);
    const c = FX.card(cardOpts(enc.dx, meta.deck[enc.dx] || "plain", { size: "m", quiet: true, back: { heading: DX[enc.dx].name, text: k.key } }));
    sec.append(h("div", { class: "reflect-out" }, c, h("div", { class: "scroll-text" }, h("p", {}, h("b", {}, DX[enc.dx].name)), h("p", {}, k.key), k.why ? h("p", { class: "muted" }, k.why) : null)));
  }
  const dock = h("div", { class: "dock" }, ruleNotes(r));
  if (enc.done) dock.append(continueButton(r, send));
  sec.append(dock);
  app.append(sec);
  ctx.ref = "rest";
}

/* The Apothecary */
function renderShop(app, r, send) {
  const enc = r.enc;
  const sec = h("section", { class: "screen enc shop" }, encHead("The Apothecary"));
  const list = h("div", { class: "stock" });
  enc.stock.forEach((it, i) => {
    const p = R.price(r, it.base);
    let name, desc, icon;
    if (it.type === "talisman") { name = R.TALISMANS[it.id].name; desc = R.TALISMANS[it.id].desc; icon = TAL_GLYPH[it.id]; }
    else if (it.type === "tincture") { name = R.TINCTURES[it.id].name; desc = R.TINCTURES[it.id].desc; icon = TIN_GLYPH[it.id]; }
    else if (it.type === "heal") { name = "A quiet word"; desc = "Restore 1 composure."; icon = "♥"; }
    else { name = "A proper night's sleep"; desc = "Gain 1 maximum composure and restore 1."; icon = "☾"; }
    let why = "";
    if (it.sold) why = "Bought";
    else if (r.insight < p) why = `${p - r.insight} insight short`;
    else if (it.type === "tincture" && r.tinctures.length >= R.TINCTURE_CAP) why = "Bag full";
    else if (it.type === "heal" && r.hp >= r.maxHp) why = "Composure full";
    list.append(h("div", { class: "ware plate" + (it.sold ? " sold" : "") },
      h("span", { class: "medal" + (it.type === "tincture" ? " vialish" : "") }, it.type === "talisman" || it.type === "tincture" ? medalFace(it.id, icon) : g(icon)),
      h("span", { class: "ware-text" }, h("b", {}, name), h("span", {}, desc)),
      h("button", { class: "btn buy", disabled: !!why, "aria-label": `Buy ${name} for ${p} insight`, onclick: () => send({ t: "buy", i }) },
        it.sold ? "Bought" : h("span", { class: "price" }, h("i", { class: "coin" }), p)),
      why && !it.sold ? h("small", { class: "why-not" }, why) : null));
  });
  sec.append(list);
  sec.append(h("div", { class: "dock" }, ruleNotes(r), continueButton(r, send, "Leave")));
  app.append(sec);
  ctx.ref = "shop"; ctx.state = { stock: enc.stock.map(s => s.id + (s.sold ? "*" : "")) };
}

/* Crossroads */
function renderEvent(app, r, send) {
  const enc = r.enc, ev = R.EVENTS.find(e => e.id === enc.id);
  const sec = h("section", { class: "screen enc event" }, encHead("Crossroads", ev.title));
  sec.append(h("div", { class: "scroll-text" }, h("p", {}, ev.text)));
  if (!enc.done) {
    sec.append(h("div", { class: "options" }, ev.choices.map((ch, i) => {
      const ok = R.choiceAllowed(r, ch.fx);
      return h("button", { class: "option plate", disabled: !ok, onclick: () => send({ t: "event", i }) },
        h("b", {}, ch.label), h("span", {}, R.describeFx(ch.fx)),
        !ok ? h("small", { class: "why-not" }, ch.fx.insight < 0 && r.insight < -ch.fx.insight ? "Not enough insight." : "It would leave you with no composure.") : null);
    })));
  }
  const dock = h("div", { class: "dock" }, ruleNotes(r));
  if (enc.done) dock.append(continueButton(r, send, enc.reward ? "Choose a talisman" : null));
  sec.append(dock);
  app.append(sec);
  ctx.ref = "event=" + ev.id;
}

/* ---------------- end of a reading ---------------- */
function renderEnd(app) {
  const won = run.outcome === "victory";
  FX.setMood(won ? "victory" : "defeat");
  const artKey = "extra:" + (won ? "victory" : "defeat");
  const sec = h("section", { class: "screen end" },
    artUrl(artKey) ? h("div", { class: "art-box end-art" }, FX.artImg(artKey, "", { retina: true, eager: true })) : null,
    h("h1", { class: "h-title" }, won ? "The Reading is complete" : "The Reading closes"),
    h("p", { class: "h-sub" }, run.log.ended || ""),
    h("div", { class: "end-stats", role: "group", "aria-label": `${run.gathered} insight gathered, ${run.visited.length} of ${R.ROWS + 1} cards turned` },
      h("span", { class: "insight" }, h("i", { class: "coin" }), h("b", {}, run.gathered))));
  if (run.log.cards.length) {
    const row = h("div", { class: "card-row" }, run.log.cards.map(c => {
      // the reading's result: what she named, by name
    const el = FX.card(cardOpts(c.dx, c.edition, { size: "s", interactive: true, names: "show" }));
      el.onclick = () => openCard(c.dx, el);
      return h("div", { class: "kept" }, el, c.isNew ? h("small", { class: "new" }, "new") : null);
    }));
    const cap = FX.nameLine(row);
    sec.append(row, cap);
    setTimeout(() => FX.deal(row.children, { stagger: 90 }), 120);
  }
  // the decks: new pips fill; a goal met in this Reading brings its box, which sets down and waits
  const boxes = styleBoxes({ cls: "end-boxes", size: 72, rule: true, delay: 900 });
  if (boxes) sec.append(boxes);
  const met = run.log.met.filter(dx => !run.log.cards.some(c => c.dx === dx));
  if (met.length) sec.append(h("h3", { class: "section-title" }, "Also met"), h("p", { class: "met" }, met.map(dx => DX[dx].name).join(" · ")));
  if (won && meta.depthUnlocked > run.depth) sec.append(h("p", { class: "tip" }, `Depth ${ROMAN[meta.depthUnlocked]} is open: ${R.DEPTHS[meta.depthUnlocked].name}. ${R.DEPTHS[meta.depthUnlocked].desc}`));
  sec.append(h("div", { class: "dock" },
    h("button", { class: "btn primary", onclick: () => beginReading() }, "New Reading"),
    h("div", { class: "dock-row" },
      h("button", { class: "btn ghost", onclick: () => go("deck") }, "The Deck"),
      h("button", { class: "btn ghost", onclick: e => share(e.target, readingShare()) }, "Copy"),
      h("button", { class: "btn ghost", onclick: () => go("title") }, "Title"))));
  app.append(sec);
  ctx.ref = "end"; ctx.state = { outcome: run.outcome, gathered: run.gathered };
}
function readingShare() {
  const sq = run.visited.map(id => {
    const k = R.nodeOf(run, id).kind;
    return k === "final" ? (run.outcome === "victory" ? "🟪" : "🟥") : ["case", "groups", "duel"].includes(k) ? "🟩" : "⬜";
  }).join("");
  return `inadle reading · ${run.outcome === "victory" ? "complete" : "closed"}${run.depth ? " · depth " + run.depth : ""}\n${sq}\n${run.log.cards.length} cards · ${run.gathered} insight`;
}

/* ---------------- the Deck ----------------
   The collection as a place, not a report. At the top an instrument panel: the 19 chapters as
   spines on a shelf (each fills as that chapter is collected; a spine with any card in it is the
   every-chapter goal), then the editions and marks as their own materials, each with its count and
   each a filter. Below, every chapter is a suit: its plate, its name and one pip per card. Every
   shape answers a tap or a held press with its one sentence (rule text by reference from run.js);
   nothing explains itself in standing text. */
const deckView = { filter: null };   // filter: plain | foil | holo | mended | sealed | null
const ED_NAME = { plain: "Plain", foil: "Foil", holo: "Holo", mended: "Mended", sealed: "Sealed" };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function renderDeck(app) {
  FX.setMood("map");
  deckView.filter = null;
  const owned = meta.deck;
  const col = R.collection(meta, C);
  const chapters = col.chapters.map(c => ({ ...c, ch: FX.chapter(c.cat),
    dxs: C.dx.filter(d => d.cat === c.cat).sort((a, b) => a.name.localeCompare(b.name)) }))
    .sort((a, b) => a.ch.index - b.ch.index);
  const goals = Object.fromEntries(styleGoals().map(g => [g.id, g]));
  const view = store.get("deckView", { fold: {} });
  view.fold = view.fold || {};
  // an early collection opens on what she holds, not on rows of backs; her own choice is kept
  if (typeof view.held !== "boolean") view.held = col.held < 20;
  const saveView = () => store.set("deckView", view);
  const moving = FX.settings.motion;

  const sec = h("section", { class: "screen deck" + (moving ? " arrive" : "") });
  const live = h("p", { class: "sr-only", "aria-live": "polite" });

  /* ── the panel ── */
  const shelf = h("button", { type: "button", class: "shelf",
    "aria-label": `${col.held} of ${col.total} cards held. Chapters held: ${goals.chapters ? goals.chapters.have : 0} of ${chapters.length}.` },
    h("span", { class: "spines", "aria-hidden": "true" }, chapters.map((c, i) =>
      h("i", { class: "spine" + (c.have ? " held" : "") + (c.full ? " full" : ""), style: `--c:${c.ch.color};--cl:${c.ch.light};--f:${(c.have / c.need).toFixed(3)};--i:${i}` }, h("b")))),
    h("span", { class: "tally", "aria-hidden": "true" }, h("b", { class: "tick", "data-n": col.held }, String(col.held)), h("small", {}, `of ${col.total}`)));
  pressable(shelf, () => tellOf(shelf, goals.chapters ? goalSentence(goals.chapters) : `${col.held} of ${col.total} cards held.`));

  const gem = id => {
    const n = col[id];
    const b = h("button", { type: "button", class: `gem g-${id}` + (n ? "" : " none"), "data-f": id,
      "aria-label": `${ED_NAME[id]}: ${plural(n, "card", "cards")}`, "aria-pressed": n ? "false" : null },
      h("i", { class: "swatch", "aria-hidden": "true" }, id === "mended" ? seamSvg() : id === "sealed" ? h("b", {}, g("✦")) : null),
      n ? h("b", { class: "tick", "data-n": n, "aria-hidden": "true" }, String(n)) : null);
    pressable(b, () => {
      if (!n) { tellOf(b, gemSentence(id, n)); return; }
      sfx("tap");
      deckView.filter = deckView.filter === id ? null : id;
      applyDeckView(sec, true);
      if (deckView.filter) tellOf(b, gemSentence(id, n));
      else untell();
    }, () => tellOf(b, gemSentence(id, n)));
    return b;
  };
  const goalBtn = (gl, cls) => {
    if (!gl) return null;
    const b = h("button", { type: "button", class: "goal " + cls, "aria-label": goalSentence(gl) }, FX.meter(gl));
    b.querySelector(".fx-meter")?.removeAttribute("role");
    b.querySelector(".fx-meter")?.setAttribute("aria-hidden", "true");
    pressable(b, () => tellOf(b, goalSentence(gl)));
    return b;
  };
  const boxBtn = deckBoxButton(goals);
  const heldSeg = segment([["all", "All"], ["held", "Held"]], view.held ? "held" : "all", "Show cards", v => {
    view.held = v === "held"; saveView(); applyDeckView(sec, true);
  });

  const panel = h("div", { class: "deck-panel plate-felt" },
    h("div", { class: "dp-shelf" }, shelf),
    h("div", { class: "dp-gems", role: "group", "aria-label": "Editions" },
      gem("plain"), gem("foil"), h("span", { class: "gem-pair" }, gem("holo"), goalBtn(goals.holo, "g-diamonds"))),
    h("div", { class: "dp-marks", role: "group", "aria-label": "Marks" }, gem("mended"), gem("sealed")),
    h("div", { class: "dp-view" }, heldSeg));

  const top = h("div", { class: "deck-top" },
    h("div", { class: "deck-title" }, h("h1", { class: "h-title" }, "The Deck"), h("span", { class: "spacer" }),
      goalBtn(goals.grand, "g-seal"), boxBtn),
    panel);

  /* ── the chapter index: a strip under the bar on a phone, a rail at the side on a wide screen ── */
  const index = h("nav", { class: "deck-index", "aria-label": "Chapters" }, chapters.map(c =>
    h("button", { type: "button", class: "ix" + (c.have ? " held" : "") + (c.full ? " full" : ""), "data-ch": c.ch.index,
      style: `--c:${c.ch.color};--cl:${c.ch.light};--f:${(c.have / c.need).toFixed(3)}`,
      "aria-label": `${c.cat}: ${c.have} of ${c.need} held`,
      onclick: () => jumpTo(c.ch.index) },
      h("span", { class: "ix-num", "aria-hidden": "true" }, c.ch.numeral), h("i", { class: "ix-bar", "aria-hidden": "true" }, h("b")))));

  /* ── the suits ── */
  const suits = h("div", { class: "deck-suits" });
  chapters.forEach(c => {
    const { ch, dxs } = c;
    const folded = view.fold[c.cat] != null ? !!view.fold[c.cat] : c.have === 0;
    const gridId = "suit-grid-" + ch.index;
    const grid = h("div", { class: "deck-grid", id: gridId }, dxs.map(d => {
      if (!owned[d.id]) return h("div", { class: "deck-back", "data-owned": "0", "aria-hidden": "true" }, h("span", {}, ch.numeral));
      const el = FX.card(cardOpts(d.id, owned[d.id], { size: "s", interactive: true }));
      const mk = marksOf(d.id);
      el.dataset.owned = "1"; el.dataset.ed = owned[d.id] || "plain";
      el.dataset.mk = [mk.mended && "mended", mk.sealed && "sealed"].filter(Boolean).join(" ");
      el.onclick = () => openCard(d.id, el); el.onkeydown = e => { if (e.key === "Enter") openCard(d.id, el); };
      return el;
    }));
    // each chapter deals itself in, in a quick riffle, the first time it scrolls into view
    FX.dealWhenSeen(grid, { stagger: 32, sounds: 3, from: "below" });
    const fold = h("button", { type: "button", class: "suit-fold", "aria-expanded": String(!folded), "aria-controls": gridId },
      h("span", { class: "suit-plate", "aria-hidden": "true" }, h("span", { class: "sp-num" }, ch.numeral), h("span", { class: "sp-glyph" }, g(ch.glyph))),
      h("span", { class: "suit-name" }, c.cat),
      h("i", { class: "chev", "aria-hidden": "true" }));
    const pips = h("button", { type: "button", class: "suit-pips", "aria-label": `${c.cat}: ${c.have} of ${c.need} held` },
      h("span", { class: "pips-row", "aria-hidden": "true" }, dxs.map(d => h("i", { class: "pip p-" + (owned[d.id] ? (owned[d.id] === "foil" || owned[d.id] === "holo" ? owned[d.id] : "plain") : "none") }))),
      c.have ? h("small", { class: "suit-n", "aria-hidden": "true" }, `${c.have}/${c.need}`) : null);
    pressable(pips, () => tellOf(pips, `${c.cat}: ${c.have} of ${c.need} held.`));
    const full = c.full ? h("button", { type: "button", class: "full-mark", "aria-label": R.SPREAD_TEXT.full }, h("i", { "aria-hidden": "true" }), "Full suit") : null;
    if (full) pressable(full, () => tellOf(full, R.SPREAD_TEXT.full));
    const section = h("section", { class: "suit" + (c.full ? " full" : "") + (folded ? " folded" : "") + (c.have ? "" : " bare"),
      id: "ch-" + ch.index, "data-cat": c.cat, style: `--c:${ch.color};--cl:${ch.light}` },
      h("div", { class: "suit-head" }, fold), h("div", { class: "suit-meta" }, pips, full), grid);
    fold.onclick = () => {
      sfx("tap");
      const now = !section.classList.contains("folded");
      section.classList.toggle("folded", now);
      fold.setAttribute("aria-expanded", String(!now));
      view.fold[c.cat] = now; saveView();
      if (!now && moving) settleIn([...grid.children].filter(x => !x.hidden).slice(0, 24));
    };
    suits.append(section);
  });

  function jumpTo(i) {
    const s = suits.querySelector("#ch-" + i);
    if (!s || s.hidden) return;
    sfx("tap");
    if (s.classList.contains("folded")) s.querySelector(".suit-fold").click();
    // grids off screen are laid out lazily (content-visibility), so the page settles as it lands:
    // go straight there, then correct until the suit's head sits under the bar
    const at = () => s.getBoundingClientRect().top - parseFloat(getComputedStyle(s).scrollMarginTop || 0);
    let tries = 0;
    const settle = () => { const d = at(); if (Math.abs(d) > 1 && tries++ < 6) { scrollBy(0, d); requestAnimationFrame(() => requestAnimationFrame(settle)); } };
    settle();
    s.querySelector(".suit-fold").focus({ preventScroll: true });
  }

  sec.append(top, h("div", { class: "deck-body" }, index, suits), live);
  // one caption line for the whole Deck, held at the foot of the screen: the name of the card she
  // is pressing, has focused, or hovers where the card has no room for it
  sec.append(h("div", { class: "deck-foot" }, FX.nameLine(sec)));
  sec.__live = live; sec.__view = view;
  app.append(sec);
  applyDeckView(sec, false);
  trackBar();
  watchChapters(sec, index);
  if (moving) arrive(sec);
  ctx.ref = "deck"; ctx.state = { owned: col.held, foil: col.foil, holo: col.holo, full: chapters.filter(c => c.full).length };
}

/* What a gem says: the edition's or mark's rule in run.js's words. Before the first spread exists
   (her first Reading) an edition only says how many she holds, as the lifted card does. */
function gemSentence(id, n) {
  if (id === "mended" || id === "sealed") return R.SPREAD_TEXT[id];
  if (meta.readings > 0) return R.SPREAD_TEXT[id];
  return n ? `${plural(n, ED_NAME[id].toLowerCase() + " card", ED_NAME[id].toLowerCase() + " cards")} held.` : `No ${ED_NAME[id].toLowerCase()} cards yet.`;
}
/* A deck-style goal: its rule from run.js, then where she stands. */
function goalSentence(gl) {
  const at = gl.state === "opened" ? `Done: the ${gl.name} deck is yours.`
    : gl.state === "waiting" ? `Done: the ${gl.name} deck is waiting in its box.`
    : gl.state === "arriving" ? `Done: the ${gl.name} deck is still being printed.`
    : gl.need > 1 ? `${gl.have} of ${gl.need}, for the ${gl.name} deck.` : `It earns the ${gl.name} deck.`;
  return `${gl.rule} ${at}`;
}
/* The small box beside the heading opens the style chooser; a box waiting to be opened shows its wax. */
function deckBoxButton(goals) {
  if (!FX.art.available) return null;
  const list = Object.values(goals);
  const gl = list.find(x => x.state === "waiting") || list.find(x => x.state === "sealed") || list[0];
  const box = FX.deckBox({ style: gl ? gl.style : R.BASE_STYLE, state: gl && gl.state === "waiting" ? "waiting" : "sealed", size: 30 });
  const b = h("button", { type: "button", class: "deck-box-btn" + (gl && gl.state === "waiting" ? " waiting" : ""), "aria-label": "Deck styles" }, box);
  b.onclick = () => { sfx("tap"); chooseDeckStyle(); };
  return b;
}
/* A two-way choice, as the Card names setting draws it. */
function segment(opts, cur, label, onPick) {
  const btns = opts.map(([v, text]) => h("button", { type: "button", role: "radio", class: "seg-opt", "data-v": v }, text));
  const draw = () => btns.forEach(b => { const on = cur === b.dataset.v; b.setAttribute("aria-checked", on ? "true" : "false"); b.classList.toggle("on", on); });
  btns.forEach(b => b.onclick = () => { if (cur === b.dataset.v) return; cur = b.dataset.v; sfx("tap"); draw(); onPick(cur); });
  draw();
  return h("div", { class: "seg", role: "radiogroup", "aria-label": label }, ...btns);
}
/* The mended seam as the gem draws it: one jagged gold line across a scrap of card. */
function seamSvg() {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 14 20"); s.setAttribute("aria-hidden", "true");
  s.innerHTML = '<path d="M0 6 L4 8 L6 6.5 L8.5 10 L11 11 L14 15" fill="none" stroke="rgba(20,12,6,.7)" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/><path d="M0 6 L4 8 L6 6.5 L8.5 10 L11 11 L14 15" fill="none" stroke="#e9c766" stroke-width="1.3" stroke-linejoin="round" stroke-linecap="round"/>';
  return s;
}

/* Filters and the held/all choice: only the grid changes. Cards that stay or arrive settle in. */
function applyDeckView(sec, animate) {
  const f = deckView.filter, held = sec.__view.held;
  sec.classList.toggle("filtering", !!f);
  sec.querySelectorAll(".gem[data-f]").forEach(b => { if (b.hasAttribute("aria-pressed")) { const on = b.dataset.f === f; b.setAttribute("aria-pressed", String(on)); b.classList.toggle("on", on); } });
  const shown = [];
  sec.querySelectorAll(".suit").forEach(s => {
    let n = 0;
    s.querySelectorAll(".deck-grid > *").forEach(el => {
      const own = el.dataset.owned === "1";
      const ok = f ? own && (el.dataset.ed === f || (el.dataset.mk || "").split(" ").includes(f)) : own || !held;
      if (el.hidden === ok) el.hidden = !ok;
      if (ok) { n++; shown.push(el); }
    });
    // a filter shows only the suits that have a match; "Held" keeps every suit on the shelf
    s.hidden = !!f && n === 0;
    const ix = sec.querySelector(`.ix[data-ch="${s.id.slice(3)}"]`);
    if (ix) { ix.disabled = s.hidden; }
  });
  if (sec.__live) sec.__live.textContent = f ? `Showing ${ED_NAME[f].toLowerCase()} cards only.` : held ? "Showing held cards only." : "Showing all cards.";
  if (animate && FX.settings.motion) settleIn(shown.filter(onScreen).slice(0, 30));
}
const onScreen = el => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; };
/* A quick, calm settle: a short fade and a few pixels of fall. Transform and opacity only. */
function settleIn(els) {
  els.forEach((el, i) => {
    try { el.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 200, delay: Math.min(i, 12) * 14, easing: "cubic-bezier(.22,.8,.3,1)", fill: "backwards" }); } catch {}
  });
}
/* The panel assembles once on arrival: the spines fill left to right (CSS), the counts tick up. */
function arrive(sec) {
  const ticks = [...sec.querySelectorAll(".deck-panel .tick, .deck-top .tick")];
  const t0 = performance.now() + 180, dur = 520;
  ticks.forEach(t => { t.textContent = "0"; });
  const step = now => {
    const k = Math.max(0, Math.min(1, (now - t0) / dur)), e = 1 - Math.pow(1 - k, 3);
    ticks.forEach(t => { t.textContent = String(Math.round(+t.dataset.n * e)); });
    if (k < 1 && sec.isConnected) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  setTimeout(() => sec.classList.remove("arrive"), 1600);
}
/* Sticky pieces sit under the bar, whatever its height. */
function trackBar() {
  const set = () => document.documentElement.style.setProperty("--bar-h", ($("#bar").offsetHeight || 0) + "px");
  set();
  if (!trackBar.on) { trackBar.on = true; addEventListener("resize", set); if (document.fonts) document.fonts.ready.then(set); }
}
/* The index marks the chapter she is reading. */
function watchChapters(sec, index) {
  if (!("IntersectionObserver" in window)) return;
  const io = new IntersectionObserver(es => {
    if (!sec.isConnected) { io.disconnect(); return; }
    es.forEach(e => { if (e.isIntersecting) {
      const n = e.target.id.slice(3);
      index.querySelectorAll(".ix").forEach(b => { const on = b.dataset.ch === n; b.classList.toggle("here", on); if (on) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current"); });
      const b = index.querySelector(`.ix[data-ch="${n}"]`);
      if (b && index.scrollWidth > index.clientWidth) {
        const l = b.offsetLeft - index.clientWidth / 2 + b.offsetWidth / 2;
        index.scrollTo({ left: l, behavior: "auto" });
      }
    } });
  }, { rootMargin: "-30% 0px -65% 0px" });
  sec.querySelectorAll(".suit").forEach(s => io.observe(s));
}

/* ---------------- tells: the one sentence a shape answers with ----------------
   A slip of paper under the thing she touched, gone at her next touch or scroll. Screen readers
   hear it once through the screen's live line. */
let tellSlip = null, tellAt = 0;
function untell() { if (tellSlip) { tellSlip.remove(); tellSlip = null; } }
function tellOf(anchor, text) {
  untell();
  const slip = h("div", { class: "tell", "aria-hidden": "true" }, h("p", {}, text));
  document.body.append(slip);
  const r = anchor.getBoundingClientRect(), gut = 12;
  slip.style.maxWidth = Math.min(340, innerWidth - 2 * gut) + "px";
  const w = slip.offsetWidth;
  const left = Math.max(gut, Math.min(innerWidth - gut - w, r.left + r.width / 2 - w / 2));
  let topY = r.bottom + 10;
  const hgt = slip.offsetHeight;
  const below = topY + hgt <= innerHeight - gut;
  if (!below) topY = Math.max(gut, r.top - 10 - hgt);
  slip.classList.toggle("above", !below);
  slip.style.left = left + "px"; slip.style.top = topY + "px";
  slip.style.setProperty("--nx", Math.max(14, Math.min(w - 14, r.left + r.width / 2 - left)) + "px");
  tellSlip = slip; tellAt = Date.now();
  const live = document.querySelector(".deck .sr-only[aria-live]");
  if (live) { live.textContent = ""; setTimeout(() => { live.textContent = text; }, 30); }
  if (FX.settings.motion) { try { slip.animate([{ opacity: 0, transform: `translateY(${below ? -4 : 4}px)` }, { opacity: 1, transform: "none" }], { duration: 160, easing: "ease-out" }); } catch {} }
}
document.addEventListener("pointerdown", e => { if (tellSlip && !tellSlip.contains(e.target)) untell(); }, true);
// a grid that re-flows under a filter can nudge the page: only her own scrolling takes the slip away
addEventListener("scroll", () => { if (Date.now() - tellAt > 300) untell(); }, { passive: true, capture: true });
document.addEventListener("keydown", e => { if (e.key === "Escape") untell(); });
/* Tap does one thing; a held press (or a right-click) only tells. Enter and Space are taps. */
function pressable(el, tap, hold) {
  hold = hold || tap;
  let t = 0, fired = false, x0 = 0, y0 = 0;
  const cancel = () => clearTimeout(t);
  el.addEventListener("pointerdown", e => {
    if (e.button) return;
    fired = false; x0 = e.clientX; y0 = e.clientY; cancel();
    t = setTimeout(() => { fired = true; hold(); }, 420);
  });
  el.addEventListener("pointermove", e => { if (Math.hypot(e.clientX - x0, e.clientY - y0) > 10) cancel(); });
  ["pointerup", "pointercancel", "pointerleave"].forEach(n => el.addEventListener(n, cancel));
  el.addEventListener("contextmenu", e => { e.preventDefault(); cancel(); fired = true; hold(); setTimeout(() => { fired = false; }, 400); });
  el.addEventListener("click", e => { if (fired) { fired = false; e.preventDefault(); return; } tap(); });
}
/* The card rises out of the grid to the centre; tap turns it to its criteria; dismiss sends it home. */
function openCard(dx, fromEl) {
  const k = R.keyFor(C, dx);
  const ed = meta.deck[dx] || "plain", mk = marksOf(dx);
  // What its edition and marks do in the spread, in run.js's words. The spread starts with the
  // second Reading, so before then only the marks themselves are explained.
  const notes = [];
  if (meta.deck[dx] && meta.readings > 0) {
    notes.push(R.SPREAD_TEXT[ed] || R.SPREAD_TEXT.plain);
    if (R.fullSuit(C, meta.deck, DX[dx].cat)) notes.push(R.SPREAD_TEXT.full);
  }
  if (mk.mended) notes.push(R.SPREAD_TEXT.mended);
  if (mk.sealed) notes.push(R.SPREAD_TEXT.sealed);
  FX.lift(cardOpts(dx, ed, { back: { heading: DX[dx].name, text: k.key || "No criteria written yet." } }), fromEl,
    { label: DX[dx].name, hint: "Tap the card to turn it to its criteria.", notes });
  // (the lift opens art first; the dialog's own label keeps the name for screen readers)
}

/* ---------------- Study: the catalogue, no stakes ---------------- */
function studyPos(mode) {
  const p = store.get("pos:" + mode, null);
  if (p != null && p < L[mode].length) return p;
  const i = nextUnplayed(mode, -1);
  return i < 0 ? 0 : i;
}
function legacyDone(mode, day) {
  const it = C.days[day][mode], s = store.get(R.keyOf[mode](it), {});
  if (mode === "case") return s.done;
  if (mode === "groups") return (s.found || []).length === 4 || s.miss >= 4;
  return (s.cur || 0) >= it.length;
}
function nextUnplayed(mode, from) {
  const list = L[mode];
  for (let k = 1; k <= list.length; k++) { const i = (from + k) % list.length; if (!legacyDone(mode, list[i])) return i; }
  return -1;
}
function studyEnc(mode, day) {
  const it = C.days[day][mode];
  const s = store.get(R.keyOf[mode](it), null) || {};
  if (mode === "case") {
    const tries = s.tries || [];
    return { kind: "case", final: false, day, max: 6, open: 1, shown: s.done ? 6 : Math.min(6, tries.length + 1), tries, costs: [], freeLeft: 0, freeUsed: 0, glances: 0, done: !!s.done, won: !!s.won, chapter: false, node: "study" };
  }
  if (mode === "groups") {
    const found = s.found || [], miss = s.miss || 0;
    return { kind: "groups", day, found, miss, allowed: 4, freeLeft: 0, sel: s.sel || [], log: s.log || [], done: found.length === 4 || miss >= 4, won: found.length === 4, looked: null, node: "study" };
  }
  const n = it.length, picks = Array(n).fill(null);
  (s.picks || []).forEach((p, i) => { picks[i] = p; });
  const cur = Math.min(s.cur || 0, n);
  return { kind: "duel", day, order: [...Array(n).keys()], pos: cur, picks, misses: 0, freeLeft: 0, aside: true, done: cur >= n, node: "study" };
}
let studyRun = null;
function renderStudy(app) {
  FX.setMood("encounter");
  const { mode } = study;
  const day = L[mode][study.idx];
  studyRun = Object.assign(R.studyRun(), { phase: "enc", map: { nodes: [] }, enc: studyEnc(mode, day) });
  const played = L[mode].filter(d => legacyDone(mode, d)).length;
  const tabs = h("nav", { class: "study-tabs" }, ["case", "groups", "duel"].map(m => h("a", { href: `#study/${m}`, class: m === mode ? "on" : "", "aria-current": m === mode ? "page" : null }, { case: "Consultations", groups: "Sorting", duel: "Differentials" }[m])));
  app.append(tabs, h("p", { class: "muted small center" }, `#${study.idx + 1} · ${played} of ${L[mode].length} played`));
  renderEncounter(app, studyRun, studySend);
  ctx.ref = `study ${mode} #${study.idx + 1} of ${L[mode].length} · ` + ctx.ref;
}
function studySend(action) {
  const before = studyRun;
  const marksBefore = JSON.parse(JSON.stringify(meta.marks || {}));
  const r = R.act(studyRun, action, env());
  studyRun = r.run;
  saveLegacy(studyRun.enc);
  r.fx.filter(f => f.type === "played").forEach(f => record(f.kind, C.days[f.day][f.kind], f.won, f.n));
  meta = R.syncStyles(R.applyFx(meta, r.fx.filter(f => f.type === "card").map(f => ({ ...f, edition: "plain" })), { study: true }), C);
  store.set("meta", meta);
  speak = null;
  render();
  present(r.fx.filter(f => f.type !== "insight"), before, null, marksBefore);
}
function studyNextButton() {
  const { mode } = study;
  const i = nextUnplayed(mode, study.idx);
  const label = { case: "Next consultation", groups: "Next board", duel: "Next differential" }[mode];
  if (i < 0) return h("p", { class: "muted" }, "You have played them all.");
  return h("button", { class: "btn primary", onclick: () => { store.set("pos:" + mode, i); study.idx = i; history.replaceState(null, "", `#study/${mode}/${i + 1}`); render(); window.scrollTo(0, 0); } }, label);
}

async function share(btn, text) {
  try {
    if (navigator.share && matchMedia("(pointer: coarse)").matches) await navigator.share({ text });
    else { await navigator.clipboard.writeText(text); const t = btn.textContent; btn.textContent = "Copied"; setTimeout(() => btn.textContent = t, 1500); }
  } catch {}
}

/* ---------------- Feedback ---------------- */
let rec = null;
function setupMic() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const btn = $("#fb-mic"), note = $("#fb-note");
  if (!SR) return;
  btn.hidden = false;
  btn.onclick = () => {
    if (rec) { rec.stop(); return; }
    rec = new SR();
    rec.lang = navigator.language || "en-NZ";
    rec.interimResults = true;
    rec.continuous = true;
    const base = note.value ? note.value.replace(/\s*$/, " ") : "";
    let finalText = "";
    rec.onresult = e => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) finalText += t; else interim += t;
      }
      note.value = base + finalText + interim;
    };
    const end = () => { btn.classList.remove("on"); btn.setAttribute("aria-label", "Dictate"); rec = null; };
    rec.onend = end;
    rec.onerror = e => { end(); if (e.error === "not-allowed") $("#fb-msg").textContent = "Mic blocked. Allow it in browser settings, or use the keyboard's mic."; };
    rec.start();
    btn.classList.add("on"); btn.setAttribute("aria-label", "Stop dictating");
  };
}
function openFeedback() {
  const dlg = $("#fb");
  const sel = $("#fb-about"), note = $("#fb-note"), msg = $("#fb-msg");
  const items = [{ label: "General / something else", text: "" }, ...ctx.items];
  sel.replaceChildren(...items.map((it, i) => h("option", { value: i }, it.label.length > 70 ? it.label.slice(0, 68) + "…" : it.label)));
  sel.value = items.length > 1 ? "1" : "0";
  msg.textContent = "";
  $("#fb-fallback").hidden = true;
  dlg.showModal();
  note.focus();
  $("#fb-send").onclick = async e => {
    e.preventDefault();
    if (!note.value.trim()) { msg.textContent = "Write a note first."; return; }
    const it = items[+sel.value];
    rec?.stop();
    const runCtx = screen === "run" && run ? { depth: run.depth, row: run.at ? R.nodeOf(run, run.at).row + 1 : 0, hp: `${run.hp}/${run.maxHp}`, insight: run.insight, talismans: run.talismans, tinctures: run.tinctures, phase: run.phase, node: run.enc ? run.enc.kind + (run.enc.final ? " (Grand Rounds)" : "") : null, seed: run.seed } : null;
    const text = [
      "inadle feedback",
      `About: ${it.label}${it.text && !it.label.includes(it.text) ? `: "${it.text}"` : ""}`,
      `Note: ${note.value.trim()}`,
      "---",
      `ref: ${screen} · ${ctx.ref || ""}`,
      `state: ${JSON.stringify(ctx.state)}`,
      runCtx ? `run: ${JSON.stringify(runCtx)}` : null,
      `build: content ${C.version || "?"} (${C.built || "?"}) · app ${APP_VERSION}`,
      `screen: ${innerWidth}x${innerHeight} · ${new Date().toISOString()}`,
    ].filter(Boolean).join("\n");
    const log = store.get("feedback", []); log.push(text); store.set("feedback", log);
    try {
      if (navigator.share && matchMedia("(pointer: coarse)").matches) { await navigator.share({ text }); }
      else { await navigator.clipboard.writeText(text); }
      note.value = "";
      msg.textContent = navigator.share && matchMedia("(pointer: coarse)").matches ? "Thank you." : "Copied. Paste it to Oscar.";
      setTimeout(() => dlg.close(), 1600);
    } catch (err) {
      if (err?.name !== "AbortError") { $("#fb-fallback").value = text; $("#fb-fallback").hidden = false; msg.textContent = "Copy the text above and send it to Oscar."; }
    }
  };
}

/* ---------------- test hooks: ?test=<scene> seeds local state for screenshots ---------------- */
function testHook() {
  const t = new URLSearchParams(location.search).get("test");
  if (!t) return false;
  // These hooks wipe saved progress, so they only ever run on a local dev server, never on the live site.
  if (!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) return false;
  Object.keys(localStorage).filter(k => k.startsWith("inadle:") && k !== "inadle:fx").forEach(k => localStorage.removeItem(k));
  meta = R.newMeta(); meta.imported = true;
  if (t === "title") { go("title"); return true; }
  if (styleHook(t)) return true;
  if (deckHook(t)) return true;
  const first = t === "first";
  if (!first) meta.readings = 2;
  [3, 17, 22, 40, 41, 60, 88, 99, 100, 101, 15].forEach((dx, i) => { if (DX[dx]) meta.deck[dx] = ["plain", "foil", "holo"][i % 3]; });
  // marks to look at, and a bag that deals the marked cards first
  meta.marks = { 3: { mended: true }, 22: { sealed: true }, 40: { mended: true, sealed: true } };
  meta.bag = [3, 22, 40, 88, 17];
  if (t === "deck") { store.set("meta", meta); go("deck"); return true; }
  if (spreadHook(t)) return true;
  run = R.newRun({ seed: 7, meta, now: Date.now() });
  run.phase = "map"; run.reward = null;
  run.talismans = first ? [] : ["lantern", "reflex_hammer", "owl_feather"];
  run.tinctures = first ? [] : ["steady_hand", "tonic"];
  run.insight = 14;
  if (t === "map" || first) { save(); go("run"); return true; }
  if (t === "reward") { run.phase = "reward"; run.reward = { type: "talisman", options: ["hourglass", "stethoscope", "silver_bell"], source: "duel" }; save(); go("run"); return true; }
  const kind = { case: "case", groups: "groups", duel: "duel", rest: "rest", shop: "shop", event: "event", final: "final", end: "case" }[t] || "case";
  run.map.nodes.filter(n => n.row === 0).forEach(n => { n.kind = kind; });
  run = R.act(run, { t: "step", node: run.map.nodes.find(n => n.row === 0).id }, env()).run;
  if (kind === "case" && t !== "end") {
    const ans = C.days[run.enc.day].case.dx;
    const other = C.dx.filter(d => d.cat !== DX[ans].cat);
    run = R.act(run, { t: "guess", dx: other[0].id }, env()).run;
    run = R.act(run, { t: "guess", dx: other[1].id }, env()).run;
    run = R.act(run, { t: "guess", dx: C.dx.find(d => d.cat === DX[ans].cat && d.id !== ans).id }, env()).run;
  }
  if (kind === "groups") { const o = R.groupsOrder(C, run.enc.day); run = R.act(run, { t: "tile", tile: o[0].t }, env()).run; run = R.act(run, { t: "tile", tile: o[1].t }, env()).run; }
  if (t === "end") { run.hp = 1; run.log.cards.push({ dx: 3, edition: "foil", isNew: true }, { dx: 22, edition: "plain", isNew: false }); run = R.act(run, { t: "abandon" }, env()).run; run.log.ended = "Composure ran out at a consultation."; }
  save(); go("run");
  return true;
}
/* Deck scenes: deck0 (nothing held yet), deck5 (an early collection after the first Reading),
   deckrich (68 cards: three full suits, every edition, mended and sealed marks, one chapter still
   empty, a Reading won). deck stays the 11-card scene above. */
function deckHook(t) {
  if (!["deck0", "deck5", "deckrich"].includes(t)) return false;
  if (t === "deck5") {
    meta.readings = 1;
    [[22, "foil"], [40, "plain"], [3, "plain"], [88, "holo"], [60, "plain"]].forEach(([dx, ed]) => { if (DX[dx]) meta.deck[dx] = ed; });
  }
  if (t === "deckrich") {
    meta.readings = 9; meta.wins = 2;
    const full = ["Gender Dysphoria", "Elimination Disorders", "Dissociative Disorders"];
    C.dx.forEach((d, i) => { if (full.includes(d.cat)) meta.deck[d.id] = ["holo", "foil", "plain"][i % 3]; });
    C.dx.forEach(d => {
      if (meta.deck[d.id] || d.cat === "Paraphilic Disorders") return;
      if ((d.id * 7) % 10 < 5) meta.deck[d.id] = d.id % 9 === 0 ? "holo" : d.id % 4 === 0 ? "foil" : "plain";
    });
    const held = Object.keys(meta.deck).map(Number);
    held.filter((_, i) => i % 9 === 2).forEach(dx => { meta.marks[dx] = { mended: true }; });
    held.filter((_, i) => i % 13 === 5).forEach(dx => { meta.marks[dx] = Object.assign(meta.marks[dx] || {}, { sealed: true }); });
    meta = R.markStylesSeen(R.syncStyles(meta, C), C);
    FX.art.allow(meta.styles.opened);
  }
  store.set("meta", meta); go("deck");
  return true;
}
/* Earned-deck scenes: boxes (title: sealed boxes, partial progress, new pips filling), chooser (mixed
   states: riso opened, pastel waiting, rws sealed; use &art=fixture so all four are printed),
   earned (end of a won Reading: Risograph's goal met, its box arrives), unbox (the opening, settled),
   unbox-mid (the opening, playing). &unship=pastel (localhost) shows the "arriving soon" state. */
function styleHook(t) {
  if (!["boxes", "chooser", "earned", "unbox", "unbox-mid"].includes(t)) return false;
  meta.readings = 3;
  const cats = [...new Set(C.dx.map(d => d.cat))];
  cats.slice(0, 9).forEach((cat, i) => { meta.deck[C.dx.find(d => d.cat === cat).id] = i < 3 ? "holo" : i < 6 ? "foil" : "plain"; });
  meta = R.markStylesSeen(meta, C);
  // two more chapters and one more holo since she last looked: those pips fill
  cats.slice(9, 11).forEach(cat => { meta.deck[C.dx.find(d => d.cat === cat).id] = "plain"; });
  meta.deck[C.dx.find(d => !meta.deck[d.id]).id] = "holo";
  if (t === "chooser") {
    C.dx.filter(d => !meta.deck[d.id]).slice(0, 2).forEach(d => { meta.deck[d.id] = "holo"; });
    meta.wins = 1;
    meta = R.openStyle(R.syncStyles(meta, C), "riso");
  }
  if (t === "earned") {
    // the Reading just won: wins is counted, the goal is met, its pip has not been shown
    meta.wins = 1; meta = R.syncStyles(meta, C);
    run = R.newRun({ seed: 7, meta, now: Date.now() });
    run.phase = "end"; run.outcome = "victory"; run.gathered = 21;
    run.log.cards.push({ dx: 22, edition: "holo", isNew: true }, { dx: 15, edition: "foil", isNew: false });
    run.log.ended = "Grand Rounds, named.";
  }
  if (t === "unbox" || t === "unbox-mid") { meta.wins = 1; meta = R.syncStyles(meta, C); }
  FX.art.allow(meta.styles.opened);
  store.set("meta", meta);
  if (t === "earned") { save(); go("run"); return true; }
  go("title");
  const g = styleGoals().find(x => x.style === "riso");
  if (t === "chooser") setTimeout(chooseDeckStyle, 300);
  if (t === "unbox") setTimeout(() => openBox(g, { at: "settled" }), 300);
  if (t === "unbox-mid") setTimeout(() => openBox(g, { auto: true }), 300);
  return true;
}
/* Spread scenes: spread (laying, empty), spread3 (three laid, one reversed), strip (map with a spread),
   speak (consultation, Past laid in a chapter that is not the answer's, no free guess left),
   revmap / revcase (Past laid reversed: the next consultation is turned over), mended / sealed
   (a case whose answer will mend / seal when named: call nameIt() from the console). */
function spreadHook(t) {
  if (!["spread", "spread3", "strip", "speak", "revmap", "revcase", "mended", "sealed", "presentspeak"].includes(t)) return false;
  meta.lastSpread = { past: { dx: 40, rev: false }, present: null, future: { dx: 88, rev: true } };
  run = R.newRun({ seed: 7, meta, now: Date.now() });
  if (t === "spread" || t === "spread3") {
    if (t === "spread3") {
      const d = run.dealt;
      lay = { seed: run.seed, at: { past: { dx: d[0].dx, rev: false }, present: { dx: d[1].dx, rev: true }, future: { dx: d[2].dx, rev: false } }, held: null, dealt: true };
    }
    save(); go("run"); return true;
  }
  const kind = t === "sealed" ? "final" : t === "strip" || t === "revmap" ? null : "case";
  if (kind) run.map.nodes.filter(n => n.row === 0).forEach(n => { n.kind = kind; });
  if (t === "revmap") run.map.nodes.filter(n => n.row === 0).forEach((n, i) => { n.kind = ["case", "groups", "duel"][i % 3]; });
  const node0 = run.map.nodes.find(n => n.row === 0);
  // which diagnosis the first consultation will ask for (content is picked by seed, not by the spread)
  const probe = R.act(Object.assign(JSON.parse(JSON.stringify(run)), { phase: "map", reward: null }), { t: "step", node: node0.id }, env()).run;
  const ans = probe.enc && probe.enc.kind === "case" ? C.days[probe.enc.day].case.dx : null;
  const d = run.dealt, other = d.filter(x => !ans || DX[x.dx].cat !== DX[ans].cat);
  const pick = (x, rev) => x ? { dx: x.dx, rev: !!rev } : null;
  const laid = t === "revmap" || t === "revcase" ? { past: pick(d[0], true), present: pick(d[1]), future: pick(d[2]) }
    : { past: pick(other[0]), present: pick(other[1] || d[1]), future: pick(other[2] || d[2]) };
  run = R.act(run, { t: "lay", ...laid }, env()).run;
  run.phase = "map"; run.reward = null;
  run.talismans = ["lantern", "owl_feather"]; run.tinctures = ["tonic"]; run.insight = 14;
  if (t === "mended" && ans) { meta.missed[ans] = 1; delete meta.marks[ans]; }
  if (t === "sealed" && ans) delete meta.marks[ans];
  if (t === "strip" || t === "revmap") { save(); go("run"); return true; }
  run = R.act(run, { t: "step", node: node0.id }, env()).run;
  if (t === "speak" || t === "presentspeak") { run.enc.freeLeft = 0; run.hp = run.maxHp - 1; }
  window.nameIt = () => dispatch({ t: "guess", dx: ans });
  window.pastGuess = () => C.dx.find(x => x.cat === DX[run.spread.past.dx].cat && x.id !== ans);
  save(); go("run");
  return true;
}

boot();

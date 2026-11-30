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

const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem("inadle:" + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem("inadle:" + k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem("inadle:" + k); } catch {} },
};

/* Presentation layer, with a quiet fallback so a missing fx.js never breaks play. */
const noop = () => Promise.resolve();
const FX = window.FX || {
  init() {}, setMood() {}, chapter: () => ({ index: 0, numeral: "0", color: "#7c2b2b", light: "#e0a0a0", glyph: "✦", short: "" }),
  card: o => { const d = h("div", { class: "tcard s-" + (o.size || "m") }, o.locked ? "?" : o.name || ""); d.flip = noop; d.setEdition = () => d; d.setArt = () => d; return d; },
  reveal: noop, deal: noop, enter: noop, leave: noop, shake: noop, flash: noop, punch: noop, burst: noop, float: noop,
  typeIn: (el, t) => { el.textContent = t; return Promise.resolve(el); }, embers: noop, toast: noop, settings: { crt: true, motion: true, sound: true }, set() {},
};
const SFX = window.SFX || { play() {} };
const sfx = n => { try { SFX.play(n); } catch {} };

const APP_VERSION = "4";
const R = window.Run;
let C, DX, ART = { dx: {}, extras: {} }, meta, run = null, screen = "title", ctx = { items: [], state: {}, ref: "" };
let L;            // study lists: mode -> day indices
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
  try { const r = await fetch("art/manifest.json", { cache: "no-cache" }); if (r.ok) { const m = await r.json(); ART = { dx: m.dx || {}, extras: m.extras || {} }; } } catch {}
  C.dx.forEach(d => { d.name = demojibake(d.name); d.alt = demojibake(d.alt || ""); });
  DX = Object.fromEntries(C.dx.map(d => [d.id, d]));
  L = { case: [], groups: [], duel: [] };
  C.days.forEach((d, i) => { if (d.case) L.case.push(i); if (d.groups?.length === 4) L.groups.push(i); if (d.duel?.length) L.duel.push(i); });
  meta = Object.assign(R.newMeta(), store.get("meta", {}));
  importHistory();
  try { FX.init(); } catch {}
  $("#fb-cancel").onclick = () => $("#fb").close();
  $("#fb").addEventListener("close", () => rec?.stop());
  setupMic();
  if (testHook()) return;
  run = store.get("run", null);
  if (run && (run.v !== 1 || !run.map)) run = null;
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
  const r = R.act(run, action, env());
  run = r.run;
  meta = R.applyFx(meta, r.fx, run);
  r.fx.filter(f => f.type === "played").forEach(f => onPlayed(f, run.enc || before.enc));
  save();
  render();
  present(r.fx, before);
}

/* ---------------- presentation of outcomes ---------------- */
function present(fx, before) {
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
  if (end) { if (end.outcome === "victory") { sfx("win"); FX.embers(); } else sfx("lose"); }
  const cards = fx.filter(f => f.type === "card");
  const enc = run.enc || before.enc;
  if (enc && enc.kind === "case" && enc.done && enc.won && cards.length) {
    const c = cards[0];
    const cap = c.isNew ? (enc.final ? "Grand Rounds, named" : "A new card") : c.upgraded ? `Raised to ${c.edition}` : "Already in your deck";
    const at = `Named on clue ${enc.shown}` + (c.edition !== "plain" ? ` · ${c.edition}` : "");
    sfx("right");
    FX.reveal(cardOpts(c.dx, run.study ? meta.deck[c.dx] : c.edition), { caption: cap, sub: at });
  } else if (enc && enc.kind === "case" && enc.done && !enc.won) {
    sfx("lose");
  }
  if (enc && enc.kind === "groups" && enc.done && enc.won) sfx("win");
}

const cardOpts = (dx, edition, extra = {}) => ({ name: DX[dx].name, title: ART.dx[dx]?.title, cat: DX[dx].cat, art: ART.dx[dx]?.art || null, edition: edition || "plain", ...extra });

/* ---------------- render ---------------- */
function render() {
  document.body.dataset.screen = screen;
  const app = $("#app"), bar = $("#bar");
  app.replaceChildren(); bar.replaceChildren();
  ctx = { items: [], state: {}, ref: "" };
  if (screen === "title") return renderTitle(app);
  if (screen === "deck") { renderMiniBar(bar, ""); return renderDeck(app); }
  if (screen === "study") { renderMiniBar(bar, "Study"); return renderStudy(app); }
  if (screen === "run") {
    if (!run) return go("title");
    if (run.phase === "end") { renderMiniBar(bar, "The reading"); return renderEnd(app); }
    renderBar(bar);
    if (run.phase === "reward") return renderReward(app);
    if (run.phase === "map") return renderMap(app);
    if (run.phase === "enc") return renderEncounter(app, run, dispatch);
  }
}

/* ---------------- top bar ---------------- */
const TAL_GLYPH = { lantern: "☼", hourglass: "⧗", smelling_salts: "⚱", reflex_hammer: "⚒", owl_feather: "➶", pocket_manual: "❡", tea_cup: "☕", magnifier: "⌕", stethoscope: "∿", quill: "✒", prism: "◬", compass: "✥", lucky_coin: "◎", silver_bell: "♪" };
const TIN_GLYPH = { second_opinion: "❷", differential_list: "≡", steady_hand: "✋", tonic: "✚" };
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
  const where = h("span", { class: "where", title: "Your place on the spread" }, h("b", {}, row < 0 ? "–" : ROMAN[row + 1]), h("small", {}, "of IX"));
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
          ART.extras["relic_" + id] ? h("img", { src: ART.extras["relic_" + id], alt: "" }) : g(TAL_GLYPH[id])))
          : h("span", { class: "none" }, "No talismans yet")),
      h("span", { class: "spacer" }),
      costChip(),
      fb));
}

/* What the current encounter is costing her, in one compact chip. */
function costChip() {
  const enc = run.enc;
  if (run.phase !== "enc" || !enc || enc.done) return null;
  let label, risky = false, title;
  if (enc.kind === "case") {
    const p = R.previewCase(run);
    risky = p.other.cost > 0;
    label = p.inChapter.cost === p.other.cost ? `miss ${p.other.cost ? "−" + p.other.cost : "free"}` : p.inChapter.cost === 0 ? `off-chapter −${p.other.cost}` : `miss −${p.inChapter.cost} / −${p.other.cost}`;
    title = caseCostSentence(p);
  } else if (enc.kind === "groups" || enc.kind === "duel") {
    const p = R.previewMistake(run);
    risky = p.cost > 0;
    label = p.cost ? `miss −${p.cost}` : "miss free";
    title = mistakeSentence(p, enc.kind);
  } else return null;
  return h("span", { class: "cost" + (risky ? " risky" : ""), title, "aria-label": title }, h("i", { class: "heart" + (risky ? "" : " gone") }), label);
}
const CAUSE_SHORT = { glance: "right chapter, glancing", free: "thinking aloud", hammer: "Reflex Hammer", steady: "Steady Hand", cap: "this case has taken its 3" };
function caseCostSentence(p) {
  const last = p.other.last && p.other.cause !== "cap" ? " This is the last clue: running out costs 1 more." : "";
  if (!p.inChapter.cost && !p.other.cost) return `A wrong guess now costs nothing (${CAUSE_SHORT[p.other.cause]}).` + last;
  if (p.inChapter.cost === p.other.cost) return `A wrong guess now costs ${p.other.cost} composure.` + last;
  const inPart = p.inChapter.cost ? `costs ${p.inChapter.cost}` : "is free";
  return `A wrong guess in the right chapter ${inPart}; any other costs ${p.other.cost} composure.` + last;
}
function mistakeSentence(p, kind) {
  const what = kind === "groups" ? "A wrong group" : "A miss";
  if (!p.cost) return `${what} now is free (${p.cause === "steady" ? "Steady Hand" : kind === "groups" ? "first mistake on the board" : "first miss in a differential"}).`;
  return `${what} now costs ${p.cost} composure.`;
}

/* Bottom sheet: exact effect of a talisman or tincture, in one sentence. */
function itemSheet(type, id) {
  const T = type === "talisman" ? R.TALISMANS[id] : R.TINCTURES[id];
  const usable = type === "tincture" && run && !run.outcome && tinctureUsable(id);
  const pairs = type === "talisman" ? (T.pairs || []).map(p => R.TALISMANS[p].name) : [];
  sheet(h("div", { class: "sheet-body" },
    h("div", { class: "sheet-head" }, h("span", { class: "medal big" }, ART.extras["relic_" + id] ? h("img", { src: ART.extras["relic_" + id], alt: "" }) : g(type === "talisman" ? TAL_GLYPH[id] : TIN_GLYPH[id])),
      h("div", {}, h("h3", {}, T.name), h("div", { class: "muted kind" }, type === "talisman" ? "Talisman, always on" : "Tincture, used once"))),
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
    if (id === "differential_list" && enc.narrowed) return false;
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
      e.target.dataset.sure = 1; e.target.textContent = "Tap again to close the reading";
    } }, "Close this reading") : null));
}
function settingsBlock() {
  const row = (key, label) => {
    const box = h("input", { type: "checkbox", id: "set-" + key });
    box.checked = !!FX.settings[key];
    box.onchange = () => { FX.set(key, box.checked); sfx("tap"); };
    return h("label", { class: "toggle", for: "set-" + key }, box, h("span", {}, label));
  };
  return h("div", { class: "settings" }, row("sound", "Sound"), row("crt", "Film finish"), row("motion", "Motion"));
}

/* ---------------- title ---------------- */
function renderTitle(app) {
  FX.setMood("title");
  const active = run && !run.outcome;
  const depthPick = meta.depthUnlocked > 0 ? depthPicker() : null;
  const owned = Object.keys(meta.deck).length;
  app.append(h("section", { class: "title" },
    ART.extras.title ? h("img", { class: "title-art", src: ART.extras.title, alt: "" }) : null,
    h("h1", { class: "h-title" }, "inadle"),
    h("p", { class: "h-sub" }, "A reading in diagnoses."),
    h("div", { class: "title-actions" },
      active ? h("button", { class: "btn primary", onclick: () => go("run") }, "Continue the reading") : null,
      h("button", { class: "btn" + (active ? "" : " primary"), onclick: e => {
        if (active && !e.target.dataset.sure) { e.target.dataset.sure = 1; e.target.textContent = "Tap again: the current reading ends"; return; }
        beginReading();
      } }, active ? "Begin a new reading" : "Begin a reading"),
      depthPick,
      h("button", { class: "btn ghost", onclick: () => go("deck") }, `The Deck · ${owned} of ${C.dx.length}`),
      h("a", { class: "btn ghost", href: "#study" }, "Study")),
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

/* ---------------- reward: choose a talisman ---------------- */
function renderReward(app) {
  FX.setMood("map");
  const src = { start: "Before you begin, take one thing from the bag.", duel: "Four of five. Take one for the road.", event: "For your time, take one." }[run.reward.source] || "Choose one.";
  const list = h("div", { class: "talisman-choice" }, run.reward.options.map(id => {
    const T = R.TALISMANS[id];
    return h("button", { class: "tal plate", onclick: () => { sfx("reveal"); dispatch({ t: "choose", id }); } },
      h("span", { class: "medal big" }, ART.extras["relic_" + id] ? h("img", { src: ART.extras["relic_" + id], alt: "" }) : g(TAL_GLYPH[id])),
      h("span", { class: "tal-text" }, h("b", {}, T.name), h("span", { class: "effect" }, T.desc), h("i", { class: "flavour" }, T.flavour),
        (T.pairs || []).filter(p => run.talismans.includes(p)).length ? h("span", { class: "pairs" }, "Works with your " + T.pairs.filter(p => run.talismans.includes(p)).map(p => R.TALISMANS[p].name).join(" and ") + ".") : null));
  }));
  app.append(h("section", { class: "screen reward" }, h("h2", { class: "screen-title" }, "Talismans"), h("p", { class: "lede" }, src), list,
    h("div", { class: "dock" }, h("button", { class: "btn ghost", onclick: () => dispatch({ t: "skip" }) }, "Take nothing"))));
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
  board.append(svg);
  let focus = null;
  run.map.nodes.forEach(n => {
    const p = pos(n);
    const isVisited = visited.has(n.id), canGo = reach.includes(n.id), here = n.id === run.at;
    const label = R.KIND_LABEL[n.kind];
    const caseDx = isVisited && (n.kind === "case" || n.kind === "final") ? visitedCase(n.id) : null;
    const c = FX.card(caseDx != null ? cardOpts(caseDx, "plain", { size: "xs" })
      : { name: label, size: "xs", faceDown: !isVisited, art: ART.extras["node_" + n.kind] || (n.kind === "final" ? ART.extras.boss : null) || null });
    const medal = c.querySelector(".tc-medal span"); if (medal) { medal.textContent = g(KIND_GLYPH[n.kind]); medal.style.fontFamily = "var(--font-glyph)"; medal.style.fontSize = "1.9em"; }
    const node = h("button", { class: `node k-${n.kind}` + (canGo ? " reach" : "") + (isVisited ? " seen" : "") + (here ? " here" : "") + (!canGo && !isVisited ? " far" : ""),
      style: `left:${p.x}%;top:${p.y}px`, disabled: !canGo, "aria-label": `${label}${canGo ? ", open" : isVisited ? ", visited" : ""}` },
      c, h("span", { class: "node-label" }, label));
    if (canGo) {
      node.onclick = async () => {
        board.querySelectorAll(".node").forEach(b => b.disabled = true);
        sfx("step");
        if (!isVisited) await c.flip();
        dispatch({ t: "step", node: n.id });
      };
      if (!focus) focus = node;
    }
    if (here && !focus) focus = node;
    board.append(node);
  });
  const tip = run.first && !run.at ? h("p", { class: "lede center" }, "The spread is laid. Every card shows what it is; the glowing ones are open to you. Begin at the bottom.") : null;
  app.append(h("section", { class: "screen map" }, tip, board));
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
  case: "Name the diagnosis. Your first wrong guess is free, and a guess in the right chapter never costs.",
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
function ruleNotes(r) {
  const notes = (r.log && r.log.notes) || [];
  return h("div", { class: "rule-notes", "aria-live": "polite" }, notes.map(t => h("p", { class: "rule-note" }, t)));
}
function encHead(title, sub) {
  return h("header", { class: "enc-head" }, h("h2", { class: "screen-title" }, title), sub ? h("p", { class: "enc-sub" }, sub) : null);
}
function continueButton(r, send, label) {
  if (r.study) return studyNextButton();
  const end = r.outcome === "defeat" ? "See how the reading ended" : r.enc.kind === "case" && r.enc.final && r.enc.won ? "Close the reading" : label || "Back to the spread";
  return h("button", { class: "btn primary", onclick: () => { sfx("tap"); send({ t: "done" }); } }, end);
}

/* Consultation */
function renderCase(app, r, send) {
  const enc = r.enc, c = C.days[enc.day].case, ans = DX[c.dx];
  const title = enc.final ? "Grand Rounds" : "Consultation";
  const sub = enc.final ? "The examiner is unforgiving: no free guess, no glancing miss." : r.study ? "Study: no stakes." : null;
  const sec = h("section", { class: "screen enc case" + (enc.final ? " final" : "") }, encHead(title, sub), tipFor(r, "case"));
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
    if (!r.study) { const p = R.previewCase(r); dock.append(h("p", { class: "at-risk" + (p.other.cost ? " risky" : "") }, caseCostSentence(p))); }
    if (enc.narrowed) dock.append(h("div", { class: "narrowed" }, enc.narrowed.filter(id => !enc.tries.includes(id)).map(id =>
      h("button", { class: "btn", onclick: () => { sfx("tap"); send({ t: "guess", dx: id }); } }, DX[id].name))));
    else dock.append(guessBox(enc.tries, id => { sfx("tap"); send({ t: "guess", dx: id }); setTimeout(() => $("#guess")?.focus(), 0); }, !r.study && R.previewCase(r).other.cost > 0));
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
function guessBox(used, onPick, risky) {
  const wrap = h("div", { class: "guess" + (risky ? " risky" : "") });
  const input = h("input", { id: "guess", placeholder: "Your diagnosis…", autocomplete: "off", autocapitalize: "off", spellcheck: "false", enterkeyhint: "go", "aria-label": "Guess a diagnosis" });
  const menu = h("ul", { role: "listbox" });
  let opts = [], on = 0;
  const all = C.dx.filter(d => !used.includes(d.id)).sort((a, b) => a.name.localeCompare(b.name));
  const draw = () => {
    menu.replaceChildren(...opts.map((d, i) => h("li", { role: "option", class: i === on ? "on" : "", onmousedown: e => { e.preventDefault(); onPick(d.id); } }, d.name, h("small", {}, d.cat))));
    menu.hidden = !opts.length;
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
  const order = R.groupsOrder(C, enc.day);
  const sec = h("section", { class: "screen enc groups" }, encHead("Sorting", r.study ? "Study: no stakes." : null), tipFor(r, "groups"));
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
    let lookMode = false;
    const grid = h("div", { class: "grid" });
    order.filter(o => !enc.found.includes(o.gi)).forEach(o => {
      const looked = enc.looked && enc.looked.tile === o.t;
      const b = h("button", { class: "tile plate" + (enc.sel.includes(o.t) ? " sel" : "") + (looked ? " looked" : "") }, h("span", {}, o.t),
        looked ? h("small", { class: "lookup" }, DX[grp[o.gi].dx].name) : null);
      b.onclick = () => {
        sfx("tap");
        if (lookMode) { send({ t: "lookup", tile: o.t }); return; }
        send({ t: "tile", tile: o.t });
      };
      grid.append(b);
    });
    sec.append(grid);
    const allowed = enc.allowed;
    const pips = h("span", { class: "pips", role: "img", "aria-label": `${allowed - enc.miss} mistakes left of ${allowed}` }, ...Array.from({ length: allowed }, (_, i) => h("i", { class: i < allowed - enc.miss ? "" : "gone" })));
    if (!r.study) dock.append(h("p", { class: "at-risk" + (R.previewMistake(r).cost ? " risky" : "") }, mistakeSentence(R.previewMistake(r), "groups")));
    const manual = !r.study && r.talismans.includes("pocket_manual") && !enc.looked
      ? h("button", { class: "btn ghost small", onclick: e => { lookMode = !lookMode; grid.classList.toggle("looking", lookMode); e.target.textContent = lookMode ? "Tap a tile to look it up" : "Pocket Manual"; } }, "Pocket Manual") : null;
    dock.append(h("div", { class: "dock-row" }, h("span", { class: "muted small pips-label" }, "Mistakes left"), pips, h("span", { class: "spacer" }), manual,
      h("button", { class: "btn", disabled: !enc.sel.length, onclick: () => send({ t: "clear" }) }, "Clear"),
      h("button", { class: "btn primary", disabled: enc.sel.length !== 4, onclick: () => send({ t: "submit" }) }, "Submit")));
  } else {
    const won = enc.won;
    const em = ["🟨", "🟦", "🟩", "🟪"];
    const res = h("div", { class: "result plate" + (won ? " win" : "") }, h("h2", {}, won ? "Sorted" : "The board is closed"),
      h("p", { class: "sub" }, won ? `${enc.miss} mistake${enc.miss === 1 ? "" : "s"}` : `${enc.found.length} of 4 found`));
    if (won && !r.study) {
      const row = h("div", { class: "card-row" }, grp.map(x => FX.card(cardOpts(x.dx, meta.deck[x.dx] || "plain", { size: "xs" }))));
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
  const sec = h("section", { class: "screen enc duel" }, encHead("Differential", r.study ? "Study: no stakes." : null), tipFor(r, "duel"));
  sec.append(h("div", { class: "progress", role: "img", "aria-label": `Round ${Math.min(enc.pos + 1, rounds.length)} of ${rounds.length}` },
    enc.order.map((ri, k) => h("i", { class: enc.picks[ri] != null ? (enc.picks[ri] === rounds[ri].answer ? "ok" : "no") : k === enc.pos ? "cur" : "" }))));
  const dock = h("div", { class: "dock" }, ruleNotes(r));
  if (enc.done) {
    const score = rounds.filter((x, i) => enc.picks[i] === x.answer).length;
    sec.append(h("div", { class: "result plate" + (score >= 4 ? " win" : "") }, h("h2", {}, `${score} of ${rounds.length}`),
      ...rounds.map((rd, i) => h("p", { class: "duel-line" }, h("b", {}, (enc.picks[i] === rd.answer ? "✓ " : "✗ ") + DX[rd.answer].name), " over ", DX[rd.other].name, ". ", h("span", { class: "muted" }, rd.disc))),
      r.study ? h("button", { class: "btn ghost small", onclick: e => share(e.target, `inadle duel #${enc.day + 1} · ${score}/${rounds.length}\n` + rounds.map((x, i) => enc.picks[i] === x.answer ? "🟩" : "🟥").join("")) }, "Copy result") : null));
    dock.append(continueButton(r, send, enc.reward ? "Choose a talisman" : null));
    ctx.items = rounds.map((x, i) => ({ label: `Round ${i + 1}: ${DX[x.answer].name} vs ${DX[x.other].name}`, text: x.vignette }));
  } else {
    const ri = enc.order[enc.pos], rd = rounds[ri];
    const answered = enc.picks[ri] != null;
    const opts = R.seededShuffle([rd.answer, rd.other], enc.day * 31 + ri);
    sec.append(h("p", { class: "lede" }, "Which diagnosis fits better?"), h("div", { class: "vignette scroll-text" }, rd.vignette));
    sec.append(h("div", { class: "choices" }, opts.map(id => {
      let cls = "choice plate";
      if (answered) cls += id === rd.answer ? " right" : enc.picks[ri] === id ? " wrong" : "";
      return h("button", { class: cls, disabled: answered, onclick: () => { sfx("tap"); send({ t: "pick", dx: id }); } }, DX[id].name);
    })));
    if (answered) {
      sec.append(h("p", { class: "settle scroll-text" }, h("b", {}, enc.picks[ri] === rd.answer ? "Right. " : "Not quite. "), rd.disc));
      dock.append(h("button", { class: "btn primary", onclick: () => { sfx("tap"); send({ t: "next" }); } }, enc.pos + 1 < rounds.length ? "Next vignette" : "See the score"));
    } else {
      if (!r.study) dock.append(h("p", { class: "at-risk" + (R.previewMistake(r).cost ? " risky" : "") }, mistakeSentence(R.previewMistake(r), "duel")));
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
  const sec = h("section", { class: "screen enc rest" }, encHead("Respite", "A quiet room before going on. Choose one."));
  const wrongs = r.log.wrong.filter(w => !r.log.reflected.includes(w.dx));
  if (!enc.done) {
    const restBtn = h("button", { class: "option plate", onclick: () => send({ t: "rest" }) },
      h("b", {}, "Rest"), h("span", {}, r.hp >= r.maxHp ? `Composure is already full: sit a while and gain ${R.NUM.restFullInsight} insight.` : `Restore ${Math.min(R.NUM.restHeal, r.maxHp - r.hp)} composure.`));
    const reflect = h("div", { class: "option plate" }, h("b", {}, "Reflect"),
      h("span", {}, wrongs.length ? `Review a card you missed this reading and gain ${R.NUM.reflectInsight} insight.` : "Nothing missed yet this reading: nothing to reflect on."),
      wrongs.length ? h("div", { class: "reflect-list" }, wrongs.map(w => h("button", { class: "btn", onclick: () => send({ t: "reflect", dx: w.dx }) }, DX[w.dx].name))) : null);
    sec.append(h("div", { class: "options" }, restBtn, reflect));
  } else if (enc.choice === "reflect") {
    const k = R.keyFor(C, enc.dx);
    const c = FX.card(cardOpts(enc.dx, meta.deck[enc.dx] || "plain", { size: "m", back: { heading: DX[enc.dx].name, text: k.key } }));
    sec.append(h("div", { class: "reflect-out" }, c, h("div", { class: "scroll-text" }, h("p", {}, h("b", {}, DX[enc.dx].name)), h("p", {}, k.key), k.why ? h("p", { class: "muted" }, k.why) : null)));
  } else sec.append(h("p", { class: "lede center" }, "You rest. The ward is quiet for a while."));
  const dock = h("div", { class: "dock" }, ruleNotes(r));
  if (enc.done) dock.append(continueButton(r, send));
  sec.append(dock);
  app.append(sec);
  ctx.ref = "rest";
}

/* The Apothecary */
function renderShop(app, r, send) {
  const enc = r.enc;
  const sec = h("section", { class: "screen enc shop" }, encHead("The Apothecary", "Spend insight. Prices are as marked."));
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
    else if (r.insight < p) why = `Needs ${p - r.insight} more insight`;
    else if (it.type === "tincture" && r.tinctures.length >= R.TINCTURE_CAP) why = "Your bag is full";
    else if (it.type === "heal" && r.hp >= r.maxHp) why = "Composure is full";
    list.append(h("div", { class: "ware plate" + (it.sold ? " sold" : "") },
      h("span", { class: "medal" + (it.type === "tincture" ? " vialish" : "") }, ART.extras["relic_" + it.id] ? h("img", { src: ART.extras["relic_" + it.id], alt: "" }) : g(icon)),
      h("span", { class: "ware-text" }, h("b", {}, name, h("small", { class: "kind" }, it.type === "talisman" ? " talisman" : it.type === "tincture" ? " tincture" : "")), h("span", {}, desc)),
      h("button", { class: "btn buy", disabled: !!why, "aria-label": `Buy ${name} for ${p} insight`, onclick: () => send({ t: "buy", i }) },
        it.sold ? "Bought" : h("span", { class: "price" }, h("i", { class: "coin" }), p)),
      why && !it.sold ? h("small", { class: "why-not" }, why) : null));
  });
  sec.append(list);
  sec.append(h("div", { class: "dock" }, ruleNotes(r), continueButton(r, send, "Leave the Apothecary")));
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
  } else {
    const ch = ev.choices[enc.choice];
    sec.append(h("p", { class: "lede center" }, ch.label + ". " + R.describeFx(ch.fx)));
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
  const art = ART.extras[won ? "victory" : "defeat"];
  const sec = h("section", { class: "screen end" },
    art ? h("img", { class: "end-art", src: art, alt: "" }) : null,
    h("h1", { class: "h-title" }, won ? "The reading is complete" : "The reading closes"),
    h("p", { class: "h-sub" }, run.log.ended || ""),
    h("div", { class: "end-stats plate" },
      h("span", {}, h("b", {}, run.gathered), " insight gathered"),
      h("span", {}, h("b", {}, run.log.cards.length), " card" + (run.log.cards.length === 1 ? "" : "s") + " kept"),
      h("span", {}, h("b", {}, run.visited.length), " of ", R.ROWS + 1, " cards turned")));
  if (run.log.cards.length) {
    const row = h("div", { class: "card-row" }, run.log.cards.map(c => {
      const el = FX.card(cardOpts(c.dx, c.edition, { size: "s", interactive: true }));
      el.onclick = () => openCard(c.dx);
      return h("div", { class: "kept" }, el, c.isNew ? h("small", { class: "new" }, "new") : null);
    }));
    sec.append(h("h3", { class: "section-title" }, "Kept this reading"), row);
    setTimeout(() => FX.deal(row.children, { stagger: 90 }), 120);
  }
  const met = run.log.met.filter(dx => !run.log.cards.some(c => c.dx === dx));
  if (met.length) sec.append(h("h3", { class: "section-title" }, "Also met"), h("p", { class: "met" }, met.map(dx => DX[dx].name).join(" · ")));
  sec.append(h("p", { class: "muted record" }, `${meta.readings} reading${meta.readings === 1 ? "" : "s"} · ${meta.wins} won · streak ${meta.streak}`));
  if (won && meta.depthUnlocked > run.depth) sec.append(h("p", { class: "tip" }, `Depth ${ROMAN[meta.depthUnlocked]} is open: ${R.DEPTHS[meta.depthUnlocked].name}. ${R.DEPTHS[meta.depthUnlocked].desc}`));
  sec.append(h("div", { class: "dock" },
    h("button", { class: "btn primary", onclick: () => beginReading() }, "Begin another reading"),
    h("div", { class: "dock-row" },
      h("button", { class: "btn ghost", onclick: () => go("deck") }, "The Deck"),
      h("button", { class: "btn ghost", onclick: e => share(e.target, readingShare()) }, "Copy result"),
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

/* ---------------- the Deck ---------------- */
function renderDeck(app) {
  FX.setMood("map");
  const owned = meta.deck;
  const cats = [...new Set(C.dx.map(d => d.cat))].sort((a, b) => FX.chapter(a).index - FX.chapter(b).index);
  const total = Object.keys(owned).filter(k => DX[k]).length;
  const holo = Object.values(owned).filter(e => e === "holo").length, foil = Object.values(owned).filter(e => e === "foil").length;
  const sec = h("section", { class: "screen deck" },
    h("h1", { class: "h-title" }, "The Deck"),
    h("p", { class: "h-sub" }, `${total} of ${C.dx.length} cards · ${foil} foil · ${holo} holo`),
    h("p", { class: "muted small" }, "Tap a card you hold to turn it over: the reverse carries its key criteria."));
  cats.forEach(cat => {
    const ch = FX.chapter(cat);
    const dxs = C.dx.filter(d => d.cat === cat).sort((a, b) => a.name.localeCompare(b.name));
    const have = dxs.filter(d => owned[d.id]).length;
    const grid = h("div", { class: "deck-grid" }, dxs.map(d => {
      const el = owned[d.id] ? FX.card(cardOpts(d.id, owned[d.id], { size: "s", interactive: true })) : FX.card({ cat, size: "s", locked: true });
      if (owned[d.id]) { el.onclick = () => openCard(d.id); el.onkeydown = e => { if (e.key === "Enter") openCard(d.id); }; }
      return el;
    }));
    sec.append(h("section", { class: "suit" + (have === dxs.length ? " complete" : "") },
      h("h3", { class: "suit-head" }, h("span", { class: "numeral", style: `color:${ch.light}` }, ch.numeral), h("span", { class: "suit-name" }, cat), h("span", { class: "count" }, `${have}/${dxs.length}`)),
      grid));
  });
  app.append(sec);
  ctx.ref = "deck"; ctx.state = { owned: total };
}
function openCard(dx) {
  const k = R.keyFor(C, dx);
  const c = FX.card(cardOpts(dx, meta.deck[dx] || "plain", { size: "l", back: { heading: DX[dx].name, text: k.key || "No criteria written yet." } }));
  const wrap = h("div", { class: "card-view", role: "dialog", "aria-modal": "true", "aria-label": DX[dx].name },
    c, h("p", { class: "muted small center" }, "Tap the card to turn it."), h("button", { class: "btn ghost", onclick: () => wrap.remove() }, "Close"));
  c.onclick = () => c.flip();
  wrap.onclick = e => { if (e.target === wrap) wrap.remove(); };
  document.body.append(wrap);
  FX.enter(wrap);
  setTimeout(() => c.flip(), 500);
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
    return { kind: "case", final: false, day, max: 6, open: 1, shown: s.done ? 6 : Math.min(6, tries.length + 1), tries, costs: [], freeLeft: 0, freeUsed: 0, glances: 0, done: !!s.done, won: !!s.won, chapter: false, narrowed: null, node: "study" };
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
  const r = R.act(studyRun, action, env());
  studyRun = r.run;
  saveLegacy(studyRun.enc);
  r.fx.filter(f => f.type === "played").forEach(f => record(f.kind, C.days[f.day][f.kind], f.won, f.n));
  meta = R.applyFx(meta, r.fx.filter(f => f.type === "card").map(f => ({ ...f, edition: "plain" })), null);
  store.set("meta", meta);
  render();
  present(r.fx.filter(f => f.type !== "insight"), before);
}
function studyNextButton() {
  const { mode } = study;
  const i = nextUnplayed(mode, study.idx);
  const label = { case: "Next consultation", groups: "Next board", duel: "Next differential" }[mode];
  if (i < 0) return h("p", { class: "muted" }, "That was the last one. You have played them all.");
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
  const first = t === "first";
  if (!first) meta.readings = 2;
  [3, 17, 22, 40, 41, 60, 88, 99, 100, 101, 15].forEach((dx, i) => { if (DX[dx]) meta.deck[dx] = ["plain", "foil", "holo"][i % 3]; });
  if (t === "deck") { store.set("meta", meta); go("deck"); return true; }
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

boot();

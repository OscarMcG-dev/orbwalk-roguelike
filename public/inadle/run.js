/* inadle: the Reading. Pure game logic, no DOM. Works in the browser (window.Run) and in node (module.exports). */
(function (root, factory) {
  const R = factory();
  if (typeof module === "object" && module.exports) module.exports = R;
  if (typeof window !== "undefined") window.Run = R;
})(this, function () {
  "use strict";

  /* ---------- rng ---------- */
  function hashStr(s) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function rng(seed) {
    let a = (typeof seed === "number" ? seed : hashStr(String(seed))) >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const subRng = (run, tag) => rng(String(run.seed) + "/" + tag);
  const pick = (r, arr) => arr[Math.floor(r() * arr.length)];
  function shuffle(r, arr) { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  /* The original catalogue shuffle, kept identical so boards look the same as before. */
  function seededShuffle(arr, seed) {
    const a = arr.slice();
    let x = seed * 9301 + 49297;
    for (let i = a.length - 1; i > 0; i--) { x = (x * 9301 + 49297) % 233280; const j = Math.floor(x / 233280 * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  const clone = o => JSON.parse(JSON.stringify(o));

  /* ---------- the existing per-puzzle storage keys ---------- */
  const keyOf = {
    case: c => "case:" + c.id,
    groups: g => "groups:" + g.map(x => x.dx + x.tiles.join("|")).join(",").length + ":" + g.map(x => x.dx).join(","),
    duel: r => "duel:" + r.map(x => x.id || x.answer + "-" + x.other).join(","),
  };
  const itemOf = (C, kind, day) => C.days[day][kind === "final" ? "case" : kind];

  /* ---------- talismans and tinctures: the text here is what the UI shows ---------- */
  const TALISMANS = {
    lantern:        { name: "Lantern",        desc: "Consultations open with two clues instead of one.", flavour: "A lantern shows more of the room before you speak.", pairs: ["stethoscope", "prism"] },
    hourglass:      { name: "Hourglass",      desc: "Every sorting board allows one extra mistake.", flavour: "Turned over once more, it buys a little time.", pairs: ["quill"] },
    smelling_salts: { name: "Smelling Salts", desc: "Once per Reading, when composure would fall to nothing, you keep 1 instead.", flavour: "For the moment you are about to go under.", pairs: [] },
    reflex_hammer:  { name: "Reflex Hammer",  desc: "The second wrong guess in each consultation is also free (not at Grand Rounds).", flavour: "Tap twice before you conclude.", pairs: ["owl_feather"] },
    owl_feather:    { name: "Owl Feather",    desc: "Win a consultation and earn 3 insight for each free guess left unused.", flavour: "Wisdom is often the guess not made.", pairs: ["reflex_hammer"] },
    tea_cup:       { name: "Tea Cup",        desc: "Restore 1 composure after each differential.", flavour: "Five vignettes, then the kettle.", pairs: [] },
    magnifier:      { name: "Magnifier",      desc: "Once per differential, set the current round aside and return to it last.", flavour: "Look closer, later.", pairs: [] },
    stethoscope:    { name: "Stethoscope",    desc: "Name a consultation by its third clue and restore 1 composure.", flavour: "Listen early and you hear it early.", pairs: ["lantern"] },
    quill:          { name: "Quill",          desc: "If a sorting board beats you, you still keep the groups you found: their cards, and 2 insight each.", flavour: "What you write down, you keep.", pairs: ["hourglass"] },
    prism:          { name: "Prism",          desc: "Foil comes one clue easier, by clue 5; holo is unchanged.", flavour: "The same light, split finer.", pairs: ["lantern"] },
    silver_bell:    { name: "Silver Bell",    desc: "Everything at the Apothecary costs a quarter less.", flavour: "The apothecary knows this ring.", pairs: [] },
  };
  /* Cut in save version 2: they answered the puzzle for her (pocket_manual, differential_list), were an
     unnoticed reward-rate boost (lucky_coin), or are now the Future position's job (compass). Old saves
     drop them quietly; see migrateRun. */
  const CUT = ["pocket_manual", "compass", "lucky_coin", "differential_list"];
  const TINCTURES = {
    second_opinion:    { name: "Second Opinion",    desc: "Shows the chapter of the current consultation.", where: "case" },
    steady_hand:      { name: "Steady Hand",       desc: "Your next costly mistake costs nothing.", where: "any" },
    tonic:             { name: "Tonic",             desc: "Restore 1 composure.", where: "any" },
  };
  const TINCTURE_CAP = 3;

  const DEPTHS = [
    null,
    { name: "Short night", desc: "Composure starts and tops out at 4." },
    { name: "Dear apothecary", desc: "Prices rise by a quarter and only two tinctures are stocked." },
    { name: "The examiner's clock", desc: "Grand Rounds gives five clues, not six." },
    { name: "Second-guessing", desc: "Only your first right-chapter miss in a consultation is glancing; later ones cost composure." },
    { name: "Thinking silently", desc: "Consultations no longer give a free first guess." },
  ];
  const MAX_DEPTH = 5;

  const NUM = {
    hp: 5, restHeal: 2, restFullInsight: 3, reflectInsight: 5,
    caseBase: 3, perClue: 2, owl: 3,
    groupsBase: 3, perMistake: 2, quillPerGroup: 2,
    duelPerRight: 2, duelTalismanAt: 4,
    finalInsight: 10,
    deal: 5, candles: 3, reversedWin: 15,
    price: { talisman: 15, tincture: 6, heal: 8, mend: 20 },
  };

  const EVENTS = [
    { id: "oncall", title: "The on-call room", text: "Three in the morning, a narrow cot, and a pager that has finally gone quiet.",
      choices: [{ label: "Sleep while you can", fx: { hp: 1 } }, { label: "Read through tomorrow's list", fx: { insight: 6 } }] },
    { id: "second", title: "A second opinion", text: "A colleague stops you in the corridor. A case has been bothering her all week.",
      choices: [{ label: "Stay and think it through with her", fx: { hp: -1, insight: 10 } }, { label: "Ask her to return the favour later", fx: { tincture: "second_opinion" } }] },
    { id: "chart", title: "A mislabelled chart", text: "The bloods on this chart belong to someone two beds down. Somebody has to trace it.",
      choices: [{ label: "Trace it to the source", fx: { hp: -1, insight: 12 } }, { label: "Flag it and hand it on", fx: { insight: 3 } }] },
    { id: "supervisor", title: "Supervision", text: "Your supervisor asks, kindly, what you would do differently next time.",
      choices: [{ label: "Answer honestly", fx: { tincture: "steady_hand" } }, { label: "Keep it brief", fx: { insight: 4 } }] },
    { id: "pharmacy", title: "The pharmacy hatch", text: "The pharmacist is closing up and has a few things she can spare.",
      choices: [{ label: "Take what she offers", fx: { tincture: "tonic" } }, { label: "Pay for the good stuff", fx: { insight: -6, tincture: "steady_hand" } }] },
    { id: "family", title: "The family meeting", text: "A relative wants to understand what the diagnosis means for the years ahead.",
      choices: [{ label: "Take the time it needs", fx: { hp: -1, talisman: true } }, { label: "Book a proper slot tomorrow", fx: { insight: 4 } }] },
    { id: "handover", title: "Handover", text: "The night team's list is longer than yours, and they look worse than you feel.",
      choices: [{ label: "Stay late and take some of it", fx: { hp: -1, tincture: "steady_hand", insight: 4 } }, { label: "Leave on time", fx: { hp: 1 } }] },
    { id: "journal", title: "Journal club", text: "Someone has brought a paper that disagrees with everything you were taught.",
      choices: [{ label: "Read it properly", fx: { insight: -5, maxHp: 1 } }, { label: "Skim the abstract", fx: { insight: 3 } }] },
  ];

  /* Plain-language outcome for an event choice, derived from its effects. */
  function describeFx(fx) {
    const out = [];
    if (fx.hp > 0) out.push(`restore ${fx.hp} composure`);
    if (fx.hp < 0) out.push(`lose ${-fx.hp} composure`);
    if (fx.maxHp) out.push(`gain ${fx.maxHp} maximum composure`);
    if (fx.insight > 0) out.push(`gain ${fx.insight} insight`);
    if (fx.insight < 0) out.push(`spend ${-fx.insight} insight`);
    if (fx.tincture) out.push(`take a ${TINCTURES[fx.tincture].name}`);
    if (fx.talisman) out.push("choose a talisman");
    const s = out.join(", ");
    return s.charAt(0).toUpperCase() + s.slice(1) + ".";
  }

  /* ---------- the map ---------- */
  const ROWS = 8;               // rows 0..7, then the final card
  const KIND_LABEL = { case: "Consultation", groups: "Sorting", duel: "Differential", rest: "Respite", shop: "Apothecary", event: "Crossroads", final: "Grand Rounds" };
  const PUZZLE = { case: 1, groups: 1, duel: 1 };

  function edgesBetween(r, a, b) {
    // a, b: counts; returns list of [i, j]; planar, everyone has a parent and a child.
    const xa = i => i - (a - 1) / 2, xb = j => j - (b - 1) / 2;
    const e = [];
    if (a === b) {
      for (let i = 0; i < a; i++) e.push([i, i]);
      for (let i = 0; i < a - 1; i++) { const k = Math.floor(r() * 3); if (k === 1) e.push([i, i + 1]); else if (k === 2) e.push([i + 1, i]); }
    } else {
      for (let i = 0; i < a; i++) for (let j = 0; j < b; j++) if (Math.abs(xa(i) - xb(j)) <= 0.5) e.push([i, j]);
    }
    return e;
  }

  function allPaths(map) {
    const byId = Object.fromEntries(map.nodes.map(n => [n.id, n]));
    const out = [];
    const walk = (n, acc) => {
      acc = acc.concat(n);
      if (!n.next.length) { out.push(acc); return; }
      n.next.forEach(id => walk(byId[id], acc));
    };
    map.nodes.filter(n => n.row === 0).forEach(n => walk(n, []));
    return out;
  }

  function mapOk(map) {
    const byId = Object.fromEntries(map.nodes.map(n => [n.id, n]));
    for (const n of map.nodes) for (const id of n.next) if (n.kind === "shop" && byId[id].kind === "shop") return false;
    for (const p of allPaths(map)) {
      const body = p.filter(n => n.kind !== "final");
      const count = k => body.filter(n => n.kind === k).length;
      if (count("case") < 2 || count("groups") < 1 || count("duel") < 1) return false;
      if (body.filter(n => !PUZZLE[n.kind]).length > 3) return false;
      const fi = p.findIndex(n => n.kind === "final");
      if (fi < 1 || p[fi - 1].kind !== "rest") return false;
    }
    const kinds = new Set(map.nodes.map(n => n.kind));
    return kinds.has("shop") && kinds.has("event");
  }

  function genMap(seed, first) {
    const r = rng("map/" + seed);
    for (let attempt = 0; attempt < 400; attempt++) {
      const sizes = [2]; for (let i = 1; i < ROWS - 1; i++) sizes.push(r() < 0.55 ? 3 : 2); sizes.push(2);
      const nodes = [];
      sizes.forEach((n, row) => {
        for (let i = 0; i < n; i++) {
          let kind;
          if (row === 0) kind = "case";
          else if (first && row === 1) kind = "groups";
          else if (first && row === 2) kind = "duel";
          else if (row === ROWS - 1) kind = "rest";
          else {
            const w = [["case", 34], ["groups", 17], ["duel", 17], ["event", 14]];
            if (row >= 3) w.push(["shop", 11]);
            if (row >= 3 && row <= 5) w.push(["rest", 6]);
            let t = r() * w.reduce((s, x) => s + x[1], 0);
            kind = w.find(x => (t -= x[1]) < 0)[0];
          }
          nodes.push({ id: row + "-" + i, row, col: i, of: n, kind, next: [] });
        }
      });
      const rowNodes = row => nodes.filter(n => n.row === row);
      for (let row = 0; row < ROWS - 1; row++) {
        const A = rowNodes(row), B = rowNodes(row + 1);
        edgesBetween(r, A.length, B.length).forEach(([i, j]) => A[i].next.push(B[j].id));
      }
      const fin = { id: "final", row: ROWS, col: 0, of: 1, kind: "final", next: [] };
      rowNodes(ROWS - 1).forEach(n => n.next.push("final"));
      nodes.push(fin);
      const map = { nodes };
      if (mapOk(map)) return map;
    }
    // Fallback: uniform rows satisfy every invariant.
    const seq = ["case", "groups", "case", "duel", "event", "shop", "case", "rest"];
    const nodes = [];
    seq.forEach((kind, row) => { for (let i = 0; i < 2; i++) nodes.push({ id: row + "-" + i, row, col: i, of: 2, kind, next: row < ROWS - 1 ? [(row + 1) + "-0", (row + 1) + "-1"].filter((_, j) => j === i || Math.abs(j - i) <= 1) : ["final"] }); });
    nodes.push({ id: "final", row: ROWS, col: 0, of: 1, kind: "final", next: [] });
    return { nodes };
  }

  const nodeOf = (run, id) => run.map.nodes.find(n => n.id === id);
  function reachable(run) {
    if (run.phase !== "map") return [];
    if (!run.at) return run.map.nodes.filter(n => n.row === 0).map(n => n.id);
    const cur = nodeOf(run, run.at);
    if (run.spread && run.spread.wide) return run.map.nodes.filter(n => n.row === cur.row + 1).map(n => n.id);
    return cur.next.slice();
  }

  /* ---------- content picking ---------- */
  function pickContent(C, kind, history, used, r, opts = {}) {
    const k = kind === "final" ? "case" : kind;
    const played = (history && history.played) || {};
    const struggled = (history && history.struggled) || {};
    const usedSet = new Set(used || []);
    const cands = [];
    C.days.forEach((d, day) => {
      const it = d[k];
      if (!it || (k === "groups" && it.length !== 4) || (k === "duel" && !it.length)) return;
      if (usedSet.has(day)) return;
      const key = keyOf[k](it);
      const p = key in played;
      cands.push({ day, key, p, ts: p ? (played[key] || 0) : 0, hard: !!struggled[key] });
    });
    if (!cands.length) return null;
    if (opts.daily) return pick(r, cands).day;
    const fresh = cands.filter(c => !c.p);
    if (fresh.length) return pick(r, fresh).day;
    if (opts.hard) { const h = cands.filter(c => c.hard); if (h.length) return pick(r, h).day; }
    const minTs = Math.min(...cands.map(c => c.ts));
    return pick(r, cands.filter(c => c.ts === minTs)).day;
  }

  /* ---------- run creation ---------- */
  function newRun(opts) {
    const meta = opts.meta || {};
    const seed = opts.seed != null ? opts.seed : Math.floor(Math.random() * 2 ** 31);
    const depth = Math.min(meta.depth || 0, MAX_DEPTH);
    const first = !(meta.readings > 0) && !opts.daily;
    const maxHp = depth >= 1 ? 4 : NUM.hp;
    const run = {
      v: RUN_V, seed, daily: opts.daily || null, depth, first,
      map: genMap(seed, first),
      at: null, visited: [], phase: "map",
      hp: maxHp, maxHp, insight: 0, gathered: 0,
      talismans: [], tinctures: [], steady: 0, saltsUsed: false,
      used: { case: [], groups: [], duel: [] }, events: [],
      enc: null, reward: null, outcome: null,
      log: { cards: [], met: [], wrong: [], reflected: [], ended: "", notes: [] },
      started: opts.now || 0,
      talBag: [], talRefill: 0,
      dealt: [], bagAfter: null, spread: null,
    };
    if (!first) run.reward = { type: "talisman", options: talismanOptions(run, "start"), source: "start" };
    if (run.reward) run.phase = "reward";
    // The spread is dealt from the second Reading on, and only when she owns a card. With nothing
    // dealt, no phase is added and the Reading is exactly the one she would have had without it.
    if (!first) deal(run, migrateMeta(meta));
    if (run.dealt.length) run.phase = "spread";
    return run;
  }

  /* ---------- helpers ---------- */
  const has = (run, t) => run.talismans.includes(t);
  function gain(run, n, fx, why) {
    if (n <= 0) return 0;
    run.insight += n; run.gathered += n;
    fx.push({ type: "insight", n, why });
    return n;
  }
  function heal(run, n, fx, why) {
    const before = run.hp;
    run.hp = Math.min(run.maxHp, run.hp + n);
    if (run.hp > before) fx.push({ type: "heal", n: run.hp - before, why });
    return run.hp - before;
  }
  function hurt(run, n, fx, why) {
    if (n <= 0 || run.study) return;
    run.hp -= n;
    fx.push({ type: "hurt", n, why });
    if (run.hp <= 0 && has(run, "smelling_salts") && !run.saltsUsed) {
      run.hp = 1; run.saltsUsed = true;
      note(fx, "Smelling Salts: you keep 1 composure. They are spent for this Reading.");
    }
    if (run.hp <= 0) { run.hp = 0; run.outcome = "defeat"; run.log.ended = why; }
  }
  function note(fx, text) { fx.push({ type: "note", text }); }
  function meet(run, dx) { if (!run.log.met.includes(dx)) run.log.met.push(dx); }
  /* A diagnosis she got wrong. The "missed" effect lets the Deck remember it, so naming it right later mends the card. */
  function wrong(run, dx, from, fx) {
    if (!run.log.wrong.some(w => w.dx === dx)) run.log.wrong.push({ dx, from });
    if (fx) fx.push({ type: "missed", dx, from });
  }
  const EDS = ["plain", "foil", "holo"];
  const edRank = e => Math.max(0, EDS.indexOf(e));
  /* from: "case" | "final" | "groups" | "duel". A card won at Grand Rounds ("final") is sealed. */
  function card(run, fx, env, dx, edition, from) {
    const deck = (env && env.deck) || {};
    const prevRun = run.log.cards.find(c => c.dx === dx);
    const owned = deck[dx];
    const before = Math.max(owned ? edRank(owned) : -1, prevRun ? edRank(prevRun.edition) : -1);
    const isNew = !owned && !prevRun;
    const upgraded = !isNew && edRank(edition) > before;
    if (prevRun) { if (edRank(edition) > edRank(prevRun.edition)) prevRun.edition = edition; }
    else run.log.cards.push({ dx, edition, isNew });
    fx.push({ type: "card", dx, edition, isNew, upgraded, from: from || null });
  }

  /* Holo is named by clue 2 and nothing makes it easier. Prism moves only the foil line. */
  function editionFor(run, shown, final) {
    const p = has(run, "prism") ? 1 : 0;
    let ed = shown <= 2 ? "holo" : shown <= 4 + p ? "foil" : "plain";
    if (final && ed === "plain") ed = "foil";
    return ed;
  }

  /* ---------- the spread ----------
     From the second Reading on, five owned cards are dealt from the Deck (a marble bag: every owned
     card is dealt once before any repeats). She lays up to three in Past, Present and Future, upright
     or reversed. A laid card speaks when the Reading touches its chapter; edition decides how often.
     Nothing here keys off a diagnosis she has not yet named: Past reads the chapter of her own guess
     (or of the two options on screen in a differential), Present and Future fire only once a
     diagnosis is named or found, and reversal is announced on entry. Grand Rounds reads no cards.

     State: run.phase "spread" (before the starting talisman); run.dealt [{dx, edition, mended, sealed}];
     run.spread = null, or { past|present|future: slot|null, candles, wide, rev: {case, groups, duel} }
     where slot = {dx, cat, rev, edition, full, mended, sealed, speaks, mendUsed}.

     Actions:   act(run, {t: "lay", past: {dx, rev}|null, present: ..., future: ...}, env)
                Lays the spread (all three may be null: that is "lay nothing") and moves on to the
                starting talisman, or the map. Emits {type: "laid", bag, spread} for applyFx.
     Helpers:   layPreview(run, slots, env)  what a proposed lay would be (same shape as previewSpread)
                previewSpread(run)           every laid card: rule text, marks, speaks, status; candles
                encounterTouches(run, kind)  which positions an encounter kind could wake, and whether
                                             it will be read reversed
                slotRule(slot, position)     the one-line rule for a laid card as it stands
                markRules(slot)              the one-line rules of its edition and marks
                SPREAD_TEXT, POSITIONS       every fixed line of player-facing text
     Sealed is recorded and shown but has no effect in play (the Significator slot is deferred). */
  const POSITIONS = {
    past:    { name: "Past",    kind: "case",   rule: "A wrong guess or missed round in this chapter costs nothing.",
               reversed: n => `Your next ${n === 1 ? "consultation is" : n + " consultations are"} read reversed: no free guess, no glancing miss. Name it for ${NUM.reversedWin} insight.` },
    present: { name: "Present", kind: "groups", rule: "Name or find one from this chapter: restore 1 composure.",
               reversed: n => `Your next ${n === 1 ? "sorting board is" : n + " sorting boards are"} read reversed: one mistake fewer, none free. Sort it for ${NUM.reversedWin} insight.` },
    future:  { name: "Future",  kind: "duel",   rule: "Name or find one from this chapter: your next step may go to any card in the next row.",
               reversed: n => `Your next ${n === 1 ? "differential is" : n + " differentials are"} read reversed: no free miss. Score 4 or more for ${NUM.reversedWin} insight.` },
  };
  const SLOTS = ["past", "present", "future"];
  const SPREAD_TEXT = {
    plain: "Plain: speaks once a Reading.",
    foil: "Foil: speaks twice a Reading.",
    holo: "Holo: speaks three times a Reading.",
    full: "Full suit: you hold the whole chapter, so it speaks once more.",
    mended: "Mended: the first time its chapter costs you composure, it speaks again.",
    sealed: "Sealed: named at Grand Rounds. A mark of record; it changes nothing in play.",
    reversed: "Reversed: the card is silent; its encounters are read reversed instead.",
    candles: `The spread holds ${NUM.candles} candles: each composure it saves or restores burns one.`,
    grandRounds: "Your spread has no effect at Grand Rounds.",
    touch: "A card is touched when you guess, find or name a diagnosis from its chapter, or see one offered in a differential.",
    enterReversed: {
      case: `Read reversed: no free guess, no glancing miss. Name it for ${NUM.reversedWin} insight.`,
      groups: `Read reversed: one mistake fewer, none free. Sort it for ${NUM.reversedWin} insight.`,
      duel: `Read reversed: no free miss. Score 4 or more for ${NUM.reversedWin} insight.`,
    },
  };
  const catOf = (C, dx) => { const d = C.dx.find(x => x.id === dx); return d ? d.cat : null; };
  const speaksFor = (edition, full) => Math.max(1, edRank(edition) + 1) + (full ? 1 : 0);
  function fullSuit(C, deck, cat) {
    const all = C.dx.filter(d => d.cat === cat);
    return all.length > 0 && all.every(d => deck[d.id] || deck[String(d.id)]);
  }

  /* Deal from the marble bag in meta.bag; the bag left over goes back to meta on "lay". */
  function deal(run, meta) {
    const owned = Object.keys(meta.deck || {}).map(Number).filter(n => !isNaN(n)).sort((a, b) => a - b);
    if (!owned.length) return;
    let bag = (meta.bag || []).map(Number).filter((d, i, a) => owned.includes(d) && a.indexOf(d) === i);
    const dealt = [];
    const want = Math.min(NUM.deal, owned.length);
    let refill = 0;
    while (dealt.length < want) {
      if (!bag.length) bag = shuffle(subRng(run, "deal/" + (refill++)), owned.filter(d => !dealt.includes(d)));
      const d = bag.shift();
      if (!dealt.includes(d)) dealt.push(d);
    }
    run.dealt = dealt.map(dx => {
      const mk = meta.marks[dx] || {};
      return { dx, edition: meta.deck[dx] || "plain", mended: !!mk.mended, sealed: !!mk.sealed };
    });
    run.bagAfter = bag;
  }

  /* The spread a set of choices would make, or an error string. Pure. */
  function buildSpread(run, a, env) {
    const C = env.C, deck = env.deck || {};
    const spread = { past: null, present: null, future: null, candles: NUM.candles, wide: false, rev: { case: 0, groups: 0, duel: 0 } };
    const seen = [];
    for (const s of SLOTS) {
      const choice = a[s];
      if (!choice || choice.dx == null) continue;
      const dx = Number(choice.dx);
      const d = run.dealt.find(x => x.dx === dx);
      if (!d) return "That card was not dealt.";
      if (seen.includes(dx)) return "A card can be laid only once.";
      seen.push(dx);
      const cat = catOf(C, dx);
      const full = fullSuit(C, Object.keys(deck).length ? deck : Object.fromEntries(run.dealt.map(x => [x.dx, x.edition])), cat);
      const slot = { dx, cat, rev: !!choice.rev, edition: d.edition, full, mended: d.mended, sealed: d.sealed, speaks: speaksFor(d.edition, full), mendUsed: false };
      if (slot.rev) spread.rev[POSITIONS[s].kind] += slot.speaks;
      spread[s] = slot;
    }
    return spread;
  }
  function layAction(run, a, env, fx) {
    if (run.phase !== "spread") return;
    const spread = buildSpread(run, a, env);
    if (typeof spread === "string") return;
    const any = SLOTS.some(s => spread[s]);
    run.spread = any ? spread : null;
    run.phase = run.reward ? "reward" : "map";
    fx.push({ type: "laid", bag: (run.bagAfter || []).slice(), spread: Object.fromEntries(SLOTS.map(s => [s, spread[s] ? { dx: spread[s].dx, rev: spread[s].rev } : null])) });
    if (!any) note(fx, "The spread is left empty this Reading.");
    for (const s of SLOTS) {
      const sl = spread[s];
      if (!sl) continue;
      note(fx, `${POSITIONS[s].name}: ${slotRule(sl, s)}`);
    }
  }

  /* Rule text for a laid (or proposed) card. */
  function slotRule(sl, s) { return sl.rev ? POSITIONS[s].reversed(sl.speaks) : POSITIONS[s].rule; }
  function markRules(sl) {
    const out = [{ id: sl.edition, rule: SPREAD_TEXT[sl.edition] || SPREAD_TEXT.plain }];
    if (sl.full) out.push({ id: "full", rule: SPREAD_TEXT.full });
    if (sl.mended) out.push({ id: "mended", rule: SPREAD_TEXT.mended });
    if (sl.sealed) out.push({ id: "sealed", rule: SPREAD_TEXT.sealed });
    if (sl.rev) out.push({ id: "reversed", rule: SPREAD_TEXT.reversed });
    return out;
  }
  function describeSpread(spread) {
    const slots = {};
    for (const s of SLOTS) {
      const sl = spread && spread[s];
      if (!sl) { slots[s] = null; continue; }
      const needsCandle = s === "past" || s === "present";
      const status = sl.rev ? "reversed" : sl.speaks <= 0 ? "spent" : needsCandle && spread.candles <= 0 ? "dark" : "ready";
      const why = { reversed: SPREAD_TEXT.reversed, spent: "It has spoken all it can this Reading.", dark: "No candles left: it stays silent.", ready: `${sl.speaks} left to speak.` }[status];
      slots[s] = Object.assign({}, sl, { position: POSITIONS[s].name, rule: slotRule(sl, s), marks: markRules(sl), status, why });
    }
    return { laid: !!spread, slots, candles: spread ? spread.candles : NUM.candles, wide: !!(spread && spread.wide), rev: spread ? Object.assign({}, spread.rev) : { case: 0, groups: 0, duel: 0 }, candlesRule: SPREAD_TEXT.candles };
  }
  function previewSpread(run) { return describeSpread(run.spread); }
  function layPreview(run, slots, env) {
    const sp = buildSpread(run, slots || {}, env);
    if (typeof sp === "string") return { error: sp };
    return describeSpread(SLOTS.some(s => sp[s]) ? sp : null);
  }
  /* For a map card of this kind: which laid positions it could wake, and whether it will be read
     reversed. Never says which chapter, because she has not earned that yet. */
  function encounterTouches(run, kind) {
    const sp = run.spread;
    if (!sp) return { positions: [], reversed: false, text: "" };
    if (kind === "final") return { positions: [], reversed: false, text: SPREAD_TEXT.grandRounds };
    const how = {
      case:   { past: "a wrong guess in its chapter", present: "naming one from its chapter", future: "naming one from its chapter" },
      groups: { present: "finding a group from its chapter", future: "finding a group from its chapter" },
      duel:   { past: "a missed round that offers its chapter", present: "a right pick from its chapter", future: "a right pick from its chapter" },
    }[kind];
    if (!how) return { positions: [], reversed: false, text: "" };
    const positions = SLOTS.filter(s => sp[s] && !sp[s].rev && sp[s].speaks > 0 && how[s]).map(s => ({ position: s, how: how[s] }));
    const reversed = (sp.rev[kind] || 0) > 0;
    const revSlot = SLOTS.find(s => POSITIONS[s].kind === kind);
    return { positions, reversed, text: reversed ? POSITIONS[revSlot].reversed(1) : "" };
  }

  /* ---- the rules the spread bends ---- */
  function pastReady(run, cat) {
    const p = run.spread && run.spread.past;
    return !!(p && !p.rev && p.cat === cat && p.speaks > 0 && run.spread.candles > 0 && !run.study);
  }
  function spendPast(run, saved) { run.spread.past.speaks--; run.spread.candles -= Math.max(1, saved || 1); }
  function pastSilentNote(run, cats, fx) {
    const p = run.spread && run.spread.past;
    if (!p || p.rev || !cats.includes(p.cat)) return;
    if (p.speaks <= 0) note(fx, "Past: it has spoken all it can this Reading, so that miss costs composure.");
    else if (run.spread.candles <= 0) note(fx, "Past: no candles left, so that miss costs composure.");
  }
  /* Present and Future: a diagnosis from the card's chapter has just been named or found. */
  function speakOnWin(run, cat, fx) {
    const sp = run.spread;
    if (!sp || run.study || cat == null) return;
    const pr = sp.present;
    if (pr && !pr.rev && pr.cat === cat) {
      if (pr.speaks <= 0) note(fx, "Present: it has spoken all it can this Reading.");
      else if (sp.candles <= 0) note(fx, "Present: no candles left, so it stays silent.");
      else if (run.hp >= run.maxHp) note(fx, "Present: you are already composed, so it stays silent.");
      else { heal(run, 1, fx, "Present"); pr.speaks--; sp.candles--; note(fx, "Present: 1 composure restored."); }
    }
    const fu = sp.future;
    if (fu && !fu.rev && fu.cat === cat) {
      if (fu.speaks <= 0) note(fx, "Future: it has spoken all it can this Reading.");
      else if (sp.wide) note(fx, "Future: your next step is already open.");
      else { sp.wide = true; fu.speaks--; note(fx, "Future: your next step may go to any card in the next row."); }
    }
  }
  /* Mended: the first miss in its chapter that actually costs composure gives it one more speak. */
  function mendOnCost(run, cats, fx) {
    const sp = run.spread;
    if (!sp || run.study) return;
    for (const s of SLOTS) {
      const sl = sp[s];
      if (sl && !sl.rev && sl.mended && !sl.mendUsed && cats.includes(sl.cat)) {
        sl.mendUsed = true; sl.speaks++;
        note(fx, `Mended (${POSITIONS[s].name}): that cost you, so it speaks once more.`);
      }
    }
  }
  /* Reversed: turn the encounter just entered over, if a reversed card is waiting for this kind. */
  function turnOver(run, kind, fx) {
    const sp = run.spread, enc = run.enc;
    if (!sp || run.study || !(sp.rev[kind] > 0)) return;
    sp.rev[kind]--;
    enc.reversed = true;
    enc.freeLeft = 0;
    if (kind === "groups") enc.allowed = Math.max(1, enc.allowed - 1);
    note(fx, SPREAD_TEXT.enterReversed[kind]);
  }
  function reversedWin(run, fx) {
    gain(run, NUM.reversedWin, fx, "Read reversed");
    note(fx, `Read reversed and won: ${NUM.reversedWin} insight.`);
  }

  /* ---------- encounters ---------- */
  function enterNode(run, node, env, fx) {
    const r = subRng(run, "node/" + node.id);
    const C = env.C;
    if (node.kind === "case" || node.kind === "final") {
      const final = node.kind === "final";
      const day = pickContent(C, "case", env.history, run.used.case, r, { hard: final, daily: !!run.daily });
      run.used.case.push(day);
      const max = final && run.depth >= 3 ? 5 : 6;
      const open = Math.min(max, has(run, "lantern") ? 2 : 1);
      const freeLeft = final ? 0 : (run.depth >= 5 ? 0 : 1) + (has(run, "reflex_hammer") ? 1 : 0);
      run.enc = { kind: "case", final, day, max, shown: open, open, tries: [], costs: [], freeLeft, freeUsed: 0, glances: 0, done: false, won: false, chapter: false, reversed: false };
      meet(run, C.days[day].case.dx);
      if (final && run.spread) note(fx, SPREAD_TEXT.grandRounds);
      if (!final) turnOver(run, "case", fx);
    } else if (node.kind === "groups") {
      const day = pickContent(C, "groups", env.history, run.used.groups, r, { daily: !!run.daily });
      run.used.groups.push(day);
      // Tile order is seeded by the Reading, so a board met again is not laid out the same way.
      const shuffle = hashStr(String(run.seed) + "/board/" + node.id) % 233280;
      run.enc = { kind: "groups", day, shuffle, found: [], miss: 0, allowed: 4 + (has(run, "hourglass") ? 1 : 0), freeLeft: 1, sel: [], log: [], done: false, won: false, reversed: false };
      C.days[day].groups.forEach(g => meet(run, g.dx));
      turnOver(run, "groups", fx);
    } else if (node.kind === "duel") {
      const day = pickContent(C, "duel", env.history, run.used.duel, r, { daily: !!run.daily });
      run.used.duel.push(day);
      const n = C.days[day].duel.length;
      // Both options of every round are on screen, so their chapters are earned information.
      const cats = C.days[day].duel.map(x => [catOf(C, x.answer), catOf(C, x.other)]);
      run.enc = { kind: "duel", day, cats, order: [...Array(n).keys()], pos: 0, picks: Array(n).fill(null), misses: 0, freeLeft: 1, aside: false, done: false, reversed: false };
      C.days[day].duel.forEach(x => meet(run, x.answer));
      turnOver(run, "duel", fx);
    } else if (node.kind === "rest") {
      run.enc = { kind: "rest", done: false, choice: null };
    } else if (node.kind === "shop") {
      run.enc = { kind: "shop", stock: shopStock(run, r), done: false };
    } else if (node.kind === "event") {
      const pool = EVENTS.filter(e => !run.events.includes(e.id));
      const ev = pick(r, pool.length ? pool : EVENTS);
      run.events.push(ev.id);
      run.enc = { kind: "event", id: ev.id, done: false, choice: null };
    }
    run.enc.node = node.id;
  }

  /* One talisman bag per Reading: offers and shop stock are drawn from it without replacement, and it is
     refilled (with whatever she does not hold) only when it runs dry. Randomness with a memory. */
  function drawTalismans(run, n) {
    run.talBag = (run.talBag || []).filter(t => TALISMANS[t] && !run.talismans.includes(t));
    const out = [];
    while (out.length < n) {
      if (!run.talBag.length) {
        run.talRefill = (run.talRefill || 0) + 1;
        const pool = Object.keys(TALISMANS).filter(t => !run.talismans.includes(t) && !out.includes(t));
        if (!pool.length) break;
        run.talBag = shuffle(subRng(run, "talbag/" + run.talRefill), pool);
      }
      const t = run.talBag.shift();
      if (!out.includes(t) && !run.talismans.includes(t)) out.push(t);
    }
    return out;
  }
  function talismanOptions(run) { return drawTalismans(run, 3); }
  function price(run, base) {
    let p = base;
    if (run.depth >= 2) p = Math.round(p * 1.25);
    if (has(run, "silver_bell")) p = Math.round(p * 0.75);
    return p;
  }
  function shopStock(run, r) {
    const tal = drawTalismans(run, 2);
    const tin = shuffle(r, Object.keys(TINCTURES)).slice(0, run.depth >= 2 ? 2 : 3);
    return [
      ...tal.map(id => ({ type: "talisman", id, base: NUM.price.talisman, sold: false })),
      ...tin.map(id => ({ type: "tincture", id, base: NUM.price.tincture, sold: false })),
      { type: "heal", id: "heal", base: NUM.price.heal, sold: false },
      { type: "mend", id: "mend", base: NUM.price.mend, sold: false },
    ];
  }

  /* What a miss in a consultation will cost right now. Used both to decide and to show the cost. */
  /* guessCat: the chapter of the diagnosis she is about to guess (her own choice, so earned
     information). It only matters when a Past card is laid upright in that chapter. */
  function caseMissCost(run, enc, sameChapter, guessCat) {
    if (run.study) return { cost: 0, cause: "study" };
    const glanceOk = !enc.final && !enc.reversed && sameChapter && (run.depth < 4 || enc.glances === 0);
    let cost, cause;
    if (glanceOk) { cost = 0; cause = "glance"; }
    else if (enc.freeLeft > 0) { cost = 0; cause = enc.freeUsed >= 1 && has(run, "reflex_hammer") ? "hammer" : "free"; }
    else if (!enc.final && guessCat != null && pastReady(run, guessCat)) {
      // Past covers what the miss would have cost (including the 1 for running out), up to the candles left.
      const lastP = enc.shown >= enc.max;
      const spent = (enc.costs || []).reduce((n, x) => n + x.cost, 0);
      const would = Math.max(0, Math.min(1 + (lastP ? 1 : 0), CASE_CAP - spent));
      if (would > 0) {
        const saved = Math.min(would, run.spread.candles);
        return { cost: would - saved, cause: "past", last: lastP, saved };
      }
      return caseMissCost(run, enc, sameChapter, null);
    }
    else if (run.steady > 0) { cost = 0; cause = "steady"; }
    else { cost = 1; cause = null; }
    const last = enc.shown >= enc.max;
    cost += last ? 1 : 0;
    // One ordinary consultation can never take more than CASE_CAP composure in total, so a single
    // hard case cannot end a Reading from full health. Grand Rounds is uncapped.
    if (!enc.final && cost > 0) {
      const spent = (enc.costs || []).reduce((n, x) => n + x.cost, 0);
      if (spent + cost > CASE_CAP) { cost = Math.max(0, CASE_CAP - spent); if (!cost) cause = "cap"; }
    }
    return { cost, cause, last };
  }
  /* The cost of her next miss, as two cases (her guess shares the answer's chapter, or not), so the
     preview never reveals which applies. Pass guessCat (the chapter of the diagnosis she is about to
     guess) to include her Past card; `past` gives both cases for a guess in the Past card's chapter. */
  function previewCase(run, guessCat) {
    const enc = run.enc;
    const out = { inChapter: caseMissCost(run, enc, true, guessCat), other: caseMissCost(run, enc, false, guessCat) };
    const p = run.spread && run.spread.past;
    out.past = p && !p.rev && !enc.final
      ? { cat: p.cat, inChapter: caseMissCost(run, enc, true, p.cat), other: caseMissCost(run, enc, false, p.cat) }
      : null;
    return out;
  }
  /* Sorting and differential misses. In a differential the round's two options are on screen, so a
     Past card in either option's chapter is counted. */
  function previewMistake(run) {
    const enc = run.enc;
    if (run.study) return { cost: 0, cause: "study" };
    if (enc.freeLeft > 0) return { cost: 0, cause: "free" };
    if (enc.kind === "duel" && enc.cats) {
      const cats = enc.cats[enc.order[enc.pos]] || [];
      if (cats.some(c => pastReady(run, c))) return { cost: 0, cause: "past", saved: 1 };
    }
    if (run.steady > 0) return { cost: 0, cause: "steady" };
    return { cost: 1, cause: null };
  }
  const CASE_CAP = 3;
  const CAUSE_NOTE = {
    cap: "This case has taken all it can from you: further misses here cost nothing.",
    glance: "Glancing miss: right chapter, so it costs nothing.",
    free: "Thinking aloud: your first wrong guess is free.",
    hammer: "Reflex Hammer: the second wrong guess is free too.",
    steady: "Steady Hand: that one costs nothing. The tincture is used.",
    freeSort: "First mistake on the board is free.",
    freeDuel: "First miss in a differential is free.",
    past: "Past: a miss in this chapter costs nothing.",
    pastPart: "Past: the last candle covers part of that miss; you pay the rest.",
  };

  function caseGuess(run, dx, env, fx) {
    const enc = run.enc, C = env.C;
    if (enc.done || enc.tries.includes(dx)) return;
    const c = C.days[enc.day].case;
    const ans = c.dx;
    enc.tries.push(dx);
    if (dx === ans) {
      enc.done = true; enc.won = true;
      if (run.study) { fx.push({ type: "right" }); card(run, fx, env, ans, "plain", "case"); }
      else {
        fx.push({ type: "right" });
        const unused = enc.max - enc.shown;
        if (enc.final) gain(run, NUM.finalInsight, fx, "Grand Rounds");
        else gain(run, NUM.caseBase + NUM.perClue * unused, fx, unused ? `${unused} clue${unused === 1 ? "" : "s"} unread` : "Consultation");
        if (has(run, "owl_feather") && enc.freeLeft > 0) gain(run, NUM.owl * enc.freeLeft, fx, `Owl Feather: ${enc.freeLeft} free guess${enc.freeLeft === 1 ? "" : "es"} unused`);
        if (has(run, "stethoscope") && enc.shown <= 3 && heal(run, 1, fx, "Stethoscope")) note(fx, "Stethoscope: named by the third clue, 1 composure restored.");
        if (enc.reversed) reversedWin(run, fx);
        card(run, fx, env, ans, editionFor(run, enc.shown, enc.final), enc.final ? "final" : "case");
        if (!enc.final) speakOnWin(run, catOf(C, ans), fx);
      }
      fx.push({ type: "played", kind: "case", day: enc.day, won: true, n: enc.tries.length });
      return;
    }
    const guessCat = catOf(C, dx);
    const same = guessCat != null && guessCat === catOf(C, ans);
    const mc = caseMissCost(run, enc, same, guessCat);
    if (mc.cause === "glance") enc.glances++;
    if (mc.cause === "free" || mc.cause === "hammer") { enc.freeLeft--; enc.freeUsed++; }
    if (mc.cause === "steady") run.steady--;
    if (mc.cause === "past") spendPast(run, mc.saved);
    (enc.costs = enc.costs || []).push({ dx, cost: mc.cost, cause: mc.cause, same });
    if (!run.study) {
      if (mc.cause === "past") note(fx, mc.cost ? CAUSE_NOTE.pastPart : CAUSE_NOTE.past);
      else if (CAUSE_NOTE[mc.cause]) note(fx, CAUSE_NOTE[mc.cause]);
      if (mc.cost > 0 && !enc.final && mc.cause !== "past") pastSilentNote(run, [guessCat], fx);
    }
    fx.push({ type: "wrong", glance: mc.cause === "glance" });
    if (mc.last) {
      enc.done = true; enc.won = false;
      if (!run.study) {
        note(fx, mc.cause === "cap" ? "Out of clues. The answer is shown." : mc.cost ? "Out of clues: that costs 1 more composure, and the answer is shown." : "Out of clues. The answer is shown.");
        wrong(run, ans, "case", fx);
      }
      hurt(run, mc.cost, fx, `${enc.final ? "Grand Rounds" : "A consultation"} ran out of clues`);
      if (mc.cost > 0 && !enc.final) mendOnCost(run, [guessCat], fx);
      fx.push({ type: "played", kind: "case", day: enc.day, won: false, n: enc.tries.length });
    } else {
      enc.shown++;
      hurt(run, mc.cost, fx, `A wrong guess at ${enc.final ? "Grand Rounds" : "a consultation"}`);
      if (mc.cost > 0 && !enc.final && run.outcome !== "defeat") mendOnCost(run, [guessCat], fx);
      if (run.outcome === "defeat") { enc.done = true; wrong(run, ans, "case", fx); fx.push({ type: "played", kind: "case", day: enc.day, won: false, n: enc.tries.length }); }
    }
  }

  /* Tile order. `shuffle` is the board's run-seeded number (enc.shuffle); without it (Study, saves from
     before version 2) the original per-day order is kept. Use boardOrder(C, enc) for a live board. */
  function groupsOrder(C, day, shuffle) {
    const g = C.days[day].groups;
    return seededShuffle(g.flatMap((grp, gi) => grp.tiles.map(t => ({ t, gi }))), shuffle != null ? shuffle : day * 7 + 1);
  }
  const boardOrder = (C, enc) => groupsOrder(C, enc.day, enc.shuffle);
  function groupsSubmit(run, env, fx) {
    const enc = run.enc, C = env.C;
    if (enc.done || enc.sel.length !== 4) return;
    const g = C.days[enc.day].groups;
    const order = boardOrder(C, enc);
    const gis = enc.sel.map(t => order.find(o => o.t === t).gi);
    const counts = [0, 0, 0, 0]; gis.forEach(i => counts[i]++);
    const best = counts.indexOf(Math.max(...counts));
    enc.log.push(gis);
    if (counts[best] === 4) {
      enc.found.push(best); enc.sel = [];
      fx.push({ type: "right", group: best });
      if (!run.study) speakOnWin(run, catOf(C, g[best].dx), fx);
      if (enc.found.length === 4) {
        enc.done = true; enc.won = true;
        if (!run.study) gain(run, NUM.groupsBase + NUM.perMistake * (enc.allowed - enc.miss), fx, "Board sorted");
        if (!run.study && enc.reversed) reversedWin(run, fx);
        g.forEach(x => card(run, fx, env, x.dx, "plain", "groups"));
        fx.push({ type: "played", kind: "groups", day: enc.day, won: true });
      }
      return;
    }
    enc.miss++;
    const pm = previewMistake(run);
    if (pm.cause === "free") enc.freeLeft--;
    if (pm.cause === "steady") run.steady--;
    if (!run.study) note(fx, pm.cause === "free" ? CAUSE_NOTE.freeSort : pm.cause === "steady" ? CAUSE_NOTE.steady : counts[best] === 3 ? "One away." : "Not a group.");
    fx.push({ type: "wrong", oneAway: counts[best] === 3 });
    hurt(run, pm.cost, fx, "A mistake on a sorting board");
    if (enc.miss >= enc.allowed || run.outcome === "defeat") {
      enc.done = true; enc.won = false;
      if (!run.study) {
        g.forEach((x, i) => { if (!enc.found.includes(i)) wrong(run, x.dx, "groups", fx); });
        if (has(run, "quill") && enc.found.length) {
          gain(run, NUM.quillPerGroup * enc.found.length, fx, "Quill: groups you found");
          enc.found.forEach(i => card(run, fx, env, g[i].dx, "plain", "groups"));
          note(fx, "Quill: the groups you found are kept.");
        }
      }
      fx.push({ type: "played", kind: "groups", day: enc.day, won: false });
    }
  }

  function duelPick(run, dx, env, fx) {
    const enc = run.enc, C = env.C;
    const rounds = C.days[enc.day].duel;
    const ri = enc.order[enc.pos];
    if (enc.done || enc.picks[ri] != null) return;
    const rd = rounds[ri];
    if (dx !== rd.answer && dx !== rd.other) return;
    enc.picks[ri] = dx;
    const cats = [catOf(C, rd.answer), catOf(C, rd.other)];
    if (dx === rd.answer) {
      fx.push({ type: "right" });
      // A right pick names the diagnosis: its card is won.
      card(run, fx, env, rd.answer, "plain", "duel");
      if (!run.study) speakOnWin(run, cats[0], fx);
    } else {
      enc.misses++;
      const pm = previewMistake(run);
      if (pm.cause === "free") enc.freeLeft--;
      if (pm.cause === "steady") run.steady--;
      if (pm.cause === "past") spendPast(run, 1);
      if (!run.study && pm.cost === 0) note(fx, pm.cause === "free" ? CAUSE_NOTE.freeDuel : pm.cause === "past" ? CAUSE_NOTE.past : CAUSE_NOTE.steady);
      if (!run.study && pm.cost > 0) pastSilentNote(run, cats, fx);
      if (!run.study) wrong(run, rd.answer, "duel", fx);
      fx.push({ type: "wrong" });
      hurt(run, pm.cost, fx, "A miss in a differential");
      if (pm.cost > 0 && run.outcome !== "defeat") mendOnCost(run, cats, fx);
      if (run.outcome === "defeat") enc.done = true;
    }
  }
  function duelNext(run, env, fx) {
    const enc = run.enc, C = env.C;
    const rounds = C.days[enc.day].duel;
    if (enc.done || enc.picks[enc.order[enc.pos]] == null) return;
    enc.pos++;
    if (enc.pos < rounds.length) return;
    enc.done = true;
    const score = rounds.filter((x, i) => enc.picks[i] === x.answer).length;
    enc.score = score;
    if (!run.study) {
      gain(run, NUM.duelPerRight * score, fx, `${score} of ${rounds.length}`);
      if (score === rounds.length && heal(run, 1, fx, "Five of five")) note(fx, "Five of five: 1 composure restored.");
      if (score === rounds.length) { rounds.forEach(x => card(run, fx, env, x.answer, "foil", "duel")); note(fx, "Five of five: this differential's cards come as foil."); }
      if (enc.reversed && score >= NUM.duelTalismanAt) reversedWin(run, fx);
      if (has(run, "tea_cup") && heal(run, 1, fx, "Tea Cup")) note(fx, "Tea Cup: 1 composure restored.");
      if (score >= NUM.duelTalismanAt) enc.reward = { type: "talisman", options: talismanOptions(run, "duel/" + enc.node), source: "duel" };
    }
    fx.push({ type: "played", kind: "duel", day: enc.day, won: score >= 4 });
  }

  function useTincture(run, id, env, fx) {
    const i = run.tinctures.indexOf(id);
    if (i < 0 || !TINCTURES[id]) return;
    const enc = run.enc;
    const liveCase = enc && enc.kind === "case" && !enc.done;
    if (TINCTURES[id].where === "case" && !liveCase) return;
    if (id === "tonic" && run.hp >= run.maxHp) return;
    if (id === "second_opinion") { if (enc.chapter) return; enc.chapter = true; }
    if (id === "steady_hand") run.steady++;
    if (id === "tonic") heal(run, 1, fx, "Tonic");
    run.tinctures.splice(i, 1);
    note(fx, `${TINCTURES[id].name}: ${TINCTURES[id].desc.charAt(0).toLowerCase() + TINCTURES[id].desc.slice(1)}`);
  }

  function giveTincture(run, id, fx) {
    if (run.tinctures.length >= TINCTURE_CAP) { note(fx, `Your bag holds ${TINCTURE_CAP} tinctures; the ${TINCTURES[id].name} is left behind.`); return false; }
    run.tinctures.push(id); fx.push({ type: "tincture", id }); return true;
  }

  function leaveEncounter(run, env, fx) {
    const enc = run.enc;
    if (run.outcome) { run.phase = "end"; run.enc = null; fx.push({ type: "end", outcome: run.outcome }); return; }
    if (enc && enc.reward) { run.reward = enc.reward; run.phase = "reward"; run.enc = null; return; }
    run.enc = null; run.phase = "map";
  }

  /* ---------- the reducer ---------- */
  function act(prev, a, env) {
    const run = migrateRun(clone(prev));
    const fx = [];
    const enc = run.enc;
    switch (a.t) {
      case "lay": layAction(run, a, env, fx); break;
      case "step": {
        if (run.phase !== "map" || !reachable(run).includes(a.node)) break;
        const node = nodeOf(run, a.node);
        if (run.spread && run.spread.wide) {
          const cur = run.at && nodeOf(run, run.at);
          run.spread.wide = false;
          if (cur && !cur.next.includes(node.id)) note(fx, "Future: you stepped off the thread.");
        }
        run.at = node.id; run.visited.push(node.id); run.phase = "enc";
        enterNode(run, node, env, fx);
        fx.push({ type: "step", kind: node.kind });
        break;
      }
      case "guess": if (enc && enc.kind === "case") caseGuess(run, a.dx, env, fx); break;
      case "tile": {
        if (!enc || enc.kind !== "groups" || enc.done) break;
        const i = enc.sel.indexOf(a.tile);
        if (i >= 0) enc.sel.splice(i, 1); else if (enc.sel.length < 4) enc.sel.push(a.tile);
        break;
      }
      case "clear": if (enc && enc.kind === "groups") enc.sel = []; break;
      case "submit": if (enc && enc.kind === "groups") groupsSubmit(run, env, fx); break;
      case "pick": if (enc && enc.kind === "duel") duelPick(run, a.dx, env, fx); break;
      case "next": if (enc && enc.kind === "duel") duelNext(run, env, fx); break;
      case "aside": {
        if (!enc || enc.kind !== "duel" || enc.done || enc.aside || !has(run, "magnifier")) break;
        if (enc.picks[enc.order[enc.pos]] != null || enc.pos >= enc.order.length - 1) break;
        enc.order.push(enc.order.splice(enc.pos, 1)[0]); enc.aside = true;
        note(fx, "Magnifier: this round is set aside until last.");
        break;
      }
      case "use": useTincture(run, a.id, env, fx); break;
      case "rest": {
        if (!enc || enc.kind !== "rest" || enc.done) break;
        // Rest must always be takeable: at full composure with nothing to reflect on, a disabled
        // Rest left no way off this screen. A full-health rest pays a little insight instead.
        if (run.hp >= run.maxHp) gain(run, NUM.restFullInsight, fx, "A quiet moment");
        else heal(run, NUM.restHeal, fx, "Rest");
        enc.done = true; enc.choice = "rest";
        break;
      }
      case "reflect": {
        if (!enc || enc.kind !== "rest" || enc.done) break;
        if (!run.log.wrong.some(w => w.dx === a.dx) || run.log.reflected.includes(a.dx)) break;
        run.log.reflected.push(a.dx);
        gain(run, NUM.reflectInsight, fx, "Reflection");
        enc.done = true; enc.choice = "reflect"; enc.dx = a.dx;
        break;
      }
      case "buy": {
        if (!enc || enc.kind !== "shop") break;
        const it = enc.stock[a.i];
        if (!it || it.sold) break;
        const p = price(run, it.base);
        if (run.insight < p) break;
        if (it.type === "tincture" && run.tinctures.length >= TINCTURE_CAP) break;
        if (it.type === "heal" && run.hp >= run.maxHp) break;
        run.insight -= p; it.sold = true;
        fx.push({ type: "spend", n: p });
        if (it.type === "talisman") { run.talismans.push(it.id); fx.push({ type: "talisman", id: it.id }); }
        if (it.type === "tincture") giveTincture(run, it.id, fx);
        if (it.type === "heal") heal(run, 1, fx, "The Apothecary");
        if (it.type === "mend") { run.maxHp++; heal(run, 1, fx, "The Apothecary"); }
        break;
      }
      case "event": {
        if (!enc || enc.kind !== "event" || enc.done) break;
        const ev = EVENTS.find(e => e.id === enc.id);
        const ch = ev.choices[a.i];
        if (!ch || !choiceAllowed(run, ch.fx)) break;
        const f = ch.fx;
        if (f.insight < 0) { run.insight += f.insight; fx.push({ type: "spend", n: -f.insight }); }
        if (f.insight > 0) gain(run, f.insight, fx, ev.title);
        if (f.maxHp) run.maxHp += f.maxHp;
        if (f.hp > 0) heal(run, f.hp, fx, ev.title);
        if (f.hp < 0) hurt(run, -f.hp, fx, ev.title);
        if (f.tincture) giveTincture(run, f.tincture, fx);
        if (f.talisman) enc.reward = { type: "talisman", options: talismanOptions(run, "ev/" + enc.node), source: "event" };
        enc.done = true; enc.choice = a.i;
        break;
      }
      case "choose": {
        if (run.phase !== "reward" || !run.reward || !run.reward.options.includes(a.id)) break;
        run.talismans.push(a.id); fx.push({ type: "talisman", id: a.id });
        run.reward = null; run.phase = "map";
        break;
      }
      case "skip": if (run.phase === "reward") { run.reward = null; run.phase = "map"; } break;
      case "done": {
        if (run.phase !== "enc" || !enc) break;
        if (!enc.done && !["shop"].includes(enc.kind)) break;
        if (enc.kind === "case" && enc.final && enc.won) { run.outcome = "victory"; run.log.ended = "Grand Rounds, named."; }
        leaveEncounter(run, env, fx);
        break;
      }
      case "abandon": {
        if (run.outcome) break;
        run.outcome = "defeat"; run.log.ended = "You closed the Reading early.";
        run.enc = null; run.reward = null; run.phase = "end"; fx.push({ type: "end", outcome: "defeat" });
        break;
      }
      default: break;
    }
    run.log.notes = fx.filter(f => f.type === "note").map(f => f.text);
    return { run, fx };
  }

  function choiceAllowed(run, f) {
    if (f.insight < 0 && run.insight < -f.insight) return false;
    if (f.hp < 0 && run.hp + f.hp <= 0) return false;
    return true;
  }

  /* ---------- meta: the Deck and past Readings ---------- */
  /* Save version 2 adds: marks {dx: {mended, sealed}}, missed {dx: 1} (ever got wrong), bag (the deal's
     marble bag: owned diagnoses not yet dealt), lastSpread (what was laid last, for "lay as before"). */
  const META_V = 2, RUN_V = 2;
  function newMeta() {
    return { v: META_V, deck: {}, readings: 0, wins: 0, streak: 0, bestStreak: 0, bestGathered: 0, depthUnlocked: 0, depth: 0, tips: {}, history: [], marks: {}, missed: {}, bag: [], lastSpread: null, styles: { unlocked: ["linocut"], opened: ["linocut"], seen: {} } };
  }
  /* Bring any older or partial meta up to the current shape. Never throws; never removes a card. */
  function migrateMeta(meta) {
    const m = Object.assign(newMeta(), clone(meta || {}));
    for (const k of ["deck", "marks", "missed", "tips"]) if (!m[k] || typeof m[k] !== "object" || Array.isArray(m[k])) m[k] = {};
    if (!Array.isArray(m.bag)) m.bag = [];
    if (!Array.isArray(m.history)) m.history = [];
    m.styles = stylesState(m);
    m.v = META_V;
    return m;
  }
  /* Bring a saved Reading up to the current shape: cut talismans and tinctures are dropped quietly
     (nothing refunded), a reward or shop offering only cut items is cleared, and new fields get
     their defaults. Runs on every act(), so a stale save can never crash a rule. Never throws on a
     well-formed old save. */
  function migrateRun(run) {
    if (!run || typeof run !== "object") return run;
    const known = id => !CUT.includes(id);
    run.talismans = (run.talismans || []).filter(t => known(t) && TALISMANS[t]);
    run.tinctures = (run.tinctures || []).filter(t => known(t) && TINCTURES[t]);
    run.talBag = (run.talBag || []).filter(t => TALISMANS[t]);
    if (run.talRefill == null) run.talRefill = 0;
    if (!Array.isArray(run.dealt)) run.dealt = [];
    if (run.bagAfter === undefined) run.bagAfter = null;
    if (run.spread === undefined) run.spread = null;
    if (run.reward) {
      run.reward.options = (run.reward.options || []).filter(t => TALISMANS[t]);
      if (!run.reward.options.length) { run.reward = null; if (run.phase === "reward") run.phase = "map"; }
    }
    const enc = run.enc;
    if (enc) {
      delete enc.narrowed; delete enc.looked;
      if (enc.kind === "shop" && Array.isArray(enc.stock)) enc.stock = enc.stock.filter(s => s.type === "talisman" ? !!TALISMANS[s.id] : s.type === "tincture" ? !!TINCTURES[s.id] : true);
      if (enc.reward) {
        enc.reward.options = (enc.reward.options || []).filter(t => TALISMANS[t]);
        if (!enc.reward.options.length) enc.reward = null;
      }
    }
    run.v = RUN_V;
    return run;
  }
  function awardCard(deck, dx, edition) {
    const d = Object.assign({}, deck);
    const old = d[dx];
    if (!old || edRank(edition) > edRank(old)) d[dx] = edition;
    return d;
  }
  function applyFx(meta, fx, run) {
    let m = migrateMeta(meta);
    for (const f of fx) {
      // Mended is a Reading's mark: Study has no stakes, so a miss or a later win there never counts.
      const staked = !(run && run.study);
      if (f.type === "missed" && staked) m.missed[f.dx] = 1;
      if (f.type === "card") {
        m.deck = awardCard(m.deck, f.dx, f.edition);
        const mk = Object.assign({}, m.marks[f.dx]);
        if (m.missed[f.dx] && staked) mk.mended = true;     // named in a Reading after once getting it wrong
        if (f.from === "final") mk.sealed = true; // named at Grand Rounds
        if (mk.mended || mk.sealed) m.marks[f.dx] = mk;
      }
      if (f.type === "laid") { m.bag = f.bag.slice(); m.lastSpread = f.spread; }
      if (f.type === "end" && run && !run.study) {
        m.readings++;
        const won = f.outcome === "victory";
        if (won) { m.wins++; m.streak++; if (run.depth >= m.depthUnlocked) m.depthUnlocked = Math.min(MAX_DEPTH, run.depth + 1); }
        else m.streak = 0;
        m.bestStreak = Math.max(m.bestStreak, m.streak);
        m.bestGathered = Math.max(m.bestGathered, run.gathered);
        m.history.unshift({ at: run.started || 0, outcome: f.outcome, depth: run.depth, gathered: run.gathered, cards: run.log.cards.length, daily: run.daily || null });
        m.history = m.history.slice(0, 30);
      }
    }
    return m;
  }

  /* ---------- deck styles: earned by meta-objectives ----------
     Night linocut is the starting deck. Each other style is earned by one kind of mastery, judged
     from meta (and the static content, for chapters) alone, so progress already made counts.
     State lives in meta.styles: unlocked (goal met: a sealed box is waiting), opened (she has opened
     it), seen ({goalId: have} last shown to her, so the end of a Reading can fill new pips).
     Nothing here reads or changes a Reading: it cannot alter a run's outcome. */
  const BASE_STYLE = "linocut";
  const chaptersOf = C => [...new Set(((C && C.dx) || []).map(d => d.cat))];
  const STYLE_GOALS = [
    { id: "grand", style: "riso", name: "Risograph", meter: "seal", rule: "Win a Reading: name the Grand Rounds case.",
      progress: meta => { const n = (meta && meta.wins) > 0 ? 1 : 0; return { have: n, need: 1, done: n >= 1 }; } },
    { id: "chapters", style: "rws", name: "Classic", meter: "pips", rule: "Hold a card from every chapter.",
      progress: (meta, C) => {
        const cats = chaptersOf(C), need = cats.length || 19;
        const byId = {}; ((C && C.dx) || []).forEach(d => { byId[d.id] = d.cat; });
        const held = new Set(Object.keys((meta && meta.deck) || {}).map(id => byId[id]).filter(Boolean));
        const have = cats.filter(c => held.has(c)).length;
        return { have, need, done: have >= need, held: cats.map(c => held.has(c)) };
      } },
    { id: "holo", style: "pastel", name: "Pastel", meter: "diamonds", rule: "Hold five holo cards.",
      progress: meta => { const have = Object.values((meta && meta.deck) || {}).filter(e => e === "holo").length; return { have: Math.min(have, 5), need: 5, done: have >= 5 }; } },
  ];
  function stylesState(meta) {
    const s = meta && meta.styles && typeof meta.styles === "object" ? meta.styles : {};
    const list = a => Array.isArray(a) ? a.filter(x => typeof x === "string") : [];
    const unlocked = [...new Set([BASE_STYLE, ...list(s.unlocked)])];
    const opened = [...new Set([BASE_STYLE, ...list(s.opened)])].filter(x => unlocked.includes(x));
    const seen = s.seen && typeof s.seen === "object" && !Array.isArray(s.seen) ? Object.assign({}, s.seen) : {};
    return { unlocked, opened, seen };
  }
  /* Every goal with its progress and where its box stands. shipped: style ids whose art exists. */
  function styleProgress(meta, C, shipped) {
    const st = stylesState(meta);
    return STYLE_GOALS.map(g => {
      const p = g.progress(meta, C);
      const unlocked = st.unlocked.includes(g.style), opened = st.opened.includes(g.style);
      const ready = !shipped || shipped.includes(g.style);
      return { id: g.id, style: g.style, name: g.name, meter: g.meter, rule: g.rule, have: p.have, need: p.need, done: p.done, held: p.held || null,
        seen: Math.min(st.seen[g.id] == null ? p.have : st.seen[g.id], p.have), unlocked, opened,
        state: opened ? "opened" : unlocked ? (ready ? "waiting" : "arriving") : "sealed" };
    });
  }
  /* Unlock every style whose goal is met (never locks one again). Returns a new meta. */
  function syncStyles(meta, C) {
    const m = migrateMeta(meta);
    const st = stylesState(m);
    for (const g of STYLE_GOALS) if (g.progress(m, C).done && !st.unlocked.includes(g.style)) st.unlocked.push(g.style);
    m.styles = st;
    return m;
  }
  /* She opened the box: only an unlocked style can be opened. */
  function openStyle(meta, style) {
    const m = migrateMeta(meta);
    const st = stylesState(m);
    if (st.unlocked.includes(style) && !st.opened.includes(style)) st.opened.push(style);
    m.styles = st;
    return m;
  }
  /* The pips she has now been shown. */
  function markStylesSeen(meta, C) {
    const m = migrateMeta(meta);
    const st = stylesState(m);
    for (const g of STYLE_GOALS) st.seen[g.id] = g.progress(m, C).have;
    m.styles = st;
    return m;
  }
  /* Which style to show: her preference if she has opened it and it is shipped, else the base. The
     preference itself is never changed here, so it comes back once earned. */
  function styleToUse(meta, preferred, shipped) {
    const st = stylesState(meta);
    const ok = id => !!id && st.opened.includes(id) && (!shipped || shipped.includes(id));
    return ok(preferred) ? preferred : BASE_STYLE;
  }

  /* The Deck at a glance, read-only: how many cards she holds, by edition and by mark, and per
     chapter (in content order; full = she holds the whole chapter, as fullSuit). Changes nothing. */
  function collection(meta, C) {
    const deck = (meta && meta.deck) || {}, marks = (meta && meta.marks) || {};
    const out = { held: 0, total: 0, plain: 0, foil: 0, holo: 0, mended: 0, sealed: 0, chapters: [] };
    const byCat = {};
    for (const d of (C && C.dx) || []) {
      out.total++;
      let c = byCat[d.cat];
      if (!c) { c = byCat[d.cat] = { cat: d.cat, need: 0, have: 0, plain: 0, foil: 0, holo: 0, full: false }; out.chapters.push(c); }
      c.need++;
      const ed = deck[d.id];
      if (!ed) continue;
      const e = ed === "foil" || ed === "holo" ? ed : "plain";
      c.have++; c[e]++; out.held++; out[e]++;
      const mk = marks[d.id] || {};
      if (mk.mended) out.mended++;
      if (mk.sealed) out.sealed++;
    }
    out.chapters.forEach(c => { c.full = c.need > 0 && c.have === c.need; });
    return out;
  }

  /* Key criteria text for a diagnosis: from a case if one exists, else from its sorting tiles. */
  function keyFor(C, dx) {
    const d = C.days.find(x => x.case && x.case.dx === dx);
    if (d && d.case.key) return { key: d.case.key, why: d.case.why };
    for (const x of C.days) for (const g of x.groups || []) if (g.dx === dx) return { key: g.tiles.join(". ") + ".", why: "" };
    return { key: "", why: "" };
  }

  /* Talisman offer for a fresh study/test run state. */
  function studyRun() { return { study: true, talismans: [], tinctures: [], steady: 0, hp: 99, maxHp: 99, insight: 0, gathered: 0, depth: 0, log: { cards: [], met: [], wrong: [], reflected: [], notes: [] }, seed: "study" }; }

  function todaySeed(date) { return "daily/" + date; }

  return {
    rng, hashStr, shuffle, seededShuffle, keyOf, itemOf,
    TALISMANS, TINCTURES, TINCTURE_CAP, DEPTHS, MAX_DEPTH, NUM, EVENTS, KIND_LABEL, ROWS, CAUSE_NOTE,
    genMap, allPaths, mapOk, reachable, nodeOf,
    pickContent, newRun, act, price, previewCase, previewMistake, caseMissCost, describeFx, choiceAllowed,
    editionFor, edRank, awardCard, applyFx, newMeta, keyFor, groupsOrder, boardOrder, studyRun, todaySeed,
    CUT, POSITIONS, SLOTS, SPREAD_TEXT, migrateMeta, migrateRun,
    previewSpread, layPreview, encounterTouches, slotRule, markRules, speaksFor, fullSuit,
    BASE_STYLE, STYLE_GOALS, styleProgress, syncStyles, openStyle, markStylesSeen, styleToUse,
    collection,
  };
});

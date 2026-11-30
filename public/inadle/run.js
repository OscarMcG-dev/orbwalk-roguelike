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
    owl_feather:    { name: "Owl Feather",    desc: "Win a consultation with free guesses unused and earn 3 insight for each one left.", flavour: "Wisdom is often the guess not made.", pairs: ["reflex_hammer"] },
    pocket_manual:  { name: "Pocket Manual",  desc: "Once per sorting board, look up one tile: it is labelled with its diagnosis.", flavour: "Everyone carries one. Nobody admits to opening it.", pairs: [] },
    tea_cup:        { name: "Tea Cup",        desc: "Restore 1 composure after each differential.", flavour: "Five vignettes, then the kettle.", pairs: [] },
    magnifier:      { name: "Magnifier",      desc: "Once per differential, set the current round aside and return to it last.", flavour: "Look closer, later.", pairs: [] },
    stethoscope:    { name: "Stethoscope",    desc: "Name a consultation by its third clue and restore 1 composure.", flavour: "Listen early and you hear it early.", pairs: ["lantern"] },
    quill:          { name: "Quill",          desc: "A sorting board that beats you still keeps the groups you found: their cards, and 2 insight each.", flavour: "What you write down, you keep.", pairs: ["hourglass"] },
    prism:          { name: "Prism",          desc: "Editions come one clue easier: holo by clue 3, foil by clue 5.", flavour: "The same light, split finer.", pairs: ["lantern"] },
    compass:        { name: "Compass",        desc: "On the spread, step to any card in the next row, joined or not.", flavour: "The thread is a suggestion.", pairs: [] },
    lucky_coin:     { name: "Lucky Coin",     desc: "All insight you gain is increased by a quarter (rounded up).", flavour: "Fortune keeps the prepared company.", pairs: ["silver_bell"] },
    silver_bell:    { name: "Silver Bell",    desc: "Everything at the Apothecary costs a quarter less.", flavour: "The apothecary knows this ring.", pairs: ["lucky_coin"] },
  };
  const TINCTURES = {
    second_opinion:    { name: "Second Opinion",    desc: "Shows the chapter of the current consultation.", where: "case" },
    differential_list: { name: "Differential List", desc: "Narrows the current consultation to four candidates.", where: "case" },
    steady_hand:       { name: "Steady Hand",       desc: "Your next costly mistake costs nothing.", where: "any" },
    tonic:             { name: "Tonic",             desc: "Restore 1 composure.", where: "any" },
  };
  const TINCTURE_CAP = 3;

  const DEPTHS = [
    null,
    { name: "Short night", desc: "Composure starts and tops out at 4." },
    { name: "Dear apothecary", desc: "Prices rise by a quarter and only two tinctures are stocked." },
    { name: "The examiner's clock", desc: "Grand Rounds gives five clues, not six." },
    { name: "Second-guessing", desc: "Only your first right-chapter miss in a consultation is glancing; later ones cost." },
    { name: "Thinking silently", desc: "Consultations no longer give a free first guess." },
  ];
  const MAX_DEPTH = 5;

  const NUM = {
    hp: 5, restHeal: 2, restFullInsight: 3, reflectInsight: 5,
    caseBase: 3, perClue: 2, owl: 3,
    groupsBase: 3, perMistake: 2, quillPerGroup: 2,
    duelPerRight: 2, duelTalismanAt: 4,
    finalInsight: 10,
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
      choices: [{ label: "Take what she offers", fx: { tincture: "tonic" } }, { label: "Pay for the good stuff", fx: { insight: -6, tincture: "differential_list" } }] },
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
    if (has(run, "compass")) return run.map.nodes.filter(n => n.row === cur.row + 1).map(n => n.id);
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
      v: 1, seed, daily: opts.daily || null, depth, first,
      map: genMap(seed, first),
      at: null, visited: [], phase: "map",
      hp: maxHp, maxHp, insight: 0, gathered: 0,
      talismans: [], tinctures: [], steady: 0, saltsUsed: false,
      used: { case: [], groups: [], duel: [] }, events: [],
      enc: null, reward: null, outcome: null,
      log: { cards: [], met: [], wrong: [], reflected: [], ended: "", notes: [] },
      started: opts.now || 0,
    };
    if (!first) run.reward = { type: "talisman", options: talismanOptions(run, "start"), source: "start" };
    if (run.reward) run.phase = "reward";
    return run;
  }

  /* ---------- helpers ---------- */
  const has = (run, t) => run.talismans.includes(t);
  function gain(run, n, fx, why) {
    if (n <= 0) return 0;
    let g = n;
    if (has(run, "lucky_coin")) g = Math.ceil(n * 1.25);
    run.insight += g; run.gathered += g;
    fx.push({ type: "insight", n: g, why: why + (g !== n ? " (Lucky Coin)" : "") });
    return g;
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
  function wrong(run, dx, from) { if (!run.log.wrong.some(w => w.dx === dx)) run.log.wrong.push({ dx, from }); }
  const EDS = ["plain", "foil", "holo"];
  const edRank = e => Math.max(0, EDS.indexOf(e));
  function card(run, fx, env, dx, edition) {
    const deck = (env && env.deck) || {};
    const prevRun = run.log.cards.find(c => c.dx === dx);
    const owned = deck[dx];
    const before = Math.max(owned ? edRank(owned) : -1, prevRun ? edRank(prevRun.edition) : -1);
    const isNew = !owned && !prevRun;
    const upgraded = !isNew && edRank(edition) > before;
    if (prevRun) { if (edRank(edition) > edRank(prevRun.edition)) prevRun.edition = edition; }
    else run.log.cards.push({ dx, edition, isNew });
    fx.push({ type: "card", dx, edition, isNew, upgraded });
  }

  function editionFor(run, shown, final) {
    const p = has(run, "prism") ? 1 : 0;
    let ed = shown <= 2 + p ? "holo" : shown <= 4 + p ? "foil" : "plain";
    if (final && ed === "plain") ed = "foil";
    return ed;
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
      run.enc = { kind: "case", final, day, max, shown: open, open, tries: [], costs: [], freeLeft, freeUsed: 0, glances: 0, done: false, won: false, chapter: false, narrowed: null };
      meet(run, C.days[day].case.dx);
    } else if (node.kind === "groups") {
      const day = pickContent(C, "groups", env.history, run.used.groups, r, { daily: !!run.daily });
      run.used.groups.push(day);
      run.enc = { kind: "groups", day, found: [], miss: 0, allowed: 4 + (has(run, "hourglass") ? 1 : 0), freeLeft: 1, sel: [], log: [], done: false, won: false, looked: null };
      C.days[day].groups.forEach(g => meet(run, g.dx));
    } else if (node.kind === "duel") {
      const day = pickContent(C, "duel", env.history, run.used.duel, r, { daily: !!run.daily });
      run.used.duel.push(day);
      const n = C.days[day].duel.length;
      run.enc = { kind: "duel", day, order: [...Array(n).keys()], pos: 0, picks: Array(n).fill(null), misses: 0, freeLeft: 1, aside: false, done: false };
      C.days[day].duel.forEach(x => meet(run, x.answer));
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

  function talismanOptions(run, tag) {
    const r = subRng(run, "tal/" + tag);
    const pool = Object.keys(TALISMANS).filter(t => !run.talismans.includes(t));
    return shuffle(r, pool).slice(0, 3);
  }
  function price(run, base) {
    let p = base;
    if (run.depth >= 2) p = Math.round(p * 1.25);
    if (has(run, "silver_bell")) p = Math.round(p * 0.75);
    return p;
  }
  function shopStock(run, r) {
    const tal = shuffle(r, Object.keys(TALISMANS).filter(t => !run.talismans.includes(t))).slice(0, 2);
    const tin = shuffle(r, Object.keys(TINCTURES)).slice(0, run.depth >= 2 ? 2 : 3);
    return [
      ...tal.map(id => ({ type: "talisman", id, base: NUM.price.talisman, sold: false })),
      ...tin.map(id => ({ type: "tincture", id, base: NUM.price.tincture, sold: false })),
      { type: "heal", id: "heal", base: NUM.price.heal, sold: false },
      { type: "mend", id: "mend", base: NUM.price.mend, sold: false },
    ];
  }

  /* What a miss in a consultation will cost right now. Used both to decide and to show the cost. */
  function caseMissCost(run, enc, sameChapter) {
    if (run.study) return { cost: 0, cause: "study" };
    const glanceOk = !enc.final && sameChapter && (run.depth < 4 || enc.glances === 0);
    let cost, cause;
    if (glanceOk) { cost = 0; cause = "glance"; }
    else if (enc.freeLeft > 0) { cost = 0; cause = enc.freeUsed >= 1 && has(run, "reflex_hammer") ? "hammer" : "free"; }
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
  function previewCase(run) {
    const enc = run.enc;
    return { inChapter: caseMissCost(run, enc, true), other: caseMissCost(run, enc, false) };
  }
  function previewMistake(run) {
    const enc = run.enc;
    if (run.study) return { cost: 0, cause: "study" };
    if (enc.freeLeft > 0) return { cost: 0, cause: "free" };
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
  };

  function caseGuess(run, dx, env, fx) {
    const enc = run.enc, C = env.C;
    if (enc.done || enc.tries.includes(dx)) return;
    if (enc.narrowed && !enc.narrowed.includes(dx)) return;
    const c = C.days[enc.day].case;
    const ans = c.dx;
    enc.tries.push(dx);
    if (dx === ans) {
      enc.done = true; enc.won = true;
      if (run.study) { fx.push({ type: "right" }); card(run, fx, env, ans, "plain"); }
      else {
        fx.push({ type: "right" });
        const unused = enc.max - enc.shown;
        if (enc.final) gain(run, NUM.finalInsight, fx, "Grand Rounds");
        else gain(run, NUM.caseBase + NUM.perClue * unused, fx, unused ? `${unused} clue${unused === 1 ? "" : "s"} unread` : "Consultation");
        if (has(run, "owl_feather") && enc.freeLeft > 0) gain(run, NUM.owl * enc.freeLeft, fx, `Owl Feather: ${enc.freeLeft} free guess${enc.freeLeft === 1 ? "" : "es"} unused`);
        if (has(run, "stethoscope") && enc.shown <= 3 && heal(run, 1, fx, "Stethoscope")) note(fx, "Stethoscope: named by the third clue, 1 composure restored.");
        card(run, fx, env, ans, editionFor(run, enc.shown, enc.final));
      }
      fx.push({ type: "played", kind: "case", day: enc.day, won: true, n: enc.tries.length });
      return;
    }
    const same = C.dx.find(d => d.id === dx)?.cat === C.dx.find(d => d.id === ans)?.cat;
    const mc = caseMissCost(run, enc, same);
    if (mc.cause === "glance") enc.glances++;
    if (mc.cause === "free" || mc.cause === "hammer") { enc.freeLeft--; enc.freeUsed++; }
    if (mc.cause === "steady") run.steady--;
    (enc.costs = enc.costs || []).push({ dx, cost: mc.cost, cause: mc.cause, same });
    if (!run.study && CAUSE_NOTE[mc.cause]) note(fx, CAUSE_NOTE[mc.cause]);
    fx.push({ type: "wrong", glance: mc.cause === "glance" });
    if (mc.last) {
      enc.done = true; enc.won = false;
      if (!run.study) {
        note(fx, mc.cause === "cap" ? "Out of clues. The answer is shown." : "Out of clues: that costs 1 more, and the answer is shown.");
        wrong(run, ans, "case");
      }
      hurt(run, mc.cost, fx, `${enc.final ? "Grand Rounds" : "A consultation"} ran out of clues`);
      fx.push({ type: "played", kind: "case", day: enc.day, won: false, n: enc.tries.length });
    } else {
      enc.shown++;
      hurt(run, mc.cost, fx, `A wrong guess at ${enc.final ? "Grand Rounds" : "a consultation"}`);
      if (run.outcome === "defeat") { enc.done = true; wrong(run, ans, "case"); fx.push({ type: "played", kind: "case", day: enc.day, won: false, n: enc.tries.length }); }
    }
  }

  function groupsOrder(C, day) {
    const g = C.days[day].groups;
    return seededShuffle(g.flatMap((grp, gi) => grp.tiles.map(t => ({ t, gi }))), day * 7 + 1);
  }
  function groupsSubmit(run, env, fx) {
    const enc = run.enc, C = env.C;
    if (enc.done || enc.sel.length !== 4) return;
    const g = C.days[enc.day].groups;
    const order = groupsOrder(C, enc.day);
    const gis = enc.sel.map(t => order.find(o => o.t === t).gi);
    const counts = [0, 0, 0, 0]; gis.forEach(i => counts[i]++);
    const best = counts.indexOf(Math.max(...counts));
    enc.log.push(gis);
    if (counts[best] === 4) {
      enc.found.push(best); enc.sel = [];
      fx.push({ type: "right", group: best });
      if (enc.found.length === 4) {
        enc.done = true; enc.won = true;
        if (!run.study) gain(run, NUM.groupsBase + NUM.perMistake * (enc.allowed - enc.miss), fx, "Board sorted");
        g.forEach(x => card(run, fx, env, x.dx, "plain"));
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
        g.forEach((x, i) => { if (!enc.found.includes(i)) wrong(run, x.dx, "groups"); });
        if (has(run, "quill") && enc.found.length) {
          gain(run, NUM.quillPerGroup * enc.found.length, fx, "Quill: groups you found");
          enc.found.forEach(i => card(run, fx, env, g[i].dx, "plain"));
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
    if (dx === rd.answer) fx.push({ type: "right" });
    else {
      enc.misses++;
      const pm = previewMistake(run);
      if (pm.cause === "free") enc.freeLeft--;
      if (pm.cause === "steady") run.steady--;
      if (!run.study && pm.cost === 0) note(fx, pm.cause === "free" ? CAUSE_NOTE.freeDuel : CAUSE_NOTE.steady);
      if (!run.study) wrong(run, rd.answer, "duel");
      fx.push({ type: "wrong" });
      hurt(run, pm.cost, fx, "A miss in a differential");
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
      if (has(run, "tea_cup") && heal(run, 1, fx, "Tea Cup")) note(fx, "Tea Cup: 1 composure restored.");
      if (score >= NUM.duelTalismanAt) enc.reward = { type: "talisman", options: talismanOptions(run, "duel/" + enc.node), source: "duel" };
    }
    fx.push({ type: "played", kind: "duel", day: enc.day, won: score >= 4 });
  }

  function useTincture(run, id, env, fx) {
    const i = run.tinctures.indexOf(id);
    if (i < 0) return;
    const enc = run.enc;
    const liveCase = enc && enc.kind === "case" && !enc.done;
    if (TINCTURES[id].where === "case" && !liveCase) return;
    if (id === "tonic" && run.hp >= run.maxHp) return;
    if (id === "second_opinion") { if (enc.chapter) return; enc.chapter = true; }
    if (id === "differential_list") {
      if (enc.narrowed) return;
      const C = env.C, ans = C.days[enc.day].case.dx;
      const cat = C.dx.find(d => d.id === ans).cat;
      const r = subRng(run, "dl/" + enc.node);
      const others = C.dx.filter(d => d.id !== ans && !enc.tries.includes(d.id));
      const same = shuffle(r, others.filter(d => d.cat === cat)), rest = shuffle(r, others.filter(d => d.cat !== cat));
      enc.narrowed = shuffle(r, [ans, ...same.concat(rest).slice(0, 3).map(d => d.id)]);
    }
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
    const run = clone(prev);
    const fx = [];
    const enc = run.enc;
    switch (a.t) {
      case "step": {
        if (run.phase !== "map" || !reachable(run).includes(a.node)) break;
        const node = nodeOf(run, a.node);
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
      case "lookup": {
        if (!enc || enc.kind !== "groups" || enc.done || enc.looked || !has(run, "pocket_manual")) break;
        const o = groupsOrder(env.C, enc.day).find(x => x.t === a.tile);
        if (!o || enc.found.includes(o.gi)) break;
        enc.looked = { tile: a.tile, gi: o.gi };
        note(fx, "Pocket Manual: one tile looked up for this board.");
        break;
      }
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
        run.outcome = "defeat"; run.log.ended = "You closed the reading early.";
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
  function newMeta() {
    return { v: 1, deck: {}, readings: 0, wins: 0, streak: 0, bestStreak: 0, bestGathered: 0, depthUnlocked: 0, depth: 0, tips: {}, history: [] };
  }
  function awardCard(deck, dx, edition) {
    const d = Object.assign({}, deck);
    const old = d[dx];
    if (!old || edRank(edition) > edRank(old)) d[dx] = edition;
    return d;
  }
  function applyFx(meta, fx, run) {
    let m = Object.assign(newMeta(), clone(meta || {}));
    for (const f of fx) {
      if (f.type === "card") m.deck = awardCard(m.deck, f.dx, f.edition);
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
    editionFor, edRank, awardCard, applyFx, newMeta, keyFor, groupsOrder, studyRun, todaySeed,
  };
});

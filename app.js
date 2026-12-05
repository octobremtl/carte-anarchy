import { firebaseConfig, GM_PIN, DEFAULT_ROOM } from "./config.js?v=5";

const $ = (id) => document.getElementById(id);
const room = (location.hash.slice(1).replace(/[^a-zA-Z0-9_-]/g, "") || DEFAULT_ROOM);
$("room").textContent = "· " + room;

const COLORS = ["#2fb6c9", "#3cc67a", "#f2b632", "#9b6cf0", "#e8366f", "#ff7a3c", "#e6eef0", "#6b7b82"];

/* ---------- Stockage : Firebase ou local ---------- */
async function makeBackend() {
  if (firebaseConfig.apiKey) {
    const V = "10.12.2";
    const { initializeApp } = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`);
    const fdb = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-database.js`);
    const app = initializeApp(firebaseConfig);
    const db = fdb.getDatabase(app);
    const base = `rooms/${room}`;
    const r = (p) => fdb.ref(db, `${base}/${p}`);
    return {
      onConn: (cb) => fdb.onValue(fdb.ref(db, ".info/connected"), (s) => cb(!!s.val())),
      onMap: (cb) => fdb.onValue(r("map"), (s) => cb(s.val())),
      onTokens: (cb) => fdb.onValue(r("tokens"), (s) => cb(s.val() || {})),
      setMap: (m) => fdb.set(r("map"), m),
      updMap: (p) => fdb.update(r("map"), p),
      setToken: (id, t) => fdb.set(r("tokens/" + id), t),
      updToken: (id, p) => fdb.update(r("tokens/" + id), p),
      delToken: (id) => fdb.remove(r("tokens/" + id)),
    };
  }
  // Mode local (test) : localStorage, synchronisé entre onglets du même navigateur.
  const K = "carte-" + room;
  let st = { map: null, tokens: {} };
  try { st = JSON.parse(localStorage.getItem(K)) || st; } catch {}
  const subs = { map: [], tokens: [] };
  const emit = () => { subs.map.forEach((f) => f(st.map)); subs.tokens.forEach((f) => f({ ...st.tokens })); };
  const save = () => { try { localStorage.setItem(K, JSON.stringify(st)); } catch (e) { toast("Stockage local plein"); } emit(); };
  addEventListener("storage", (e) => { if (e.key === K) { try { st = JSON.parse(e.newValue) || st; } catch {} emit(); } });
  toast("Mode local : Firebase n'est pas encore configuré");
  return {
    onConn: (cb) => cb(true),
    onMap: (cb) => { subs.map.push(cb); cb(st.map); },
    onTokens: (cb) => { subs.tokens.push(cb); cb({ ...st.tokens }); },
    setMap: async (m) => { st.map = m; save(); },
    updMap: async (p) => { if (st.map) { st.map = { ...st.map, ...p }; save(); } },
    setToken: async (id, t) => { st.tokens[id] = t; save(); },
    updToken: async (id, p) => { if (st.tokens[id]) { st.tokens[id] = { ...st.tokens[id], ...p }; save(); } },
    delToken: async (id) => { delete st.tokens[id]; save(); },
  };
}

/* ---------- État ---------- */
let be;
let map = null;            // {data, w, h, cell}
let tokens = {};           // id -> {name, kind, x, y, color, img, hidden, size}
let isGM = false;
try { isGM = localStorage.getItem("carte-gm") === GM_PIN; } catch {}
let sel = null;
let view = { s: 1, x: 0, y: 0 };
let showGrid = false;
let dragging = null;       // {id, ox, oy, moved, last}

const stage = $("stage"), world = $("world"), mapImg = $("map"), grid = $("grid");

function toast(msg, ms = 2600) {
  const t = $("toast"); t.textContent = msg; t.style.display = "block";
  clearTimeout(toast.h); toast.h = setTimeout(() => (t.style.display = "none"), ms);
}

/* ---------- Images ---------- */
function loadImg(file) {
  return new Promise((ok, ko) => {
    const u = URL.createObjectURL(file); const im = new Image();
    im.onload = () => { ok(im); URL.revokeObjectURL(u); }; im.onerror = ko; im.src = u;
  });
}
async function shrinkMap(file) {
  const im = await loadImg(file);
  const k = Math.min(1, 2400 / Math.max(im.naturalWidth, im.naturalHeight));
  const w = Math.round(im.naturalWidth * k), h = Math.round(im.naturalHeight * k);
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  c.getContext("2d").drawImage(im, 0, 0, w, h);
  let q = 0.82, data = c.toDataURL("image/jpeg", q);
  while (data.length > 1_800_000 && q > 0.4) { q -= 0.1; data = c.toDataURL("image/jpeg", q); }
  return { data, w, h };
}
async function shrinkToken(file) {
  const im = await loadImg(file);
  const s = Math.min(im.naturalWidth, im.naturalHeight), N = 128;
  const c = document.createElement("canvas"); c.width = c.height = N;
  c.getContext("2d").drawImage(im, (im.naturalWidth - s) / 2, (im.naturalHeight - s) / 2, s, s, 0, 0, N, N);
  return c.toDataURL("image/png");
}

/* ---------- Rendu ---------- */
function applyView() {
  world.style.transform = `translate(${view.x}px,${view.y}px) scale(${view.s})`;
  world.style.setProperty("--inv", Math.min(4, 1 / view.s));
}
function fit() {
  if (!map) return;
  const W = innerWidth, H = innerHeight - 60;
  view.s = Math.min(W / map.w, H / map.h) * 0.95;
  view.x = (W - map.w * view.s) / 2; view.y = 60 + (H - map.h * view.s) / 2;
  applyView();
}
function tokPx(t) { return (map?.cell || 60) * (t.size || 1); }
// Aimante une position (fraction 0..1) sur la grille, selon la taille du jeton.
function snapXY(t, x, y) {
  if (!map?.snap) return { x, y };
  const c = map.cell || 60, n = t.size || 1, half = n * c / 2;
  const sx = (v, o) => o + Math.round((v - o - half) / c) * c + half;
  const px = sx(x * map.w, map.ox || 0), py = sx(y * map.h, map.oy || 0);
  return { x: Math.min(1, Math.max(0, px / map.w)), y: Math.min(1, Math.max(0, py / map.h)) };
}

function drawGrid() {
  if (!map) return;
  grid.width = map.w; grid.height = map.h;
  const g = grid.getContext("2d"), c = Math.max(5, map.cell || 60);
  const ox = (map.ox || 0) % c, oy = (map.oy || 0) % c;
  g.clearRect(0, 0, map.w, map.h); g.strokeStyle = "rgba(255,255,255,.3)"; g.lineWidth = 1;
  for (let x = ox; x <= map.w; x += c) { g.beginPath(); g.moveTo(Math.round(x) + .5, 0); g.lineTo(Math.round(x) + .5, map.h); g.stroke(); }
  for (let y = oy; y <= map.h; y += c) { g.beginPath(); g.moveTo(0, Math.round(y) + .5); g.lineTo(map.w, Math.round(y) + .5); g.stroke(); }
  const vis = showGrid || !!map.gridAll;
  grid.style.display = vis ? "block" : "none";
  $("bGrid").classList.toggle("on", vis);
}

function renderMap() {
  $("empty").style.display = map ? "none" : "grid";
  if (!map) { mapImg.removeAttribute("src"); return; }
  if (mapImg.dataset.v !== map.data.slice(-40)) {
    mapImg.dataset.v = map.data.slice(-40);
    mapImg.src = map.data; mapImg.width = map.w; mapImg.height = map.h;
    world.style.width = map.w + "px"; world.style.height = map.h + "px";
    fit();
  }
  drawGrid(); renderTokens();
}

const els = {};
function canMove(t) { return isGM || t.kind === "pj"; }
function initials(n) { return (n || "?").split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase(); }

function renderTokens() {
  const ids = new Set();
  for (const [id, t] of Object.entries(tokens)) {
    if (t.hidden && !isGM) continue;
    ids.add(id);
    let el = els[id];
    if (!el) {
      el = document.createElement("div"); el.className = "tok"; el.dataset.id = id;
      el.append(document.createElement("i"), Object.assign(document.createElement("span"), { className: "n" }));
      world.append(el); els[id] = el;
    }
    const px = tokPx(t), w = map?.w || 1000, h = map?.h || 1000;
    if (!(dragging && dragging.id === id)) { el.style.left = t.x * w + "px"; el.style.top = t.y * h + "px"; }
    el.style.width = el.style.height = px + "px";
    el.style.setProperty("--c", /^#[0-9a-f]{6}$/i.test(t.color) ? t.color : "#2fb6c9");
    el.style.fontSize = px * 0.32 + "px";
    const img = typeof t.img === "string" && t.img.startsWith("data:image/") ? t.img : "";
    el.style.backgroundImage = img ? `url("${img}")` : "";
    el.firstChild.textContent = img ? "" : initials(t.name);
    el.lastChild.textContent = (t.name || "") + (t.hidden ? " (caché)" : "");
    el.classList.toggle("hid", !!t.hidden);
    el.classList.toggle("sel", sel === id);
    el.classList.toggle("lock", !canMove(t));
  }
  for (const id of Object.keys(els)) if (!ids.has(id)) { els[id].remove(); delete els[id]; }
  if (sel && !ids.has(sel)) closeSheet();
}

/* ---------- Mode MJ ---------- */
function applyGM() {
  $("bGM").classList.toggle("on", isGM);
  $("bMap").hidden = !isGM; $("bGridCfg").hidden = !isGM;
  $("aKindWrap").hidden = !isGM; $("aHidWrap").hidden = !isGM;
  renderTokens(); if (sel) openSheet(sel);
}
$("bGM").onclick = () => {
  if (isGM) { isGM = false; try { localStorage.removeItem("carte-gm"); } catch {} applyGM(); toast("Mode joueur"); return; }
  $("gPin").value = ""; $("dGM").showModal();
};
$("gCancel").onclick = () => $("dGM").close();
$("gOk").onclick = () => {
  if ($("gPin").value === GM_PIN) {
    isGM = true; try { localStorage.setItem("carte-gm", GM_PIN); } catch {}
    $("dGM").close(); applyGM(); toast("Mode MJ activé");
  } else toast("Code incorrect");
};
$("gPin").onkeydown = (e) => { if (e.key === "Enter") $("gOk").click(); };

/* ---------- Carte ---------- */
$("bMap").onclick = () => $("fMap").click();
$("fMap").onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  toast("Préparation de la carte…", 10000);
  try {
    const m = await shrinkMap(f);
    m.cell = map?.cell || Math.round(Math.min(m.w, m.h) / 20);
    await be.setMap(m); toast("Carte envoyée");
  } catch (err) { console.error(err); toast("Échec de l'envoi de la carte"); }
};
$("bFit").onclick = fit;
$("bGrid").onclick = () => {
  if (map?.gridAll && !showGrid) return toast("Le MJ affiche la grille pour tout le monde");
  showGrid = !showGrid; drawGrid();
};

/* ---------- Réglages de grille (MJ) ---------- */
let gridT = null, gridPending = {};
function gridSet(p) {          // aperçu immédiat, écriture regroupée
  Object.assign(map, p); Object.assign(gridPending, p);
  syncGridDlg(); drawGrid(); renderTokens();
  clearTimeout(gridT);
  gridT = setTimeout(() => { const q = gridPending; gridPending = {}; be.updMap(q); }, 250);
}
function syncGridDlg() {
  const c = map.cell || 60;
  $("gCell").value = c; $("gCellV").textContent = c;
  $("gOx").max = $("gOy").max = c - 1;
  $("gOx").value = (map.ox || 0) % c; $("gOxV").textContent = $("gOx").value;
  $("gOy").value = (map.oy || 0) % c; $("gOyV").textContent = $("gOy").value;
  $("gSnap").checked = !!map.snap; $("gShow").checked = !!map.gridAll;
}
$("bGridCfg").onclick = () => {
  if (!map) return toast("Il faut d'abord une carte");
  $("gCell").max = Math.max(300, Math.round(Math.min(map.w, map.h) / 3));
  syncGridDlg(); $("dGrid").showModal();
};
$("gCell").oninput = () => gridSet({ cell: +$("gCell").value });
$("gMinus").onclick = () => gridSet({ cell: Math.max(10, (map.cell || 60) - 1) });
$("gPlus").onclick = () => gridSet({ cell: (map.cell || 60) + 1 });
$("gOx").oninput = () => gridSet({ ox: +$("gOx").value });
$("gOy").oninput = () => gridSet({ oy: +$("gOy").value });
$("gShow").onchange = () => gridSet({ gridAll: $("gShow").checked });
$("gSnap").onchange = async () => {
  gridSet({ snap: $("gSnap").checked });
  if (map.snap) for (const [id, t] of Object.entries(tokens)) {   // réaligne les jetons existants
    const p = snapXY(t, t.x, t.y);
    if (p.x !== t.x || p.y !== t.y) await be.updToken(id, p);
  }
};
$("gClose").onclick = () => $("dGrid").close();

/* ---------- Ajout de jeton ---------- */
let addColor = COLORS[0];
$("aCol").replaceChildren(...COLORS.map((c) => {
  const b = document.createElement("button"); b.type = "button"; b.style.background = c; b.title = c;
  b.onclick = () => { addColor = c; [...$("aCol").children].forEach((x) => x.classList.toggle("on", x === b)); };
  if (c === addColor) b.classList.add("on");
  return b;
}));
$("bAdd").onclick = () => {
  if (!map) return toast("Il faut d'abord une carte");
  $("aName").value = ""; $("aImg").value = ""; $("aHid").checked = false;
  $("aKind").value = isGM ? "pnj" : "pj";
  $("dAdd").showModal();
};
$("aCancel").onclick = () => $("dAdd").close();
$("aOk").onclick = async () => {
  const name = $("aName").value.trim() || "Jeton";
  const kind = isGM ? $("aKind").value : "pj";
  let img = "";
  try { if ($("aImg").files[0]) img = await shrinkToken($("aImg").files[0]); } catch { toast("Image illisible"); }
  // au centre de la vue
  const cx = (innerWidth / 2 - view.x) / view.s / map.w, cy = (innerHeight / 2 - view.y) / view.s / map.h;
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  await be.setToken(id, {
    name, kind, color: kind === "pnj" && addColor === COLORS[0] ? "#e8366f" : addColor,
    img, size: 1, hidden: isGM && $("aHid").checked,
    ...snapXY({ size: 1 }, Math.min(.98, Math.max(.02, cx)), Math.min(.98, Math.max(.02, cy))),
  });
  $("dAdd").close();
};

/* ---------- Fiche du jeton sélectionné ---------- */
function openSheet(id) {
  const t = tokens[id]; if (!t) return closeSheet();
  sel = id; $("sheet").style.display = "block";
  if (document.activeElement !== $("sName")) $("sName").value = t.name || "";
  $("sName").disabled = !canMove(t);
  $("sGM").style.display = isGM ? "flex" : (t.kind === "pj" ? "flex" : "none");
  $("sHide").hidden = !isGM; $("sDel").hidden = !isGM;
  $("sHide").textContent = t.hidden ? "Révéler" : "Masquer";
  renderTokens();
}
function closeSheet() { sel = null; $("sheet").style.display = "none"; $("sName").blur(); renderTokens(); }
$("sClose").onclick = closeSheet;
$("sName").onchange = () => sel && be.updToken(sel, { name: $("sName").value.trim().slice(0, 30) || "Jeton" });
$("sHide").onclick = () => sel && be.updToken(sel, { hidden: !tokens[sel].hidden });
function resize(d) {
  if (!sel) return; const t = tokens[sel];
  const size = Math.min(4, Math.max(.5, (t.size || 1) + d));
  be.updToken(sel, { size, ...snapXY({ size }, t.x, t.y) });
}
$("sSmall").onclick = () => resize(map?.snap ? -1 : -.5);
$("sBig").onclick = () => resize(map?.snap ? 1 : .5);
$("sDel").onclick = () => { if (sel) { const id = sel; closeSheet(); be.delToken(id); } };
$("sImg").onclick = () => $("fTok").click();
$("fTok").onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ""; if (!f || !sel) return;
  try { await be.updToken(sel, { img: await shrinkToken(f) }); } catch { toast("Image illisible"); }
};

/* ---------- Glisser, déplacer, zoomer ---------- */
const ptrs = new Map();
let pan = null, pinch = null;
const toWorld = (cx, cy) => ({ x: (cx - view.x) / view.s, y: (cy - view.y) / view.s });

stage.addEventListener("pointerdown", (e) => {
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  stage.setPointerCapture(e.pointerId);
  const tokEl = e.target.closest?.(".tok");
  if (ptrs.size === 2) {   // pincement
    dragging = null; pan = null;
    const [a, b] = [...ptrs.values()];
    pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s: view.s, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, vx: view.x, vy: view.y };
    return;
  }
  if (tokEl) {
    const id = tokEl.dataset.id, t = tokens[id];
    const w = toWorld(e.clientX, e.clientY);
    dragging = { id, ox: w.x - t.x * map.w, oy: w.y - t.y * map.h, moved: false, last: 0, can: canMove(t), sx: e.clientX, sy: e.clientY };
  } else {
    pan = { sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, moved: false };
  }
});

stage.addEventListener("pointermove", (e) => {
  if (!ptrs.has(e.pointerId)) return;
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch && ptrs.size >= 2) {
    const [a, b] = [...ptrs.values()];
    const s = Math.min(8, Math.max(.1, pinch.s * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d));
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    view.x = mx - (pinch.mx - pinch.vx) * (s / pinch.s); view.y = my - (pinch.my - pinch.vy) * (s / pinch.s); view.s = s;
    applyView(); return;
  }
  if (dragging) {
    if (Math.hypot(e.clientX - dragging.sx, e.clientY - dragging.sy) > 4) dragging.moved = true;
    if (!dragging.can || !dragging.moved) return;
    const w = toWorld(e.clientX, e.clientY);
    const raw = { x: Math.min(1, Math.max(0, (w.x - dragging.ox) / map.w)), y: Math.min(1, Math.max(0, (w.y - dragging.oy) / map.h)) };
    const { x, y } = snapXY(tokens[dragging.id] || {}, raw.x, raw.y);
    const el = els[dragging.id]; el.style.left = x * map.w + "px"; el.style.top = y * map.h + "px";
    dragging.x = x; dragging.y = y;
    const now = performance.now();
    if (now - dragging.last > 150) { dragging.last = now; be.updToken(dragging.id, { x, y }); }
  } else if (pan) {
    if (Math.hypot(e.clientX - pan.sx, e.clientY - pan.sy) > 4) pan.moved = true;
    view.x = pan.vx + e.clientX - pan.sx; view.y = pan.vy + e.clientY - pan.sy; applyView();
  }
});

function endPtr(e) {
  ptrs.delete(e.pointerId);
  if (pinch) { if (ptrs.size < 2) pinch = null; pan = null; dragging = null; return; }
  if (dragging) {
    const d = dragging; dragging = null;
    if (d.moved && d.can && d.x != null) be.updToken(d.id, { x: d.x, y: d.y });
    else if (!d.moved) openSheet(d.id);
  } else if (pan) {
    if (!pan.moved && sel) closeSheet();
    pan = null;
  }
}
stage.addEventListener("pointerup", endPtr);
stage.addEventListener("pointercancel", endPtr);

stage.addEventListener("wheel", (e) => {
  e.preventDefault();
  const s = Math.min(8, Math.max(.1, view.s * Math.exp(-e.deltaY * 0.0015)));
  view.x = e.clientX - (e.clientX - view.x) * (s / view.s); view.y = e.clientY - (e.clientY - view.y) * (s / view.s); view.s = s;
  applyView();
}, { passive: false });
addEventListener("resize", () => { if (map && !dragging) applyView(); });

/* ---------- Démarrage ---------- */
(async () => {
  try {
    be = await makeBackend();
  } catch (err) {
    console.error(err); toast("Connexion impossible à la base de données", 8000); return;
  }
  be.onConn((ok) => $("dot").classList.toggle("ok", ok));
  be.onMap((m) => {
    map = m && m.data ? { ...m, ...gridPending } : null; renderMap();
    if (map && $("dGrid").open && !Object.keys(gridPending).length) syncGridDlg();
  });
  be.onTokens((t) => { tokens = t; if (map) renderTokens(); if (sel) openSheet(sel); });
  applyGM();
})();

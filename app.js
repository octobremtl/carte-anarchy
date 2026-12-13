import { firebaseConfig, GM_PIN, DEFAULT_ROOM } from "./config.js?v=19";

const $ = (id) => document.getElementById(id);
const room = (location.hash.slice(1).replace(/[^a-zA-Z0-9_-]/g, "") || DEFAULT_ROOM);

const COLORS = ["#2fb6c9", "#3cc67a", "#f2b632", "#9b6cf0", "#e8366f", "#ff7a3c", "#e6eef0", "#6b7b82"];
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/* ---------- Stockage : Firebase ou local ----------
   Données d'une salle :
     scenes/<id>   {name, created, cell, ox, oy, snap, gridAll}   (léger, pour la liste)
     maps/<id>     {data, w, h}                                   (image de la carte)
     stokens/<id>/<jeton>  {name, kind, x, y, color, img, hidden, size}
     active        <id de la scène montrée aux joueurs>
*/
async function makeBackend() {
  if (firebaseConfig.apiKey) {
    const V = "10.12.2";
    const { initializeApp } = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`);
    const fdb = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-database.js`);
    const db = fdb.getDatabase(initializeApp(firebaseConfig));
    const r = (p) => fdb.ref(db, `rooms/${room}/${p}`);
    return {
      onConn: (cb) => fdb.onValue(fdb.ref(db, ".info/connected"), (s) => cb(!!s.val())),
      on: (p, cb) => fdb.onValue(r(p), (s) => cb(s.val())),
      get: async (p) => (await fdb.get(r(p))).val(),
      set: (p, v) => fdb.set(r(p), v),
      upd: (p, v) => fdb.update(r(p), v),
      del: (p) => fdb.remove(r(p)),
    };
  }
  // Mode local (test) : localStorage, synchronisé entre onglets du même navigateur.
  const K = "carte2-" + room;
  let st = {};
  try { st = JSON.parse(localStorage.getItem(K)) || {}; } catch {}
  const subs = new Set();
  const at = (p) => p.split("/").reduce((o, k) => (o == null ? undefined : o[k]), st) ?? null;
  const put = (p, v) => {
    const ks = p.split("/"); let o = st;
    for (const k of ks.slice(0, -1)) o = (o[k] && typeof o[k] === "object") ? o[k] : (o[k] = {});
    if (v == null) delete o[ks.at(-1)]; else o[ks.at(-1)] = v;
  };
  const emit = () => subs.forEach((s) => s.cb(structuredClone(at(s.p))));
  const save = () => { try { localStorage.setItem(K, JSON.stringify(st)); } catch { toast("Stockage local plein"); } emit(); };
  addEventListener("storage", (e) => { if (e.key === K) { try { st = JSON.parse(e.newValue) || {}; } catch {} emit(); } });
  toast("Mode local : Firebase n'est pas configuré");
  return {
    onConn: (cb) => cb(true),
    on: (p, cb) => { const s = { p, cb }; subs.add(s); cb(structuredClone(at(p))); return () => subs.delete(s); },
    get: async (p) => structuredClone(at(p)),
    set: async (p, v) => { put(p, structuredClone(v)); save(); },
    upd: async (p, v) => { const cur = at(p); if (cur && typeof cur === "object") { Object.assign(cur, structuredClone(v)); save(); } else { put(p, structuredClone(v)); save(); } },
    del: async (p) => { put(p, null); save(); },
  };
}

/* ---------- État ---------- */
let be;
let scenes = {};           // id -> meta
let active = null;         // scène montrée aux joueurs
let gmView = null;         // scène que le MJ prépare (null = suit la scène active)
let viewId = null;         // scène affichée sur cet écran
let mapData = null;        // {data,w,h} de la scène affichée
let map = null;            // mapData + réglages de grille de la scène
let tokens = {};
let isGM = false;
try { isGM = localStorage.getItem("carte-gm") === GM_PIN; } catch {}
let sel = null;
let view = { s: 1, x: 0, y: 0 };
let showGrid = false;
let dragging = null;
let unsubMap = null, unsubTok = null;
let loaded = { scenes: false, active: false };

const stage = $("stage"), world = $("world"), mapImg = $("map"), grid = $("grid");

function toast(msg, ms = 2600) {
  const t = $("toast"); t.textContent = msg; t.style.display = "block";
  clearTimeout(toast.h); toast.h = setTimeout(() => (t.style.display = "none"), ms);
}
// Bouton à double appui pour les actions destructrices.
function confirmTap(btn, label, action) {
  if (btn.dataset.armed) { delete btn.dataset.armed; btn.textContent = label; action(); return; }
  btn.dataset.armed = "1"; btn.textContent = "Confirmer ?";
  setTimeout(() => { if (btn.dataset.armed) { delete btn.dataset.armed; btn.textContent = label; } }, 3000);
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
// Carte à partir d'une adresse web : on tente d'en faire une copie (si le site l'autorise),
// sinon on garde le lien direct vers l'image (elle reste hébergée sur l'autre site).
async function mapFromUrl(url) {
  url = (url || "").trim();
  if (!/^https:\/\/\S+$/i.test(url)) throw new Error("Adresse invalide (elle doit commencer par https://)");
  try {
    const r = await fetch(url, { mode: "cors" });
    if (r.ok) {
      const b = await r.blob();
      if (b.type.startsWith("image/")) return { ...(await shrinkMap(b)), src: url };
    }
  } catch {}
  const im = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ko(new Error("pas une image")); i.src = url; });
  if (!im.naturalWidth) throw new Error("pas une image");
  const k = Math.min(1, 2400 / Math.max(im.naturalWidth, im.naturalHeight));
  return { url, w: Math.round(im.naturalWidth * k), h: Math.round(im.naturalHeight * k) };
}
// Image de jeton depuis une adresse web : copie 128 px si possible, sinon lien direct.
const okImgUrl = (u) => typeof u === "string" && /^https:\/\/[^\s"'()\\]+$/i.test(u);
async function tokenFromUrl(url) {
  url = (url || "").trim();
  if (!okImgUrl(url)) throw new Error("Adresse invalide (elle doit commencer par https://)");
  try {
    const r = await fetch(url, { mode: "cors" });
    if (r.ok) { const b = await r.blob(); if (b.type.startsWith("image/")) return await shrinkToken(b); }
  } catch {}
  await new Promise((ok, ko) => { const i = new Image(); i.onload = () => (i.naturalWidth ? ok() : ko(new Error("pas une image"))); i.onerror = () => ko(new Error("pas une image")); i.src = url; });
  return url;
}
const URL_HELP = "Cette adresse n'est pas une image. Sur la page, appuie longuement sur la carte et choisis « Copier l'adresse de l'image ».";
async function shrinkToken(file) {
  const im = await loadImg(file);
  const s = Math.min(im.naturalWidth, im.naturalHeight), N = 128;
  const c = document.createElement("canvas"); c.width = c.height = N;
  c.getContext("2d").drawImage(im, (im.naturalWidth - s) / 2, (im.naturalHeight - s) / 2, s, s, 0, 0, N, N);
  return c.toDataURL("image/png");
}

/* ---------- Choix de la scène affichée ---------- */
function computeView() {
  const want = (isGM && gmView && scenes[gmView]) ? gmView : (active && scenes[active] ? active : null);
  if (want !== viewId) switchTo(want);
  renderBanner(); renderTitle();
  if ($("dScenes").open) renderSceneList();
}
function switchTo(id) {
  unsubMap?.(); unsubTok?.(); unsubMap = unsubTok = null;
  viewId = id; mapData = null; tokens = {}; closeSheet();
  for (const k of Object.keys(els)) { els[k].remove(); delete els[k]; }
  mapImg.dataset.v = "";
  if (id) {
    unsubMap = be.on("maps/" + id, (m) => { mapData = m && (m.data || (typeof m.url === "string" && m.url.startsWith("https://"))) ? m : null; composeMap(); });
    unsubTok = be.on("stokens/" + id, (t) => { tokens = t || {}; if (map) renderTokens(); if (sel) openSheet(sel); });
  }
  composeMap();
}
function composeMap() {
  const meta = scenes[viewId] || {};
  map = mapData ? { ...mapData, cell: meta.cell || Math.round(Math.min(mapData.w, mapData.h) / 20), ox: meta.ox || 0, oy: meta.oy || 0, snap: !!meta.snap, gridAll: !!meta.gridAll, ...gridPending } : null;
  renderMap();
}
function renderTitle() {
  $("title").firstChild.textContent = (viewId && scenes[viewId]?.name) || "Carte de scène";
}
function renderBanner() {
  const b = $("banner");
  const prep = isGM && viewId && viewId !== active;
  b.style.display = prep ? "flex" : "none";
  if (prep) $("bnTxt").textContent = `Préparation : les joueurs voient ${scenes[active]?.name || "rien"}`;
}
$("bnShow").onclick = () => showToPlayers(viewId);
$("bnBack").onclick = () => { gmView = null; computeView(); };
async function showToPlayers(id) {
  if (!id) return;
  await be.set("active", id); gmView = null; toast(`« ${scenes[id]?.name || "Scène"} » est montrée aux joueurs`);
}

/* ---------- Rendu ---------- */
function applyView() {
  world.style.transform = `translate(${view.x}px,${view.y}px) scale(${view.s})`;
  world.style.setProperty("--inv", Math.min(4, 1 / view.s));
}
function fit() {
  if (!map) return;
  const top = $("banner").style.display === "flex" ? 104 : 60;
  const W = innerWidth, H = innerHeight - top - 64;
  view.s = Math.min(W / map.w, H / map.h) * 0.95;
  view.x = (W - map.w * view.s) / 2; view.y = top + (H - map.h * view.s) / 2;
  applyView();
}
function tokPx(t) { return (map?.cell || 60) * (t.size || 1); }
function snapXY(t, x, y) {
  if (!map?.snap) return { x, y };
  const c = map.cell || 60, half = (t.size || 1) * c / 2;
  const sx = (v, o) => o + Math.round((v - o - half) / c) * c + half;
  return { x: Math.min(1, Math.max(0, sx(x * map.w, map.ox || 0) / map.w)), y: Math.min(1, Math.max(0, sx(y * map.h, map.oy || 0) / map.h)) };
}
function drawGrid() {
  const vis = !!map && (showGrid || map.gridAll);
  $("bGrid").classList.toggle("on", vis);
  if (!map) { grid.style.display = "none"; return; }
  grid.width = map.w; grid.height = map.h;
  const g = grid.getContext("2d"), c = Math.max(5, map.cell || 60);
  const ox = (map.ox || 0) % c, oy = (map.oy || 0) % c;
  g.clearRect(0, 0, map.w, map.h); g.strokeStyle = "rgba(255,255,255,.3)"; g.lineWidth = 1;
  for (let x = ox; x <= map.w; x += c) { g.beginPath(); g.moveTo(Math.round(x) + .5, 0); g.lineTo(Math.round(x) + .5, map.h); g.stroke(); }
  for (let y = oy; y <= map.h; y += c) { g.beginPath(); g.moveTo(0, Math.round(y) + .5); g.lineTo(map.w, Math.round(y) + .5); g.stroke(); }
  grid.style.display = vis ? "block" : "none";
}
function renderMap() {
  const e = $("empty");
  e.style.display = map ? "none" : "grid";
  if (!map) {
    mapImg.removeAttribute("src"); grid.style.display = "none";
    $("emptyT").textContent = viewId ? "Chargement de la carte…" : "Aucune scène pour l'instant";
    $("emptyD").textContent = viewId ? "" : (isGM ? "Ouvre le gestionnaire de scènes (🎬) pour en créer une." : "Le MJ n'a pas encore montré de scène.");
    return;
  }
  const src = map.data || map.url;
  const v = viewId + (map.data ? map.data.length + map.data.slice(-40) : map.url);
  if (mapImg.dataset.v !== v) {
    mapImg.dataset.v = v;
    mapImg.src = src; mapImg.width = map.w; mapImg.height = map.h;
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
    if (!t || (t.hidden && !isGM)) continue;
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
    const img = typeof t.img === "string" && (t.img.startsWith("data:image/") || okImgUrl(t.img)) ? t.img : "";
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
  $("bGridCfg").hidden = !isGM; $("bScenes").hidden = !isGM;
  $("aKindWrap").hidden = !isGM; $("aHidWrap").hidden = !isGM;
  if (!isGM) gmView = null;
  computeView(); renderMap(); if (sel) openSheet(sel);
  window.dispatchEvent(new Event("hub:gm"));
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
$("bFit").onclick = fit;
$("bGrid").onclick = () => {
  if (map?.gridAll && !showGrid) return toast("Le MJ affiche la grille pour tout le monde");
  showGrid = !showGrid; drawGrid();
};

/* ---------- Gestionnaire de scènes (MJ) ---------- */
let replaceFor = null;
$("bScenes").onclick = () => { renderSceneList(); $("dScenes").showModal(); };
$("scClose").onclick = () => $("dScenes").close();
function sortedScenes() {
  return Object.entries(scenes).sort((a, b) => (a[1].created || 0) - (b[1].created || 0));
}
function btn(label, cls, fn) {
  const b = document.createElement("button"); b.type = "button"; b.className = "b " + (cls || ""); b.textContent = label;
  b.onclick = (e) => fn(b, e); return b;
}
function renderSceneList() {
  const list = $("scList"); list.replaceChildren();
  const rows = sortedScenes();
  $("scEmpty").style.display = rows.length ? "none" : "block";
  for (const [id, s] of rows) {
    const li = document.createElement("li");
    li.className = "sc" + (id === active ? " live" : "") + (id === viewId ? " cur" : "");
    const head = document.createElement("div"); head.className = "scH";
    const name = document.createElement("input"); name.type = "text"; name.value = s.name || "Scène"; name.maxLength = 40;
    name.setAttribute("aria-label", "Nom de la scène");
    name.onchange = () => be.upd("scenes/" + id, { name: name.value.trim() || "Scène" });
    const tag = document.createElement("span"); tag.className = "tag";
    tag.textContent = id === active ? "Montrée aux joueurs" : (id === viewId ? "Ouverte" : "");
    head.append(name, tag);
    const acts = document.createElement("div"); acts.className = "row";
    if (id !== viewId) acts.append(btn("Ouvrir", "", () => { gmView = id === active ? null : id; computeView(); $("dScenes").close(); }));
    if (id !== active) acts.append(btn("Montrer aux joueurs", "pri", async () => { await showToPlayers(id); computeView(); $("dScenes").close(); }));
    acts.append(btn("Changer l'image", "", () => { replaceFor = id; $("rUrl").value = ""; $("dImg").showModal(); }));
    acts.append(btn("Dupliquer", "", () => duplicateScene(id)));
    if (id !== active) acts.append(btn("Supprimer", "danger", (b) => confirmTap(b, "Supprimer", () => deleteScene(id))));
    li.append(head, acts); list.append(li);
  }
}
async function deleteScene(id) {
  if (gmView === id) gmView = null;
  await be.del("stokens/" + id); await be.del("maps/" + id); await be.del("scenes/" + id);
  toast("Scène supprimée");
}
async function duplicateScene(id) {
  const nid = newId(), s = scenes[id];
  const [m, t] = await Promise.all([be.get("maps/" + id), be.get("stokens/" + id)]);
  if (m) await be.set("maps/" + nid, m);
  if (t) await be.set("stokens/" + nid, t);
  await be.set("scenes/" + nid, { ...s, name: (s.name || "Scène") + " (copie)", created: Date.now() });
  toast("Scène dupliquée");
}
$("rFile").onclick = () => { $("dImg").close(); $("fMap").click(); };
$("rCancel").onclick = () => { $("dImg").close(); replaceFor = null; };
$("rOk").onclick = async () => {
  const id = replaceFor; if (!id) return;
  $("rOk").disabled = true; toast("Chargement de l'image…", 15000);
  try {
    const m = await mapFromUrl($("rUrl").value);
    await be.set("maps/" + id, m); $("dImg").close(); replaceFor = null;
    toast(m.data ? "Image remplacée" : "Image remplacée (lien direct vers l'autre site)");
  } catch (err) { toast(/pas une image/.test(err.message) ? URL_HELP : err.message, 6000); }
  $("rOk").disabled = false;
};
$("fMap").onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ""; const id = replaceFor; replaceFor = null;
  if (!f || !id) return;
  toast("Préparation de la carte…", 10000);
  try { await be.set("maps/" + id, await shrinkMap(f)); toast("Image remplacée"); }
  catch (err) { console.error(err); toast("Échec de l'envoi de la carte"); }
};

// Nouvelle scène
$("scNew").onclick = () => {
  $("nName").value = "Scène " + (Object.keys(scenes).length + 1);
  $("nImg").value = ""; $("nUrl").value = ""; $("nPJ").checked = true; $("nShow").checked = !active;
  $("dNew").showModal();
};
$("nCancel").onclick = () => $("dNew").close();
$("nOk").onclick = async () => {
  const f = $("nImg").files[0], u = $("nUrl").value.trim();
  if (!f && !u) return toast("Choisis une image ou colle l'adresse d'une image");
  $("nOk").disabled = true; toast("Préparation de la carte…", 15000);
  try {
    let m;
    try { m = f ? await shrinkMap(f) : await mapFromUrl(u); }
    catch (err) { $("nOk").disabled = false; return toast(/pas une image/.test(err.message) ? URL_HELP : err.message, 6000); }
    const id = newId();
    await be.set("maps/" + id, m);
    // Reprendre les jetons PJ de la scène ouverte, en rang au centre
    if ($("nPJ").checked && viewId) {
      const pjs = Object.values(tokens).filter((t) => t && t.kind === "pj");
      const out = {}, cell = Math.round(Math.min(m.w, m.h) / 20);
      pjs.forEach((t, i) => {
        out[newId() + i] = { ...t, hidden: false, x: (m.w / 2 + (i - (pjs.length - 1) / 2) * cell * 1.2) / m.w, y: 0.5 };
      });
      if (pjs.length) await be.set("stokens/" + id, out);
    }
    await be.set("scenes/" + id, { name: $("nName").value.trim() || "Scène", created: Date.now(), snap: false, gridAll: false });
    if ($("nShow").checked) { await be.set("active", id); gmView = null; }
    else gmView = id;
    $("dNew").close(); $("dScenes").close(); computeView();
    toast($("nShow").checked ? "Scène créée et montrée aux joueurs" : "Scène créée en préparation");
  } catch (err) { console.error(err); toast("Échec de la création"); }
  $("nOk").disabled = false;
};

/* ---------- Réglages de grille (MJ) ---------- */
let gridT = null, gridPending = {};
function gridSet(p) {
  if (!viewId || !map) return;
  Object.assign(map, p); Object.assign(gridPending, p);
  syncGridDlg(); drawGrid(); renderTokens();
  clearTimeout(gridT);
  const id = viewId;
  gridT = setTimeout(() => { const q = gridPending; gridPending = {}; be.upd("scenes/" + id, q); }, 250);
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
  if (map.snap) for (const [id, t] of Object.entries(tokens)) {
    const p = snapXY(t, t.x, t.y);
    if (p.x !== t.x || p.y !== t.y) await be.upd(`stokens/${viewId}/${id}`, p);
  }
};
$("gClose").onclick = () => $("dGrid").close();

/* ---------- Jetons ---------- */
const tokPath = (id) => `stokens/${viewId}/${id}`;
let addColor = COLORS[0];
$("aCol").replaceChildren(...COLORS.map((c) => {
  const b = document.createElement("button"); b.type = "button"; b.style.background = c; b.title = c;
  b.onclick = () => { addColor = c; [...$("aCol").children].forEach((x) => x.classList.toggle("on", x === b)); };
  if (c === addColor) b.classList.add("on");
  return b;
}));
$("bAdd").onclick = () => {
  if (!map) return toast("Il faut d'abord une carte");
  $("aName").value = ""; $("aImg").value = ""; $("aUrl").value = ""; $("aHid").checked = false;
  $("aKind").value = isGM ? "pnj" : "pj";
  $("dAdd").showModal();
};
$("aCancel").onclick = () => $("dAdd").close();
$("aOk").onclick = async () => {
  if (!map || !viewId) return $("dAdd").close();
  const name = $("aName").value.trim() || "Jeton";
  const kind = isGM ? $("aKind").value : "pj";
  let img = "";
  try {
    if ($("aImg").files[0]) img = await shrinkToken($("aImg").files[0]);
    else if ($("aUrl").value.trim()) img = await tokenFromUrl($("aUrl").value);
  } catch (err) { return toast(/pas une image/.test(err.message) ? URL_HELP : (err.message || "Image illisible"), 6000); }
  const cx = (innerWidth / 2 - view.x) / view.s / map.w, cy = (innerHeight / 2 - view.y) / view.s / map.h;
  await be.set(tokPath(newId()), {
    name, kind, color: kind === "pnj" && addColor === COLORS[0] ? "#e8366f" : addColor,
    img, size: 1, hidden: isGM && $("aHid").checked,
    ...snapXY({ size: 1 }, Math.min(.98, Math.max(.02, cx)), Math.min(.98, Math.max(.02, cy))),
  });
  $("dAdd").close();
};

function openSheet(id) {
  const t = tokens[id]; if (!t) return closeSheet();
  sel = id; $("sheet").style.display = "block";
  if (document.activeElement !== $("sName")) $("sName").value = t.name || "";
  $("sName").disabled = !canMove(t);
  $("sGM").style.display = isGM || t.kind === "pj" ? "flex" : "none";
  $("sHide").hidden = !isGM; $("sDel").hidden = !isGM;
  $("sHide").textContent = t.hidden ? "Révéler" : "Masquer";
  renderTokens();
}
function closeSheet() { sel = null; $("sheet").style.display = "none"; $("sName").blur(); renderTokens(); }
$("sClose").onclick = closeSheet;
$("sName").onchange = () => sel && be.upd(tokPath(sel), { name: $("sName").value.trim().slice(0, 30) || "Jeton" });
$("sHide").onclick = () => sel && be.upd(tokPath(sel), { hidden: !tokens[sel].hidden });
function resize(d) {
  if (!sel) return; const t = tokens[sel];
  const size = Math.min(4, Math.max(.5, (t.size || 1) + d));
  be.upd(tokPath(sel), { size, ...snapXY({ size }, t.x, t.y) });
}
$("sSmall").onclick = () => resize(map?.snap ? -1 : -.5);
$("sBig").onclick = () => resize(map?.snap ? 1 : .5);
$("sDel").onclick = () => confirmTap($("sDel"), "Supprimer", () => { if (sel) { const id = sel; closeSheet(); be.del(tokPath(id)); } });
$("sImg").onclick = () => { $("tUrl").value = ""; $("dTimg").showModal(); };
$("tFile").onclick = () => { $("dTimg").close(); $("fTok").click(); };
$("tCancel").onclick = () => $("dTimg").close();
$("tNone").onclick = () => { if (sel) be.upd(tokPath(sel), { img: "" }); $("dTimg").close(); };
$("tOk").onclick = async () => {
  if (!sel) return $("dTimg").close();
  const id = sel; $("tOk").disabled = true;
  try { await be.upd(tokPath(id), { img: await tokenFromUrl($("tUrl").value) }); $("dTimg").close(); }
  catch (err) { toast(/pas une image/.test(err.message) ? URL_HELP : err.message, 6000); }
  $("tOk").disabled = false;
};
$("fTok").onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ""; if (!f || !sel) return;
  try { await be.upd(tokPath(sel), { img: await shrinkToken(f) }); } catch { toast("Image illisible"); }
};

/* ---------- Glisser, déplacer, zoomer ---------- */
const ptrs = new Map();
let pan = null, pinch = null;
const toWorld = (cx, cy) => ({ x: (cx - view.x) / view.s, y: (cy - view.y) / view.s });

stage.addEventListener("pointerdown", (e) => {
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  stage.setPointerCapture(e.pointerId);
  const tokEl = e.target.closest?.(".tok");
  if (ptrs.size === 2) {
    dragging = null; pan = null;
    const [a, b] = [...ptrs.values()];
    pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s: view.s, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, vx: view.x, vy: view.y };
    return;
  }
  if (tokEl && map) {
    const id = tokEl.dataset.id, t = tokens[id]; if (!t) return;
    const w = toWorld(e.clientX, e.clientY);
    dragging = { id, ox: w.x - t.x * map.w, oy: w.y - t.y * map.h, moved: false, last: 0, can: canMove(t), sx: e.clientX, sy: e.clientY, scene: viewId };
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
    if (!dragging.can || !dragging.moved || dragging.scene !== viewId || !map) return;
    const w = toWorld(e.clientX, e.clientY);
    const raw = { x: Math.min(1, Math.max(0, (w.x - dragging.ox) / map.w)), y: Math.min(1, Math.max(0, (w.y - dragging.oy) / map.h)) };
    const { x, y } = snapXY(tokens[dragging.id] || {}, raw.x, raw.y);
    const el = els[dragging.id]; if (!el) return;
    el.style.left = x * map.w + "px"; el.style.top = y * map.h + "px";
    dragging.x = x; dragging.y = y;
    const now = performance.now();
    if (now - dragging.last > 150) { dragging.last = now; be.upd(tokPath(dragging.id), { x, y }); }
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
    if (d.scene !== viewId) return;
    if (d.moved && d.can && d.x != null) be.upd(tokPath(d.id), { x: d.x, y: d.y });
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

/* ---------- Reprise de l'ancienne carte unique ---------- */
async function migrateLegacy() {
  if (Object.keys(scenes).length) return;
  const old = await be.get("map");
  if (!old || !old.data) return;
  const t = await be.get("tokens");
  const id = "s1";
  await be.set("maps/" + id, { data: old.data, w: old.w, h: old.h });
  if (t) await be.set("stokens/" + id, t);
  await be.set("scenes/" + id, { name: "Scène 1", created: Date.now(), cell: old.cell || null, ox: old.ox || 0, oy: old.oy || 0, snap: !!old.snap, gridAll: !!old.gridAll });
  await be.set("active", id);
  await be.del("map"); await be.del("tokens");
}

/* ---------- Démarrage ---------- */
(async () => {
  try { be = await makeBackend(); }
  catch (err) { console.error(err); toast("Connexion impossible à la base de données", 8000); return; }
  window.hub = { be, get isGM() { return isGM; } };
  window.dispatchEvent(new Event("hub:ready"));
  be.onConn((ok) => $("dot").classList.toggle("ok", ok));
  be.on("scenes", (s) => {
    scenes = s || {};
    const first = !loaded.scenes; loaded.scenes = true;
    if (first) migrateLegacy().catch(console.error);
    composeMap(); computeView();
  });
  be.on("active", (a) => {
    const changed = loaded.active && a !== active;
    active = a || null; loaded.active = true;
    computeView();
    if (changed && !isGM) toast("Nouvelle scène : " + (scenes[active]?.name || ""));
  });
  applyGM();
})();

// Hub de campagne : Équipe (inventaires), PNJ (fiches Anarchy 2.0), Histoire, Runs.
// Données Firebase : rooms/<salle>/hub/{pcs, stock, npcs, story}
const $ = (id) => document.getElementById(id);
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
let be = null;
const isGM = () => !!window.hub?.isGM;
const data = { pcs: {}, stock: {}, npcs: {}, story: {} };
let tab = "carte";

/* ---------- Petits outils DOM (le texte saisi n'est jamais interprété comme du HTML) ---------- */
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "style") el.style.cssText = v;
    else if (k in el && k !== "list") el[k] = v;
    else el.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : String(c));
  return el;
}
const num = (v, d = 0) => (Number.isFinite(+v) && v !== "" ? +v : d);
const lines = (t) => String(t || "").split("\n").map((s) => s.trim()).filter(Boolean);
function toast(m) { const t = $("toast"); t.textContent = m; t.style.display = "block"; clearTimeout(toast.h); toast.h = setTimeout(() => (t.style.display = "none"), 2400); }
function confirmTap(btn, label, action) {
  if (btn.dataset.armed) { delete btn.dataset.armed; btn.textContent = label; action(); return; }
  btn.dataset.armed = "1"; btn.textContent = "Confirmer ?";
  setTimeout(() => { if (btn.dataset.armed) { delete btn.dataset.armed; btn.textContent = label; } }, 3000);
}
// Écriture regroupée pour les champs texte
const pend = new Map();
function saveLater(path, patch, ms = 500) {
  const cur = pend.get(path) || { patch: {}, t: 0 };
  Object.assign(cur.patch, patch); clearTimeout(cur.t);
  cur.t = setTimeout(() => { pend.delete(path); be.upd(path, cur.patch); }, ms);
  pend.set(path, cur);
}
async function shrinkPortrait(file) {
  const u = URL.createObjectURL(file);
  const im = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = u; });
  URL.revokeObjectURL(u);
  const s = Math.min(im.naturalWidth, im.naturalHeight), N = 256;
  const c = document.createElement("canvas"); c.width = c.height = N;
  c.getContext("2d").drawImage(im, (im.naturalWidth - s) / 2, (im.naturalHeight - s) / 4, s, s, 0, 0, N, N);
  return c.toDataURL("image/jpeg", 0.85);
}
const top0 = () => { $("p-pnj").scrollTop = 0; };
const safeImg = (v) => (typeof v === "string" && v.startsWith("data:image/") ? v : "");

/* ---------- Onglets ---------- */
const TABS = [["carte", "Carte", "🗺"], ["des", "Dés", "🎲"], ["equipe", "Équipe", "🎒"], ["pnj", "PNJ", "👤"], ["histoire", "Histoire", "📜"], ["runs", "Runs", "📡"]];
function buildTabs() {
  $("tabs").replaceChildren(...TABS.map(([k, l, i]) => h("button", { type: "button", "data-t": k, onclick: () => go(k) }, h("span", { class: "ti" }, i), h("span", {}, l))));
}
function go(k) {
  tab = k;
  document.body.dataset.tab = k;
  for (const b of $("tabs").children) b.classList.toggle("on", b.dataset.t === k);
  for (const [t] of TABS) if (t !== "carte") $("p-" + t).hidden = t !== k;
  $("tabTitle").textContent = TABS.find(([t]) => t === k)[1];
  if (k === "runs" && !$("runsFrame").src) $("runsFrame").src = "babillard.html?v=18";
  render();
  try { sessionStorage.setItem("hub-tab", k); } catch {}
}

/* ---------- Rendu : on garde le champ en cours de saisie (focus, texte, curseur) ---------- */
function render() {
  const a = document.activeElement, k = a?.dataset?.k;
  const keep = k ? { k, v: a.value, s: a.selectionStart, e: a.selectionEnd } : null;
  if (tab === "equipe") renderEquipe();
  else if (tab === "pnj") renderPnj();
  else if (tab === "histoire") renderHistoire();
  else if (tab === "des") renderDice();
  if (keep) {
    const el = document.querySelector(`[data-k="${CSS.escape(keep.k)}"]`);
    if (el && el !== a) {
      el.value = keep.v; el.focus({ preventScroll: true });
      try { el.setSelectionRange(keep.s, keep.e); } catch {}
    }
  }
}

/* =====================================================================
   ÉQUIPE : stock commun + inventaire de chaque PJ
   ===================================================================== */
function itemList(path, items) {
  const rows = Object.entries(items || {}).sort((a, b) => (a[1].c || 0) - (b[1].c || 0));
  const add = h("input", { type: "text", placeholder: "Ajouter un objet…", maxLength: 60, class: "in", "data-k": path + "#add" });
  const doAdd = () => {
    const n = add.value.trim(); if (!n) return;
    be.set(`${path}/items/${newId()}`, { n, q: 1, c: Date.now() }); add.value = "";
  };
  add.onkeydown = (e) => { if (e.key === "Enter") doAdd(); };
  return h("div", { class: "items" },
    rows.length ? h("ul", { class: "il" }, rows.map(([id, it]) => h("li", {},
      h("input", { type: "text", class: "in iname", value: it.n || "", maxLength: 60, "aria-label": "Objet", "data-k": `${path}/items/${id}#n`,
        oninput: (e) => saveLater(`${path}/items/${id}`, { n: e.target.value }) }),
      h("div", { class: "qty" },
        h("button", { type: "button", class: "b sm", "aria-label": "Moins", onclick: () => be.upd(`${path}/items/${id}`, { q: Math.max(0, num(it.q, 1) - 1) }) }, "−"),
        h("span", {}, num(it.q, 1)),
        h("button", { type: "button", class: "b sm", "aria-label": "Plus", onclick: () => be.upd(`${path}/items/${id}`, { q: num(it.q, 1) + 1 }) }, "+")),
      h("button", { type: "button", class: "b sm danger", "aria-label": "Retirer", onclick: (e) => confirmTap(e.currentTarget, "✕", () => be.del(`${path}/items/${id}`)) }, "✕")
    ))) : h("p", { class: "mute small" }, "Rien pour l'instant."),
    h("div", { class: "addrow" }, add, h("button", { type: "button", class: "b", onclick: doAdd }, "Ajouter")));
}
function nuyens(path, v) {
  return h("label", { class: "ny" }, h("span", {}, "Nuyens"),
    h("input", { type: "number", inputMode: "numeric", class: "in", value: num(v), step: 500, "data-k": path + "#ny",
      onchange: (e) => be.upd(path, { nuyens: num(e.target.value) }) }), h("span", {}, "¥"));
}
function renderEquipe() {
  const box = $("p-equipe-list"); box.replaceChildren();
  const st = data.stock || {};
  box.append(h("article", { class: "card stock" },
    h("div", { class: "ch" }, h("h3", {}, "Stock commun"), nuyens("hub/stock", st.nuyens)),
    itemList("hub/stock", st.items),
    h("textarea", { class: "in notes", placeholder: "Notes du groupe (planque, dettes, contacts…)", value: st.notes || "", "data-k": "stock#notes",
      oninput: (e) => saveLater("hub/stock", { notes: e.target.value }) })));
  const pcs = Object.entries(data.pcs || {}).sort((a, b) => (a[1].c || 0) - (b[1].c || 0));
  for (const [id, p] of pcs) {
    const path = "hub/pcs/" + id;
    box.append(h("article", { class: "card" },
      h("div", { class: "ch" },
        h("input", { type: "text", class: "in title", value: p.name || "", maxLength: 40, "aria-label": "Nom du personnage", "data-k": path + "#name",
          oninput: (e) => saveLater(path, { name: e.target.value }) }),
        nuyens(path, p.nuyens)),
      itemList(path, p.items),
      h("textarea", { class: "in notes", placeholder: "Notes (cyberware, contacts, dettes…)", value: p.notes || "", "data-k": path + "#notes",
        oninput: (e) => saveLater(path, { notes: e.target.value }) }),
      h("div", { class: "foot" }, h("button", { type: "button", class: "b sm danger", onclick: (e) => confirmTap(e.currentTarget, "Retirer ce personnage", () => be.del(path)) }, "Retirer ce personnage"))));
  }
}
$("addPc").onclick = () => be.set("hub/pcs/" + newId(), { name: "Nouveau personnage", nuyens: 0, c: Date.now() });

/* =====================================================================
   PNJ : fiches Anarchy 2.0
   ===================================================================== */
const ATTRS = [["F", "Force"], ["A", "Agilité"], ["V", "Volonté"], ["L", "Logique"], ["C", "Charisme"]];
const COMBAT = ["", "Nulle", "Faible", "Forte", "Extrême"];
let openNpc = null, editNpc = false, npcFilter = "";
function npcVisible(n) { return isGM() || !n.secret; }
function renderPnj() {
  // Les joueurs voient la liste (portrait, nom, rôle), mais pas le contenu des fiches.
  if (!isGM()) { openNpc = null; editNpc = false; }
  $("addNpc").hidden = !isGM();
  $("pnjList").hidden = !!openNpc; $("pnjSheet").hidden = !openNpc; $("pnjTop").hidden = !!openNpc;
  if (openNpc && !data.npcs[openNpc]) { openNpc = null; return renderPnj(); }
  if (openNpc) return editNpc ? renderNpcEdit() : renderNpcView();
  const q = npcFilter.toLowerCase(), gm = isGM();
  const rows = Object.entries(data.npcs || {}).filter(([, n]) => npcVisible(n))
    .filter(([, n]) => !q || (gm ? [n.name, n.role, n.keywords, n.pub] : [n.name, n.role]).join(" ").toLowerCase().includes(q))
    .sort((a, b) => (a[1].name || "").localeCompare(b[1].name || "", "fr"));
  $("pnjList").replaceChildren(...(rows.length ? rows.map(([id, n]) => {
    const img = safeImg(n.img);
    const pic = h("span", { class: "pic", style: img ? `background-image:url("${img}")` : "" }, img ? "" : (n.name || "?").slice(0, 1).toUpperCase());
    if (!gm) return h("div", { class: "npc ro" }, pic, h("span", { class: "nm" }, h("b", {}, n.name || "Sans nom"), h("small", {}, n.role || "")), woundBadge(n));
    const arm = num(n.armor), F = num(n.F);
    return h("button", { type: "button", class: "npc", onclick: () => { openNpc = id; editNpc = false; render(); $("p-pnj").scrollTop = 0; } },
      pic,
      h("span", { class: "nm" }, h("b", {}, n.name || "Sans nom"), h("small", {}, n.role || ""),
        h("span", { class: "thr" },
          h("span", {}, h("i", {}, arm ? `Phys. (arm. ${arm})` : "Phys."), " " + thresholds(F + arm).join("/")),
          h("span", {}, h("i", {}, "Ment."), " " + thresholds(num(n.V) + num(n.prot)).join("/"))),
        n.secret ? h("em", { class: "sec" }, "🔒 Secret") : null),
      woundBadge(n));
  }) : [h("p", { class: "mute" }, q ? "Aucun PNJ ne correspond." : "Aucun PNJ pour l'instant.")]));
}
function woundBadge(n) {
  const w = n.wounds || {};
  const t = (w.i ? "Incapacité" : w.g ? "Blessure grave" : w.l ? `${w.l} légère${w.l > 1 ? "s" : ""}` : "");
  return t ? h("span", { class: "wb" }, t) : null;
}
function thresholds(base) { return [base, base + 3, base + 6]; }
function renderNpcView() {
  const id = openNpc, n = data.npcs[id], path = "hub/npcs/" + id, img = safeImg(n.img);
  const F = num(n.F), V = num(n.V), arm = num(n.armor), prot = num(n.prot);
  const w = n.wounds || {};
  const box = (kind, i, on) => h("button", { type: "button", class: "wbox" + (on ? " on" : ""), "aria-label": kind,
    onclick: () => { const cur = num(w[kind]); be.upd(path + "/wounds", { [kind]: on ? i : i + 1 }); void cur; } });
  const sheet = $("pnjSheet"); sheet.replaceChildren(...[
    h("div", { class: "sheetbar" },
      h("button", { type: "button", class: "b", onclick: () => { openNpc = null; render(); top0(); } }, "← PNJ"),
      h("button", { type: "button", class: "b", onclick: () => { editNpc = true; render(); top0(); } }, "Modifier"),
      isGM() ? h("button", { type: "button", class: "b secbtn" + (n.secret ? " on" : ""), style: "margin-left:auto",
        onclick: () => be.upd(path, { secret: !n.secret }) }, n.secret ? "🔒 Secret" : "👁 Visible des joueurs") : null),
    h("div", { class: "fh" },
      h("div", { class: "pic big", style: img ? `background-image:url("${img}")` : "" }, img ? "" : (n.name || "?").slice(0, 1)),
      h("div", {}, h("h2", {}, n.name || "Sans nom"), h("p", { class: "role" }, [n.role, n.meta].filter(Boolean).join(" · ")),
        n.secret ? h("p", { class: "sec" }, "🔒 Secret : invisible pour les joueurs") : null)),
    h("div", { class: "attrs" },
      ATTRS.map(([k, l]) => h("div", {}, h("small", {}, l), h("b", {}, num(n[k])))),
      h("div", {}, h("small", {}, "Anarchy"), h("b", {}, num(n.AN))),
      h("div", {}, h("small", {}, "Essence"), h("b", {}, n.ESS ?? 6))),
    section("Compétences", lines(n.skills).map((s) => h("li", { class: s.startsWith("(") || s.startsWith("◇") ? "spec" : "" }, s))),
    section("Atouts", lines(n.atouts).map((s) => h("li", {}, s))),
    section("Armes", lines(n.weapons).map((s) => h("li", {}, s))),
    section("Équipement", lines(n.gear).map((s) => h("li", {}, s))),
    h("section", { class: "fs" }, h("h4", {}, "Blessures"),
      h("table", { class: "wt" },
        h("tr", {}, h("th", {}, "Seuils"), h("th", {}, "Légère"), h("th", {}, "Grave"), h("th", {}, "Incap.")),
        h("tr", {}, h("td", {}, "Sans armure"), thresholds(F).map((x) => h("td", {}, x))),
        arm ? h("tr", {}, h("td", {}, `Armure (${arm})`), thresholds(F + arm).map((x) => h("td", {}, x))) : null,
        h("tr", {}, h("td", {}, prot ? `Mental (prot. ${prot})` : "Mental"), thresholds(V + prot).map((x) => h("td", {}, x)))),
      h("div", { class: "wrow" },
        h("span", {}, "Légères"), box("l", 0, num(w.l) >= 1), box("l", 1, num(w.l) >= 2),
        h("span", {}, "Grave"), box("g", 0, num(w.g) >= 1),
        h("span", {}, "Incap."), box("i", 0, num(w.i) >= 1)),
      n.combat ? h("p", { class: "small mute" }, "Combativité : " + n.combat) : null),
    section("Mots-clés", lines(n.keywords).map((s) => h("li", {}, s)), "inline"),
    section("Comportements", lines(n.behaviors).map((s) => h("li", {}, s))),
    section("Répliques", lines(n.quotes).map((s) => h("li", { class: "q" }, "« " + s + " »"))),
    n.pub ? h("section", { class: "fs" }, h("h4", {}, "Notes"), h("p", { class: "pre" }, n.pub)) : null,
    isGM() && n.gm ? h("section", { class: "fs gmn" }, h("h4", {}, "🔒 Notes du MJ"), h("p", { class: "pre" }, n.gm)) : null,
  ].filter(Boolean));
}
function section(title, items, cls) {
  if (!items.length) return null;
  return h("section", { class: "fs" }, h("h4", {}, title), h("ul", { class: cls || "" }, items));
}
function renderNpcEdit() {
  const id = openNpc, n = data.npcs[id], path = "hub/npcs/" + id;
  const f = (k, label, opts = {}) => h("label", { class: "fld" + (opts.wide ? " wide" : "") }, h("span", {}, label),
    opts.area
      ? h("textarea", { class: "in", "data-k": path + "#" + k, rows: opts.rows || 4, placeholder: opts.ph || "", value: n[k] || "", oninput: (e) => saveLater(path, { [k]: e.target.value }) })
      : h("input", { type: opts.type || "text", class: "in", "data-k": path + "#" + k, inputMode: opts.type === "number" ? "decimal" : null, step: opts.step || null, placeholder: opts.ph || "", value: n[k] ?? "",
        oninput: (e) => saveLater(path, { [k]: opts.type === "number" ? num(e.target.value) : e.target.value }) }));
  const pic = h("input", { type: "file", accept: "image/*", hidden: true, onchange: async (e) => {
    const file = e.target.files[0]; e.target.value = ""; if (!file) return;
    try { await be.upd(path, { img: await shrinkPortrait(file) }); } catch { toast("Image illisible"); }
  } });
  $("pnjSheet").replaceChildren(
    h("div", { class: "sheetbar" },
      h("button", { type: "button", class: "b pri", onclick: () => { editNpc = false; render(); top0(); } }, "Terminé"),
      h("button", { type: "button", class: "b", onclick: () => pic.click() }, "Portrait…"), pic,
      h("button", { type: "button", class: "b danger", onclick: (e) => confirmTap(e.currentTarget, "Supprimer", () => { openNpc = null; be.del(path); }) }, "Supprimer")),
    h("div", { class: "form" },
      isGM() ? h("label", { class: "chk wide secbox" }, h("input", { type: "checkbox", checked: !!n.secret, onchange: (e) => be.upd(path, { secret: e.target.checked }) }), "PNJ secret (invisible pour les joueurs)") : null,
      f("name", "Nom", { wide: true }), f("role", "Rôle", { ph: "Face militaire, garde corpo…" }), f("meta", "Métatype", { ph: "Humain, nain…" }),
      h("div", { class: "attrs edit wide" },
        ATTRS.map(([k, l]) => f(k, l, { type: "number" })), f("AN", "Anarchy", { type: "number" }), f("ESS", "Essence", { type: "number", step: "0.5" })),
      f("armor", "Armure", { type: "number" }), f("prot", "Protection mentale", { type: "number" }),
      h("label", { class: "fld" }, h("span", {}, "Combativité"),
        h("select", { class: "in", onchange: (e) => be.upd(path, { combat: e.target.value }) }, COMBAT.map((c) => h("option", { value: c, selected: (n.combat || "") === c }, c || "—")))),
      f("skills", "Compétences (une par ligne)", { area: true, wide: true, rows: 6, ph: "Armes à distance 8 (5+A, RR 0)\n(défense à distance +2) 8 (A, RR 1)" }),
      f("atouts", "Atouts", { area: true, wide: true, ph: "Sens du combat (pouvoir d'adepte) : RR 1 Combat rapproché" }),
      f("weapons", "Armes", { area: true, wide: true, ph: "Colt Manhunter (pistolet lourd) VD 5 [OK/OK/Dés./–]" }),
      f("gear", "Équipement", { area: true, wide: true, rows: 2, ph: "Faux SIN, commlink, médikit" }),
      f("keywords", "Mots-clés", { area: true, rows: 2 }), f("behaviors", "Comportements", { area: true, rows: 2 }),
      f("quotes", "Répliques", { area: true, wide: true, rows: 2 }),
      f("pub", "Notes (visibles par tous)", { area: true, wide: true, rows: 3 }),
      isGM() ? f("gm", "🔒 Notes du MJ (cachées aux joueurs)", { area: true, wide: true, rows: 3 }) : null,
    ));
}
$("addNpc").onclick = async () => {
  const id = newId();
  await be.set("hub/npcs/" + id, { name: "Nouveau PNJ", F: 3, A: 3, V: 3, L: 3, C: 3, AN: 0, ESS: 6, secret: isGM(), c: Date.now() });
  openNpc = id; editNpc = true; render(); top0();
};
$("pnjQ").oninput = (e) => { npcFilter = e.target.value; renderPnj(); };

/* =====================================================================
   HISTOIRE : journal de campagne
   ===================================================================== */
let editStory = null;
function renderHistoire() {
  const rows = Object.entries(data.story || {}).filter(([, s]) => isGM() || !s.secret)
    .sort((a, b) => (!!b[1].pin - !!a[1].pin) || ((b[1].c || 0) - (a[1].c || 0)));
  $("storyList").replaceChildren(...(rows.length ? rows.map(([id, s]) => {
    const path = "hub/story/" + id;
    if (editStory === id) return h("article", { class: "card st" },
      h("input", { type: "text", class: "in title", value: s.title || "", placeholder: "Titre", "data-k": path + "#title", oninput: (e) => saveLater(path, { title: e.target.value }) }),
      h("input", { type: "text", class: "in", value: s.when || "", "data-k": path + "#when", placeholder: "Séance ou date (ex. Séance 3)", oninput: (e) => saveLater(path, { when: e.target.value }) }),
      h("textarea", { class: "in", rows: 6, value: s.text || "", "data-k": path + "#text", placeholder: "Ce qui s'est passé, indices, promesses, dettes…", oninput: (e) => saveLater(path, { text: e.target.value }) }),
      h("div", { class: "row" },
        h("label", { class: "chk" }, h("input", { type: "checkbox", checked: !!s.pin, onchange: (e) => be.upd(path, { pin: e.target.checked }) }), "Épingler"),
        isGM() ? h("label", { class: "chk" }, h("input", { type: "checkbox", checked: !!s.secret, onchange: (e) => be.upd(path, { secret: e.target.checked }) }), "🔒 Secret (MJ)") : null),
      h("div", { class: "foot" },
        h("button", { type: "button", class: "b pri", onclick: () => { editStory = null; render(); } }, "Terminé"),
        h("button", { type: "button", class: "b danger", onclick: (e) => confirmTap(e.currentTarget, "Supprimer", () => { editStory = null; be.del(path); }) }, "Supprimer")));
    return h("article", { class: "card st" + (s.pin ? " pin" : "") + (s.secret ? " secret" : "") },
      h("div", { class: "sh" }, h("h3", {}, (s.pin ? "📌 " : "") + (s.title || "Sans titre")),
        h("button", { type: "button", class: "b sm", onclick: () => { editStory = id; render(); } }, "Modifier")),
      (s.when || s.secret) ? h("p", { class: "small mute", style: "margin:0" }, [s.when, s.secret ? "🔒 Secret" : ""].filter(Boolean).join(" · ")) : null,
      h("p", { class: "pre" }, s.text || ""));
  }) : [h("p", { class: "mute" }, "Le journal est vide. Note ici les points importants de l'histoire.")]));
}
$("addStory").onclick = async () => {
  const id = newId();
  await be.set("hub/story/" + id, { title: "", when: "", text: "", c: Date.now() });
  editStory = id; render();
};


/* =====================================================================
   DÉS : lanceur Anarchy 2.0
   Succès sur 5-6 (avantage 4-6, désavantage 6). Les succès des dés de risque comptent double.
   Les 1 sur les dés de risque, moins la RR (max 3) : 1 = complication mineure,
   2 = critique (+1 Anarchy), 3+ = désastre (+2 Anarchy, échec sauf exception).
   Relancer (1 point d'Anarchy) : même configuration, la complication du premier jet est conservée.
   ===================================================================== */
const RISK_TABLE = [[1, 2, 4, 6], [3, 5, 7, 10], [5, 8, 11, 13], [8, 12, 15, null]];
const LEVELS = ["Faible", "Normal", "Fort", "Extrême"];
const COMP = ["", "Complication mineure", "Complication critique · +1 Anarchy", "Désastre · +2 Anarchy"];
const MODE_LABEL = { nrm: "normal", adv: "avantage", dis: "désavantage" };
const dcfg = { pool: 6, risk: 2, rr: 0, mode: "nrm", level: 1 }; // level : index dans LEVELS, null = nombre de dés de risque choisi à la main
let rolls = {}, rollDay = "", unsubRolls = null, lastSeen = 0;
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const d6 = (n) => { const a = new Uint32Array(Math.max(0, n)); crypto.getRandomValues(a); return [...a].map((x) => (x % 6) + 1); };
try { $("dWho").value = localStorage.getItem("des-who") || ""; } catch {}

function syncDiceForm() {
  dcfg.pool = Math.max(1, Math.min(40, dcfg.pool));
  dcfg.risk = Math.max(0, Math.min(dcfg.pool, dcfg.risk));
  dcfg.rr = Math.max(0, Math.min(3, dcfg.rr));
  // Niveau retenu : on recalcule les dés de risque selon la RR et la réserve
  if (dcfg.level != null) {
    const n = RISK_TABLE[dcfg.rr][dcfg.level];
    if (n == null) dcfg.level = null; else dcfg.risk = Math.min(n, dcfg.pool);
  }
  dcfg.risk = Math.max(0, Math.min(dcfg.pool, dcfg.risk));
  $("dPool").textContent = dcfg.pool; $("dRisk").textContent = dcfg.risk; $("dRR").textContent = dcfg.rr;
  const row = RISK_TABLE[dcfg.rr];
  $("dLevels").replaceChildren(...LEVELS.map((l, i) => {
    const n = row[i];
    const on = dcfg.level === i;
    return h("button", { type: "button", class: on ? "on" : "", disabled: n == null,
      onclick: () => { dcfg.level = i; syncDiceForm(); } },
      l, h("small", {}, n == null ? "—" : (i === 3 ? n + "+" : n) + " dé" + (n > 1 ? "s" : "")));
  }));
  for (const b of $("dMode").children) b.classList.toggle("on", b.dataset.m === dcfg.mode);
  $("dSecWrap").hidden = !isGM(); $("dClear").hidden = !isGM();
}
$("dForm").addEventListener("click", (e) => {
  const b = e.target.closest("[data-s]");
  if (b) { if (b.dataset.s === "risk") dcfg.level = null; dcfg[b.dataset.s] += +b.dataset.d; syncDiceForm(); return; }
  const m = e.target.closest("[data-m]"); if (m) { dcfg.mode = m.dataset.m; syncDiceForm(); }
});

function doRoll(c, keepComp) {
  const t = { adv: 4, nrm: 5, dis: 6 }[c.mode] || 5;
  const std = d6(c.pool - c.risk), rsk = d6(c.risk);
  const hs = std.filter((v) => v >= t).length, hr = rsk.filter((v) => v >= t).length;
  const ones = rsk.filter((v) => v === 1).length;
  const comp = keepComp != null ? keepComp : Math.min(3, Math.max(0, ones - c.rr));
  return { std, rsk, hits: hs + 2 * hr, hs, hr, ones, comp };
}
async function sendRoll(c, extra = {}) {
  const r = doRoll(c, extra.keepComp);
  delete extra.keepComp;
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const day = today();
  await be.set(`hub/rolls/${day}/${id}`, { ...c, ...r, t: Date.now(), ...extra });
  return id;
}
$("dForm").onsubmit = async (e) => {
  e.preventDefault();
  const who = $("dWho").value.trim() || (isGM() ? "MJ" : "Anonyme");
  try { localStorage.setItem("des-who", $("dWho").value.trim()); } catch {}
  const thr = $("dThr").value === "" ? null : Math.max(0, Math.min(30, +$("dThr").value));
  $("dGo").disabled = true;
  try {
    await sendRoll({ who, what: $("dWhat").value.trim().slice(0, 50), pool: dcfg.pool, risk: dcfg.risk, rr: dcfg.rr, mode: dcfg.mode, thr },
      { secret: isGM() && $("dSec").checked });
    $("p-des").scrollTo({ top: $("dFeed").offsetTop - 80, behavior: "smooth" });
  } catch (err) { console.error(err); toast("Le jet n'a pas pu être envoyé"); }
  setTimeout(() => ($("dGo").disabled = false), 400);
};
$("dClear").onclick = (e) => confirmTap(e.currentTarget, "Effacer les jets du jour", () => be.del("hub/rolls/" + today()));

function dieEls(list, risk, c, ignoredOnes) {
  const t = { adv: 4, nrm: 5, dis: 6 }[c.mode] || 5;
  let ign = ignoredOnes;
  return (list || []).map((v) => {
    let cls = "die" + (risk ? " risk" : "");
    if (v >= t) cls += " hit";
    if (risk && v === 1) { if (ign > 0) { cls += " ign"; ign--; } else cls += " one"; }
    return h("span", { class: cls, title: risk ? "Dé de risque" : "Dé normal" }, v);
  });
}
function renderDice() {
  syncDiceForm();
  const rows = Object.entries(rolls).filter(([, r]) => r && (isGM() || !r.secret)).sort((a, b) => b[1].t - a[1].t);
  const rerolled = new Set(rows.map(([, r]) => r.rerollOf).filter(Boolean));
  $("dFeed").replaceChildren(...(rows.length ? rows.map(([id, r]) => {
    const thr = r.thr == null ? null : +r.thr;
    const ok = thr == null ? null : (r.comp >= 3 ? false : r.hits >= thr);
    const time = new Date(r.t).toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit" });
    const ignored = Math.min(r.rr || 0, r.ones || 0);
    return h("article", { class: "roll" + (r.secret ? " secret" : "") + (r.t > lastSeen && Date.now() - r.t < 4000 ? " new" : "") },
      h("div", { class: "rh" },
        h("div", { class: "hits" }, h("div", {}, r.hits, h("small", {}, "succès"))),
        h("div", { class: "rt" },
          h("b", {}, (r.who || "?") + (r.what ? " · " + r.what : "")),
          h("span", {}, `${r.pool} dés dont ${r.risk} de risque · RR ${r.rr} · ${MODE_LABEL[r.mode] || "normal"}${thr != null ? " · seuil " + thr : ""} · ${time}`))),
      h("div", { class: "dice" }, dieEls(r.std, false, r, 0), dieEls(r.rsk, true, r, ignored)),
      h("div", { class: "rf" },
        thr != null ? h("span", { class: "badge " + (ok ? "ok" : "fail") }, ok ? `Réussite · ${r.hits - thr} succès net${r.hits - thr > 1 ? "s" : ""}` : (r.comp >= 3 ? "Échec (désastre)" : `Échec · il manque ${thr - r.hits}`)) : null,
        r.comp ? h("span", { class: "badge c" + r.comp }, COMP[r.comp]) : null,
        r.rerollOf ? h("span", { class: "badge", style: "background:#26333a;color:#cfdade" }, "Relance") : null,
        r.secret ? h("span", { class: "sec" }, "🔒 Caché") : null,
        !rerolled.has(id) ? h("button", { type: "button", class: "b sm", style: "margin-left:auto",
          onclick: (e) => confirmTap(e.currentTarget, "Relancer (1 Anarchy)", () =>
            sendRoll({ who: r.who, what: r.what || "", pool: r.pool, risk: r.risk, rr: r.rr, mode: r.mode, thr: r.thr ?? null },
              { rerollOf: id, keepComp: r.comp || 0, secret: !!r.secret })) }, "Relancer (1 Anarchy)") : null),
      h("div", { class: "rd" }, `Normaux : ${r.hs} · Risque : ${r.hr} ×2 = ${r.hr * 2}` + (r.risk ? ` · 1 sur risque : ${r.ones}${ignored ? ` (−${ignored} RR)` : ""}` : "") + (r.rerollOf ? " · complication du premier jet conservée" : "")));
  }) : [h("p", { class: "mute" }, "Aucun jet aujourd'hui.")]));
  lastSeen = Date.now();
}
function watchRolls() {
  const d = today(); if (d === rollDay) return;
  rollDay = d; unsubRolls?.();
  unsubRolls = be.on("hub/rolls/" + d, (v) => { rolls = v || {}; if (tab === "des") render(); });
  // Purge des jours précédents
  be.get("hub/rolls").then((all) => { for (const k of Object.keys(all || {})) if (k < d) be.del("hub/rolls/" + k); }).catch(() => {});
}
syncDiceForm();

/* ---------- Démarrage ---------- */
/* Babillard : annonces cachées par le MJ (l’iframe dialogue avec le hub par postMessage) */
let babHidden = {};
const babWin = () => $("runsFrame")?.contentWindow;
const babPush = () => babWin()?.postMessage({ type: "bab-state", gm: isGM(), hidden: babHidden }, location.origin);
window.addEventListener("message", (e) => {
  if (e.origin !== location.origin || e.source !== babWin()) return;
  const m = e.data || {};
  if (m.type === "bab-ready") babPush();
  if (m.type === "bab-hide" && isGM() && Number.isInteger(m.idx) && m.idx >= 0) be.set("hub/babHidden/p" + m.idx, m.hidden ? true : null);
});
window.addEventListener("hub:gm", babPush);

function start() {
  be = window.hub.be;
  be.on("hub/babHidden", (v) => { babHidden = v || {}; babPush(); });
  for (const k of Object.keys(data)) be.on("hub/" + k, (v) => { data[k] = v || {}; render(); });
  watchRolls(); setInterval(watchRolls, 60000);
}
buildTabs();
let first = "carte"; try { first = sessionStorage.getItem("hub-tab") || "carte"; } catch {}
go(TABS.some(([t]) => t === first) ? first : "carte");
if (window.hub) start(); else window.addEventListener("hub:ready", start, { once: true });
window.addEventListener("hub:gm", render);

/* =====================================================================
   MODÈLES DE PNJ (importés par le MJ dans hub/templates, jamais dans le code public)
   ===================================================================== */
const META = { humain: {}, elfe: { C: 1 }, nain: { V: 1 }, ork: { F: 1 }, troll: { F: 2 } };
const META_LABEL = { humain: "Humain", elfe: "Elfe", nain: "Nain", ork: "Ork", troll: "Troll" };
let tpls = null, tplCat = "Tous", tplSelId = null;
function tplStats(t) {
  const s = { F: t.F, A: t.A, V: t.V, L: t.L, C: t.C, armor: t.armor || 0 };
  if (t.tiers) Object.assign(s, t.tiers[+$("tplTier").value || 0]);
  else if (t.meta) for (const [k, d] of Object.entries(META[$("tplMeta").value] || {})) s[k] += d;
  return s;
}
function renderTplPreview() {
  const t = tpls?.[tplSelId]; if (!t) return;
  const s = tplStats(t);
  $("tplPrev").textContent = `FOR ${s.F} · AGI ${s.A} · VOL ${s.V} · LOG ${s.L} · CHA ${s.C} · Armure ${s.armor} — seuils physiques ${thresholds(s.F + s.armor).join("/")}, mentaux ${thresholds(s.V + (t.prot || 0)).join("/")}`;
}
function renderTpls() {
  const has = tpls && Object.keys(tpls).length;
  $("tplImport").hidden = !!has; $("tplPick").hidden = !has; $("tplReimport").hidden = !has;
  if (!has) { $("tplOk").disabled = true; return; }
  const all = Object.values(tpls);
  const cats = ["Tous", ...new Set(all.map((t) => t.cat))];
  $("tplCats").replaceChildren(...cats.map((c) => h("button", { type: "button", class: c === tplCat ? "on" : "", onclick: () => { tplCat = c; renderTpls(); } }, c)));
  const q = $("tplQ").value.toLowerCase();
  const rows = all.filter((t) => (tplCat === "Tous" || t.cat === tplCat) && (!q || (t.name + " " + t.role + " " + t.cat).toLowerCase().includes(q)));
  $("tplList").replaceChildren(...(rows.length ? rows.map((t) => h("button", { type: "button", class: "tpl" + (t.id === tplSelId ? " on" : ""),
    onclick: () => { tplSelId = t.id; $("tplName").value = t.name; renderTpls(); } },
    h("b", {}, t.name), h("small", {}, `Phys. ${thresholds(t.F + (t.armor || 0)).join("/")}`))) : [h("p", { class: "mute" }, "Aucun modèle ne correspond.")]));
  const t = tpls[tplSelId];
  $("tplCfg").hidden = !t; $("tplOk").disabled = !t;
  if (t) {
    $("tplSel").textContent = t.name + (t.note ? " · " + t.note : "");
    $("tplMetaWrap").hidden = !t.meta; $("tplTierWrap").hidden = !t.tiers;
    if (t.tiers && $("tplTier").options.length !== t.tiers.length) $("tplTier").replaceChildren(...t.tiers.map((x, i) => h("option", { value: i, selected: i === 1 }, x.label)));
    renderTplPreview();
  }
}
$("tplNpc").onclick = async () => {
  if (!isGM()) return;
  $("dTpl").showModal();
  if (!tpls) { try { tpls = (await be.get("hub/templates"))?.templates || null; } catch { tpls = null; } }
  renderTpls();
};
$("tplCancel").onclick = () => $("dTpl").close();
$("tplQ").oninput = renderTpls;
$("tplMeta").onchange = renderTplPreview;
$("tplTier").onchange = renderTplPreview;
$("tplReimport").onclick = () => $("tplFile").click();
$("tplFile").onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  try {
    const j = JSON.parse(await f.text());
    if (!j || typeof j.templates !== "object") throw new Error("format");
    await be.set("hub/templates", { version: j.version || 1, templates: j.templates });
    tpls = j.templates; tplSelId = null; renderTpls();
    toast(Object.keys(tpls).length + " modèles importés");
  } catch (err) { console.error(err); toast("Fichier de modèles invalide"); }
};
$("tplOk").onclick = async () => {
  const t = tpls?.[tplSelId]; if (!t) return;
  const s = tplStats(t), id = newId();
  const metaKey = t.meta ? $("tplMeta").value : null;
  const tier = t.tiers ? t.tiers[+$("tplTier").value || 0].label : "";
  await be.set("hub/npcs/" + id, {
    name: $("tplName").value.trim() || t.name, role: t.role + (tier ? " (" + tier.toLowerCase() + ")" : ""),
    meta: metaKey ? META_LABEL[metaKey] : "", F: s.F, A: s.A, V: s.V, L: s.L, C: s.C, AN: 0, ESS: 6,
    armor: s.armor, prot: t.prot || 0, combat: (t.combat || "").split(" ")[0] || "",
    skills: t.skills || "", atouts: t.atouts || "", weapons: t.weapons || "", gear: t.gear || "",
    pub: "", gm: "Modèle : " + t.name + (t.combat ? " · combativité " + t.combat.toLowerCase() : ""),
    secret: true, c: Date.now(),
  });
  $("dTpl").close(); openNpc = id; editNpc = false; render(); top0();
  toast("PNJ créé (secret)");
};
function syncTplBtn() { $("tplNpc").hidden = !isGM(); }
window.addEventListener("hub:gm", syncTplBtn); syncTplBtn();

/* =====================================================================
   LOTS DE PNJ PAR MISSION (fichiers missions/*-pnj.json listés dans missions/lots.json)
   ===================================================================== */
const NPC_KEYS = ["name", "role", "meta", "F", "A", "V", "L", "C", "AN", "ESS", "armor", "prot", "combat", "skills", "atouts", "weapons", "gear", "keywords", "behaviors", "quotes", "pub", "gm", "secret"];
function cleanNpc(n) {
  const o = {};
  for (const k of NPC_KEYS) {
    const v = n[k];
    if (typeof v === "string") o[k] = v.slice(0, 4000);
    else if (typeof v === "number" && Number.isFinite(v)) o[k] = v;
    else if (typeof v === "boolean") o[k] = v;
  }
  if (!o.name) o.name = "Sans nom";
  if (o.secret === undefined) o.secret = true;
  if (!COMBAT.includes(o.combat || "")) o.combat = "";
  return o;
}
async function renderLots() {
  const box = $("lotList");
  box.replaceChildren(h("p", { class: "mute" }, "Chargement…"));
  let lots = [];
  try { lots = await (await fetch("missions/lots.json", { cache: "no-store" })).json(); } catch { lots = []; }
  const have = new Set(Object.values(data.npcs || {}).map((n) => (n.name || "").trim().toLowerCase()));
  box.replaceChildren(...(lots.length ? lots.map((l) => {
    const btn = h("button", { type: "button", class: "tpl" }, h("b", {}, l.title || l.file), h("small", {}, (l.count || "?") + " PNJ"));
    btn.onclick = async () => {
      if (btn.disabled) return; btn.disabled = true;
      try {
        const pack = await (await fetch(l.file, { cache: "no-store" })).json();
        let added = 0, skipped = 0;
        for (const raw of pack.npcs || []) {
          const n = cleanNpc(raw);
          if (have.has(n.name.trim().toLowerCase())) { skipped++; continue; }
          await be.set("hub/npcs/" + newId(), { ...n, c: Date.now() });
          have.add(n.name.trim().toLowerCase()); added++;
        }
        toast(added + " PNJ importés" + (skipped ? ", " + skipped + " déjà présents" : ""));
        $("dLot").close();
      } catch (err) { console.error(err); toast("Lot illisible"); btn.disabled = false; }
    };
    return btn;
  }) : [h("p", { class: "mute" }, "Aucun lot disponible.")]));
}
$("lotNpc").onclick = () => { if (!isGM()) return; $("dLot").showModal(); renderLots(); };
$("lotCancel").onclick = () => $("dLot").close();
function syncLotBtn() { $("lotNpc").hidden = !isGM(); }
window.addEventListener("hub:gm", syncLotBtn); syncLotBtn();

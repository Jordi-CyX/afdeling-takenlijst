// V4.0 (admin v31): dashboardtegels indelen, spoedwaarschuwing, sluitchecklist- en plattegrondbeheer,
// afdelingscodes + loginLookup (inloggen met naam en pincode). Datacontract: zla-v4-data-afspraak.md.
// Renderen alleen via ctx.dom (geen HTML uit data); afbeeldingen via img.src na controle.
import {
  onSnapshot, collection, doc, setDoc, getDocs, writeBatch, deleteDoc, query, where, serverTimestamp, Timestamp
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";
import { db, amsterdamDateKey, formatDateTime } from "../shared.js";
import { maskCode } from "./v42-logic.js?v=36";
import {
  TILE_STORE_KEY, TILE_SIZES, TILE_SIZE_LABELS, TILE_LABELS, parseTileConfig, moveTile, setTileSize, tileSize,
  defaultTileConfig, isDefaultTileConfig, isUrgentStale, urgentAgeText,
  CLOSING_DEPARTMENTS, normalizeChecklist, itemsFromText, checklistPayload, checkSummary, isValidClosingScope,
  FLOOR_PLAN_MAX_CHARS, FLOOR_PLAN_CAPTION_MAX, isSafePlanDataUrl, fitSize, nextCompressionStep, plansIndex,
  LOGIN_DEPARTMENTS, LOGIN_DEPARTMENT_LABELS, generateDepartmentCode, formatDepartmentCode, normalizeLoginAccess,
  computeLoginEntries, diffLookups, chunk
} from "./v4-logic.js?v=36";

let ctx = null;
const flag = (b) => (b ? "1" : "");

export function initV4(context) {
  ctx = context;
  tileCfg = loadTiles();
  setupTiles();
}

export function startV4Listeners() {
  onSnapshot(collection(db, "closingChecklists"), (snap) => {
    checklists = snap.docs.map((d) => normalizeChecklist(d.id, d.data())).sort((a, b) => a.order - b.order || a.title.localeCompare(b.title, "nl"));
    closingReady = true;
    closingError = false;
    renderBeheerV4();
  }, () => { closingReady = true; closingError = true; renderBeheerV4(); });
  onSnapshot(query(collection(db, "closingChecks"), where("date", ">=", amsterdamDateKey(-7))), (snap) => {
    checks = new Map(snap.docs.map((d) => [d.id, { id: d.id, ...(d.data() || {}) }]));
    renderBeheerV4();
  }, () => {});
  onSnapshot(collection(db, "floorPlans"), (snap) => {
    plans = snap.docs.map((d) => {
      const x = d.data() || {};
      return { id: d.id, image: typeof x.image === "string" ? x.image : "", caption: typeof x.caption === "string" ? x.caption : "", updatedAtMs: x.updatedAt && x.updatedAt.toMillis ? x.updatedAt.toMillis() : 0 };
    });
    plansReady = true;
    plansError = false;
    renderBeheerV4();
  }, () => { plansReady = true; plansError = true; renderBeheerV4(); });
  onSnapshot(doc(db, "settings", "loginAccess"), (snap) => {
    const raw = snap.exists() ? (snap.data() || {}) : {};
    loginAccess = normalizeLoginAccess(raw);
    for (const d of LOGIN_DEPARTMENTS) loginRotated[d] = raw[d] && raw[d].rotatedAt ? raw[d].rotatedAt : null;
    loginReady = true;
    loginError = false;
    renderLoginCard();
    scheduleLoginSync();
  }, () => { loginReady = true; loginError = true; renderLoginCard(); });
  onSnapshot(collection(db, "loginLookup"), (snap) => {
    lookups = new Map(snap.docs.map((d) => { const x = d.data() || {}; return [d.id, { employeeId: x.employeeId, pinVersion: x.pinVersion, loginKey: x.loginKey }]; }));
    lookupsReady = true;
    renderLoginCard();
    scheduleLoginSync();
  }, () => { lookupsReady = false; });
}

export function isV4Busy() {
  const root = document.getElementById("v4-beheer-root");
  return Boolean(uploading || (root && root.querySelector("form[data-dirty='1']")));
}

// ======================= Punt 1 + 4: dashboardtegels =======================
let tileCfg = defaultTileConfig();
let tilePanelOpen = false;

function loadTiles() {
  try { return parseTileConfig(localStorage.getItem(TILE_STORE_KEY)); } catch { return defaultTileConfig(); }
}
function saveTiles() {
  try {
    if (isDefaultTileConfig(tileCfg)) localStorage.removeItem(TILE_STORE_KEY);
    else localStorage.setItem(TILE_STORE_KEY, JSON.stringify(tileCfg));
  } catch { /* privé-modus: alleen deze sessie */ }
}

const STATIC_TILES = { "stat-open-card": "open", "stat-pending-card": "pending", "stat-overdue-card": "overdue" };
const V2_TILES = { "[data-dash-urgent]": "urgent", "[data-dash-audit-tasks]": "audit-tasks", "[data-dash-audit]": "audit-run" };

function mainGrid() {
  return document.querySelector("#section-dashboard > .dashboard-stats");
}

function setupTiles() {
  const grid = mainGrid();
  if (!grid) return;
  grid.classList.add("v4-tiles");
  for (const [id, tile] of Object.entries(STATIC_TILES)) {
    const el = document.getElementById(id);
    if (el) el.dataset.tile = tile;
  }
  const v2 = document.getElementById("dashboard-v2");
  if (v2) new MutationObserver(() => adoptV2Tiles()).observe(v2, { childList: true });
  const bar = document.createElement("div");
  bar.className = "tile-tools";
  bar.id = "tile-tools";
  grid.after(bar);
  adoptV2Tiles();
}

// De tegels uit dashboard-v2 (spoed, audit) in hetzelfde raster zetten, zodat volgorde en grootte overal werken.
function adoptV2Tiles() {
  const grid = mainGrid();
  const v2 = document.getElementById("dashboard-v2");
  if (!grid || !v2) return;
  for (const [sel, tile] of Object.entries(V2_TILES)) {
    const fresh = v2.querySelector(sel);
    if (!fresh) continue;
    fresh.dataset.tile = tile;
    const old = grid.querySelector(`[data-tile="${tile}"]`);
    if (old) old.replaceWith(fresh);
    else grid.append(fresh);
  }
  const empty = v2.querySelector(".v2-stats");
  if (empty && !empty.children.length) empty.remove();
  applyTiles();
}

export function applyTiles() {
  const grid = mainGrid();
  if (!grid) return;
  const els = new Map([...grid.querySelectorAll("[data-tile]")].map((el) => [el.dataset.tile, el]));
  tileCfg.order.forEach((id, i) => {
    const el = els.get(id);
    if (!el) return;
    el.style.order = String(i);
    for (const s of TILE_SIZES) el.classList.toggle(`tile-${s}`, tileSize(tileCfg, id) === s);
  });
  markUrgentTile();
  renderTileTools();
}

// Punt 4: spoedtaken > 24 uur open op de tegel.
function markUrgentTile() {
  const el = mainGrid() && mainGrid().querySelector('[data-tile="urgent"]');
  if (!el || !ctx) return;
  const stale = ctx.getTasks().filter((t) => isUrgentStale(t));
  el.classList.toggle("stat-alarm", stale.length > 0);
  let sub = el.querySelector(".stat-sub-stale");
  if (!sub) {
    sub = document.createElement("span");
    sub.className = "stat-sub stat-sub-stale";
    el.append(sub);
  }
  sub.textContent = stale.length ? `${stale.length} langer dan 24 uur open` : "";
  sub.classList.toggle("hidden", !stale.length);
}

function renderTileTools() {
  const bar = document.getElementById("tile-tools");
  if (!bar || !ctx) return;
  const { dom } = ctx;
  if (!tilePanelOpen) {
    bar.replaceChildren(dom`<button type="button" class="secondary tile-tools-btn" data-tiles-open aria-expanded="false">Tegels indelen</button>`);
  } else {
    bar.replaceChildren(dom`
      <div class="tile-panel" role="group" aria-label="Tegels indelen">
        <p class="pin-meta">Volgorde en grootte gelden alleen op dit toestel.</p>
        <ol class="tile-panel-list">
          ${tileCfg.order.map((id, i) => dom`<li class="tile-panel-row">
            <span class="tile-panel-name">${TILE_LABELS[id] || id}</span>
            <button type="button" class="secondary icon-btn" data-tile-up="${id}" aria-label="${`${TILE_LABELS[id] || id} omhoog`}" data-disabled="${flag(i === 0)}">↑</button>
            <button type="button" class="secondary icon-btn" data-tile-down="${id}" aria-label="${`${TILE_LABELS[id] || id} omlaag`}" data-disabled="${flag(i === tileCfg.order.length - 1)}">↓</button>
            <label class="tile-size">Grootte
              <select data-tile-size="${id}">${TILE_SIZES.map((s) => dom`<option value="${s}" data-selected="${flag(tileSize(tileCfg, id) === s)}">${TILE_SIZE_LABELS[s]}</option>`)}</select>
            </label>
          </li>`)}
        </ol>
        <div class="form-actions">
          <button type="button" class="secondary" data-tiles-reset data-disabled="${flag(isDefaultTileConfig(tileCfg))}">Standaard herstellen</button>
          <button type="button" data-tiles-close aria-expanded="true">Klaar</button>
        </div>
      </div>`);
    bar.querySelectorAll('[data-disabled="1"]').forEach((el) => { el.disabled = true; });
    bar.querySelectorAll('[data-selected="1"]').forEach((el) => { el.selected = true; });
  }
  const on = (sel, fn) => bar.querySelectorAll(sel).forEach((el) => { el.onclick = () => fn(el); });
  on("[data-tiles-open]", () => { tilePanelOpen = true; renderTileTools(); });
  on("[data-tiles-close]", () => { tilePanelOpen = false; renderTileTools(); });
  on("[data-tiles-reset]", () => { tileCfg = defaultTileConfig(); saveTiles(); applyTiles(); ctx.showToast("Standaardindeling hersteld.", "ok"); });
  on("[data-tile-up]", (el) => { tileCfg = moveTile(tileCfg, el.dataset.tileUp, -1); saveTiles(); applyTiles(); focusAfter(`[data-tile-up="${el.dataset.tileUp}"]`); });
  on("[data-tile-down]", (el) => { tileCfg = moveTile(tileCfg, el.dataset.tileDown, 1); saveTiles(); applyTiles(); focusAfter(`[data-tile-down="${el.dataset.tileDown}"]`); });
  bar.querySelectorAll("[data-tile-size]").forEach((sel) => {
    sel.onchange = () => { tileCfg = setTileSize(tileCfg, sel.dataset.tileSize, sel.value); saveTiles(); applyTiles(); focusAfter(`[data-tile-size="${sel.dataset.tileSize}"]`); };
  });
}

function focusAfter(sel) {
  const el = document.querySelector(`#tile-tools ${sel}`);
  if (el && !el.disabled) el.focus();
}

export function urgentBadge(task) {
  if (!isUrgentStale(task)) return null;
  const span = document.createElement("span");
  span.className = "badge urgent-stale";
  span.textContent = "Spoed > 24 u";
  span.title = `Spoedtaak ${urgentAgeText(task)}`;
  return span;
}

// ======================= Punt 10: sluitchecklist + plattegrond =======================
let checklists = [];
let closingReady = false;
let closingError = false;
let checks = new Map();
let editingList = null; // { id } ("" = nieuw)
let plans = [];
let plansReady = false;
let plansError = false;
let uploading = false;
let planPick = "";

function locLabel(id) {
  const loc = ctx.allLocations().find((l) => l.id === id);
  return loc ? loc.label : id;
}

function scopeLabel(list) {
  return list.scopeType === "afdeling" ? `Afdeling ${list.scopeId === "sanitair" ? "Sanitair" : "Tegels"}` : locLabel(list.scopeId);
}

export function renderBeheerV4() {
  const root = document.getElementById("v4-beheer-root");
  if (!root || !ctx) return;
  if (root.querySelector("form[data-dirty='1']")) return; // niet wegtekenen tijdens typen
  const { dom } = ctx;
  root.replaceChildren(dom`
    <div class="emp-dash-card" id="closing-card">
      <h3>Sluitchecklist</h3>
      <p class="pin-meta">Per pad of per afdeling een lijst met punten die medewerkers bij het sluiten in ZL afvinken (per dag). Medewerkers met afdeling "Beide" of zonder afdeling zien beide afdelingslijsten.</p>
      ${closingError ? dom`<p class="pin-meta warn">Nog niet beschikbaar: de nieuwe databaseregels staan nog niet live.</p>` : ""}
      ${!closingError && closingReady && !checklists.length ? dom`<p class="empty-state">Nog geen sluitchecklist.</p>` : ""}
      <div class="closing-lists">${checklists.map(listCard)}</div>
      ${editingList ? listForm() : (closingError ? "" : dom`<div class="form-actions"><button type="button" data-cl-add>Nieuwe sluitchecklist</button></div>`)}
    </div>
    <div class="emp-dash-card" id="plans-card">
      <h3>Plattegrond per pad</h3>
      <p class="pin-meta">Upload een foto of afbeelding van de plattegrond. De app verkleint en comprimeert hem op dit toestel (max. ${Math.round(FLOOR_PLAN_MAX_CHARS / 1000)} kB als tekst) en bewaart hem in de database; geen extra kosten. Medewerkers zien hem in ZL bij het pad.</p>
      ${plansError ? dom`<p class="pin-meta warn">Nog niet beschikbaar: de nieuwe databaseregels staan nog niet live.</p>` : planEditor()}
    </div>`);
  const plansList = root.querySelector("[data-plan-list]");
  if (plansList) for (const p of plans) plansList.append(planRow(p));
  root.querySelectorAll('[data-disabled="1"]').forEach((el) => { el.disabled = true; });
  root.querySelectorAll('[data-selected="1"]').forEach((el) => { el.selected = true; });
  root.querySelectorAll('[data-checked="1"]').forEach((el) => { el.checked = true; });
  root.querySelectorAll("textarea[data-initial]").forEach((el) => { el.value = el.getAttribute("data-initial"); el.removeAttribute("data-initial"); });
  bindBeheerV4(root);
}

function todayCheck(list) {
  return checks.get(`${amsterdamDateKey(0)}_${list.id}`) || null;
}

function listCard(list) {
  const { dom } = ctx;
  const sum = checkSummary(list, todayCheck(list), ctx.employeeName);
  const done = sum.filter((s) => s.done).length;
  return dom`<article class="closing-list ${list.active ? "" : "is-inactive"}">
    <div class="closing-head">
      <div>
        <h4>${list.title}</h4>
        <p class="pin-meta">${scopeLabel(list)} · ${list.items.length} ${list.items.length === 1 ? "punt" : "punten"}${list.active ? "" : " · verborgen in ZL"}</p>
      </div>
      <span class="score-pill ${done === sum.length && sum.length ? "score-good" : ""}">Vandaag ${done}/${sum.length}</span>
    </div>
    <ul class="closing-items">
      ${sum.map((s) => dom`<li class="${s.done ? "ok" : ""}">${s.done ? "✓ " : "○ "}${s.text}${s.done ? dom`<span class="pin-meta"> · ${s.by}${s.at && s.at.toDate ? `, ${formatDateTime(s.at.toDate().toISOString())}` : ""}</span>` : ""}</li>`)}
    </ul>
    <div class="form-actions">
      <button type="button" class="secondary" data-cl-edit="${list.id}">Bewerken</button>
      <button type="button" class="secondary" data-cl-toggle="${list.id}">${list.active ? "Verbergen in ZL" : "Tonen in ZL"}</button>
      <button type="button" class="danger" data-cl-del="${list.id}">Verwijderen</button>
    </div>
  </article>`;
}

function listForm() {
  const { dom } = ctx;
  const cur = editingList.id ? checklists.find((l) => l.id === editingList.id) : null;
  const taken = new Set(checklists.map((l) => l.id));
  const pads = ctx.activeLocations().filter((l) => isValidClosingScope("pad", l.id) && (!taken.has(l.id) || (cur && cur.id === l.id)));
  const depts = CLOSING_DEPARTMENTS.filter((d) => !taken.has(d) || (cur && cur.id === d));
  const value = cur ? `${cur.scopeType}:${cur.scopeId}` : "";
  return dom`<form class="closing-form" data-cl-form>
    <h4>${cur ? "Sluitchecklist bewerken" : "Nieuwe sluitchecklist"}</h4>
    <label>Voor
      <select name="scope" data-disabled="${flag(Boolean(cur))}">
        <option value="">Kies pad of afdeling…</option>
        <optgroup label="Afdeling">${depts.map((d) => dom`<option value="${`afdeling:${d}`}" data-selected="${flag(value === `afdeling:${d}`)}">${d === "sanitair" ? "Sanitair" : "Tegels"}</option>`)}</optgroup>
        <optgroup label="Pad">${pads.map((l) => dom`<option value="${`pad:${l.id}`}" data-selected="${flag(value === `pad:${l.id}`)}">${l.label}</option>`)}</optgroup>
      </select>
    </label>
    <label>Titel <input type="text" name="title" maxlength="60" value="${cur ? cur.title : ""}" placeholder="Bijv. Sluiten Sanitair"></label>
    <label>Punten (één per regel, max. 30)
      <textarea name="items" rows="6" maxlength="4000" placeholder="Licht uit&#10;Kassa afgesloten&#10;Deur op slot" data-initial="${cur ? cur.items.map((i) => i.text).join("\n") : ""}"></textarea>
    </label>
    <label class="check-row"><input type="checkbox" name="active" data-checked="${flag(!cur || cur.active)}"> Tonen in ZL</label>
    <p class="form-error hidden" data-cl-error role="alert"></p>
    <div class="form-actions">
      <button type="submit">Opslaan</button>
      <button type="button" class="secondary" data-cl-cancel>Annuleren</button>
    </div>
  </form>`;
}

function planEditor() {
  const { dom } = ctx;
  const withPlan = new Set(plans.map((p) => p.id));
  const locs = ctx.activeLocations();
  return dom`<div>
    <div class="plan-list" data-plan-list></div>
    ${plansReady && !plans.length ? dom`<p class="empty-state">Nog geen plattegronden.</p>` : ""}
    <form class="plan-form" data-plan-form>
      <label>Pad
        <select name="loc">
          <option value="">Kies een pad…</option>
          ${locs.map((l) => dom`<option value="${l.id}" data-selected="${flag(planPick === l.id)}">${l.label}${withPlan.has(l.id) ? " (vervangen)" : ""}</option>`)}
        </select>
      </label>
      <label>Afbeelding <input type="file" name="file" accept="image/*"></label>
      <label>Bijschrift (optioneel) <input type="text" name="caption" maxlength="${FLOOR_PLAN_CAPTION_MAX}"></label>
      <p class="pin-meta" data-plan-status role="status"></p>
      <div class="form-actions"><button type="submit" data-disabled="${flag(uploading)}">${uploading ? "Bezig…" : "Plattegrond opslaan"}</button></div>
    </form>
  </div>`;
}

function planRow(p) {
  const { dom } = ctx;
  const frag = dom`<article class="plan-row">
    <div class="plan-thumb"></div>
    <div class="plan-meta">
      <h4>${locLabel(p.id)}</h4>
      ${p.caption ? dom`<p class="pin-meta">${p.caption}</p>` : ""}
      <p class="pin-meta">${Math.round(p.image.length / 1000)} kB${p.updatedAtMs ? ` · ${formatDateTime(new Date(p.updatedAtMs).toISOString())}` : ""}</p>
      <div class="form-actions">
        <button type="button" class="secondary" data-plan-replace="${p.id}">Vervangen</button>
        <button type="button" class="danger" data-plan-del="${p.id}">Verwijderen</button>
      </div>
    </div>
  </article>`;
  if (isSafePlanDataUrl(p.image)) {
    const img = document.createElement("img");
    img.alt = `Plattegrond ${locLabel(p.id)}`;
    img.loading = "lazy";
    img.src = p.image;
    frag.querySelector(".plan-thumb").append(img);
  }
  return frag;
}

function bindBeheerV4(root) {
  const on = (sel, fn) => root.querySelectorAll(sel).forEach((el) => { el.onclick = (e) => fn(el, e); });
  on("[data-cl-add]", () => { editingList = { id: "" }; renderBeheerV4(); });
  on("[data-cl-edit]", (el) => { editingList = { id: el.dataset.clEdit }; renderBeheerV4(); });
  on("[data-cl-toggle]", async (el) => {
    const l = checklists.find((x) => x.id === el.dataset.clToggle);
    if (l) await saveChecklist(l, { active: !l.active });
  });
  on("[data-cl-del]", async (el) => {
    const l = checklists.find((x) => x.id === el.dataset.clDel);
    if (!l) return;
    const ok = await ctx.confirmAction(`Sluitchecklist "${l.title}" verwijderen? Eerdere afvinkingen blijven bewaard.`, { title: "Sluitchecklist verwijderen", confirmText: "Verwijderen", danger: true });
    if (ok && await ctx.safeWrite(() => deleteDoc(doc(db, "closingChecklists", l.id)))) ctx.showToast("Sluitchecklist verwijderd.", "ok");
  });
  const form = root.querySelector("[data-cl-form]");
  if (form) {
    form.oninput = () => { form.dataset.dirty = "1"; };
    form.querySelector("[data-cl-cancel]").onclick = () => { editingList = null; form.dataset.dirty = ""; renderBeheerV4(); };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const cur = editingList && editingList.id ? checklists.find((l) => l.id === editingList.id) : null;
      const [scopeType, scopeId] = cur ? [cur.scopeType, cur.scopeId] : String(form.elements.scope.value || ":").split(":");
      const res = checklistPayload({
        scopeType, scopeId,
        title: form.elements.title.value,
        items: itemsFromText(form.elements.items.value, cur ? cur.items : []),
        active: form.elements.active.checked,
        order: cur ? cur.order || undefined : checklists.length + 1
      });
      const err = form.querySelector("[data-cl-error]");
      if (res.error) { err.textContent = res.error; err.classList.remove("hidden"); return; }
      if (await ctx.safeWrite(() => setDoc(doc(db, "closingChecklists", scopeId), { ...res.payload, updatedAt: serverTimestamp() }))) {
        editingList = null;
        form.dataset.dirty = "";
        ctx.showToast("Sluitchecklist opgeslagen.", "ok");
        renderBeheerV4();
      }
    };
  }
  on("[data-plan-replace]", (el) => { planPick = el.dataset.planReplace; renderBeheerV4(); const f = root.ownerDocument.querySelector("[data-plan-form] input[type=file]"); if (f) f.focus(); });
  on("[data-plan-del]", async (el) => {
    const id = el.dataset.planDel;
    const ok = await ctx.confirmAction(`Plattegrond van ${locLabel(id)} verwijderen?`, { title: "Plattegrond verwijderen", confirmText: "Verwijderen", danger: true });
    if (!ok) return;
    const next = plansIndex(plans.filter((p) => p.id !== id));
    if (await ctx.safeWrite(async () => {
      const b = writeBatch(db);
      b.delete(doc(db, "floorPlans", id));
      if (ctx.locationsAvailable()) b.update(doc(db, "settings", "locations"), { plans: next, updatedAt: serverTimestamp() });
      await b.commit();
    })) ctx.showToast("Plattegrond verwijderd.", "ok");
  });
  const pf = root.querySelector("[data-plan-form]");
  if (pf) {
    pf.elements.loc.onchange = () => { planPick = pf.elements.loc.value; };
    pf.addEventListener("change", () => { pf.dataset.dirty = "1"; });
    pf.onsubmit = async (e) => {
      e.preventDefault();
      const loc = pf.elements.loc.value;
      const file = pf.elements.file.files && pf.elements.file.files[0];
      const status = pf.querySelector("[data-plan-status]");
      if (uploading) return;
      if (!loc) { status.textContent = "Kies eerst een pad."; return; }
      if (!file || !String(file.type).startsWith("image/")) { status.textContent = "Kies een afbeelding."; return; }
      if (!ctx.locationsAvailable()) { status.textContent = "Maak eerst de locatielijst aan."; return; }
      uploading = true;
      status.textContent = "Afbeelding verkleinen…";
      try {
        const image = await compressPlan(file);
        const caption = pf.elements.caption.value.trim().slice(0, FLOOR_PLAN_CAPTION_MAX);
        const data = { locationId: loc, image, updatedAt: serverTimestamp() };
        if (caption) data.caption = caption;
        const next = { ...plansIndex(plans), [loc]: Date.now() };
        const ok = await ctx.safeWrite(async () => {
          const b = writeBatch(db);
          b.set(doc(db, "floorPlans", loc), data);
          b.update(doc(db, "settings", "locations"), { plans: next, updatedAt: serverTimestamp() });
          await b.commit();
        });
        if (ok) { planPick = ""; ctx.showToast(`Plattegrond opgeslagen (${Math.round(image.length / 1000)} kB).`, "ok"); }
      } catch (err) {
        status.textContent = (err && err.message) || "Afbeelding kon niet worden verwerkt.";
      } finally {
        uploading = false;
        pf.dataset.dirty = "";
        renderBeheerV4();
      }
    };
  }
}

async function saveChecklist(l, patch) {
  const res = checklistPayload({ scopeType: l.scopeType, scopeId: l.scopeId, title: l.title, items: l.items, active: l.active, order: l.order || undefined, ...patch });
  if (res.error) { ctx.showToast(res.error); return false; }
  return ctx.safeWrite(() => setDoc(doc(db, "closingChecklists", l.id), { ...res.payload, updatedAt: serverTimestamp() }));
}

// Comprimeren in de browser: max. 1400 px langste zijde, WebP (anders JPEG), kwaliteit/maat omlaag tot het past.
async function compressPlan(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("Afbeelding kon niet worden gelezen."));
      i.src = url;
    });
    const base = fitSize(img.naturalWidth, img.naturalHeight);
    let step = { quality: 0.82, scale: 1, step: 0 };
    const target = FLOOR_PLAN_MAX_CHARS - 20000; // marge
    while (step) {
      const w = Math.max(1, Math.round(base.width * step.scale));
      const h = Math.max(1, Math.round(base.height * step.scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const c2d = canvas.getContext("2d");
      c2d.fillStyle = "#fff";
      c2d.fillRect(0, 0, w, h);
      c2d.drawImage(img, 0, 0, w, h);
      let out = canvas.toDataURL("image/webp", step.quality);
      if (!out.startsWith("data:image/webp")) out = canvas.toDataURL("image/jpeg", step.quality);
      if (out.length <= target && isSafePlanDataUrl(out)) return out;
      step = nextCompressionStep(step.step);
    }
    throw new Error("De afbeelding blijft te groot. Kies een kleinere of eenvoudigere afbeelding.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

// B3: alle sluitchecks (voor anonimiseren). Zonder regels: lege lijst.
export async function allClosingChecks() {
  try {
    const snap = await getDocs(collection(db, "closingChecks"));
    return snap.docs.map((d) => ({ id: d.id, items: (d.data() || {}).items || {} }));
  } catch {
    return [];
  }
}

// ======================= Punt 13: afdelingscodes + loginLookup =======================
let loginAccess = { sanitair: "", tegels: "" };
let loginReady = false;
let loginError = false;
let lookups = new Map();
let lookupsReady = false;
let lookupMod = null;
let lookupModError = false;
let syncTimer = 0;
let syncing = false;
let lastSync = { entries: 0, duplicates: [], noAccount: 0, error: "" };
let shownCode = null; // { dept, code } direct na aanmaken/vernieuwen
const loginRotated = {};

async function lookupModule() {
  if (lookupMod || lookupModError) return lookupMod;
  try {
    const m = await import("../login-lookup.js?v=36");
    if (typeof m.loginLookupId !== "function") throw new Error("geen loginLookupId");
    lookupMod = m;
  } catch {
    lookupModError = true;
  }
  return lookupMod;
}

export function lookupIdsFor(employeeId) {
  return [...lookups.entries()].filter(([, v]) => v.employeeId === employeeId).map(([id]) => id);
}

export function scheduleLoginSync() {
  if (!ctx || !loginReady || loginError || !lookupsReady) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => { syncLogin(false); }, 1500);
}

async function desiredLookups() {
  const mod = await lookupModule();
  if (!mod) return null;
  const res = computeLoginEntries({
    employees: ctx.getAllEmployees(),
    staffAccounts: ctx.getStaffAccounts(),
    startCodes: ctx.getStartCodes(),
    departmentOf: ctx.departmentOf,
    access: loginAccess,
    normalize: typeof mod.normalizeLoginName === "function" ? mod.normalizeLoginName : undefined
  });
  const desired = new Map();
  for (const e of res.entries) {
    for (const d of e.departments) {
      const id = await mod.loginLookupId(loginAccess[d], e.name);
      if (typeof id === "string" && /^[0-9a-f]{64}$/.test(id)) desired.set(id, { employeeId: e.employeeId, pinVersion: e.pinVersion, loginKey: e.loginKey });
    }
  }
  return { desired, res };
}

async function syncLogin(manual) {
  if (syncing || !ctx) return;
  syncing = true;
  try {
    const out = await desiredLookups();
    if (!out) { lastSync = { ...lastSync, error: "login-lookup.js ontbreekt" }; return; }
    const { writes, deletes } = diffLookups(out.desired, lookups);
    lastSync = { entries: out.desired.size, duplicates: out.res.duplicates, noAccount: out.res.noAccount, noDepartment: out.res.noDepartment, error: "" };
    if (writes.length || deletes.length) {
      const ops = [...writes.map(([id, v]) => ["set", id, v]), ...deletes.map((id) => ["del", id])];
      for (const part of chunk(ops)) {
        const b = writeBatch(db);
        for (const [op, id, v] of part) {
          if (op === "set") b.set(doc(db, "loginLookup", id), { ...v, updatedAt: serverTimestamp() });
          else b.delete(doc(db, "loginLookup", id));
        }
        await b.commit();
      }
    }
    if (manual) ctx.showToast(`Inloglijst bijgewerkt (${writes.length} bijgewerkt, ${deletes.length} verwijderd).`, "ok");
  } catch {
    lastSync = { ...lastSync, error: "bijwerken mislukt" };
    if (manual) ctx.showToast("Inloglijst bijwerken is mislukt.");
  } finally {
    syncing = false;
    renderLoginCard();
  }
}

async function setDepartmentCode(dept) {
  const had = Boolean(loginAccess[dept]);
  const ok = await ctx.confirmAction(had
    ? `Afdelingscode ${LOGIN_DEPARTMENT_LABELS[dept]} vernieuwen? De oude code werkt daarna niet meer op nieuwe toestellen. Wie al is ingelogd, blijft ingelogd.`
    : `Afdelingscode ${LOGIN_DEPARTMENT_LABELS[dept]} aanmaken? Medewerkers van deze afdeling kunnen daarna op een nieuw toestel inloggen met de code, hun naam en hun pincode.`,
  { title: had ? "Code vernieuwen" : "Code aanmaken", confirmText: had ? "Vernieuwen" : "Aanmaken", danger: had });
  if (!ok) return;
  let code = "";
  do { code = generateDepartmentCode((a) => crypto.getRandomValues(a)); } while (LOGIN_DEPARTMENTS.some((d) => loginAccess[d] === code));
  const data = { updatedAt: serverTimestamp() };
  for (const d of LOGIN_DEPARTMENTS) {
    if (d === dept) data[d] = { code, rotatedAt: Timestamp.now() };
    else if (loginAccess[d]) data[d] = { code: loginAccess[d], rotatedAt: loginRotated[d] || Timestamp.now() };
  }
  if (await ctx.safeWrite(() => setDoc(doc(db, "settings", "loginAccess"), data))) {
    shownCode = { dept, code };
    ctx.showToast(`Afdelingscode ${LOGIN_DEPARTMENT_LABELS[dept]} opgeslagen.`, "ok");
  }
}

// V4.2 punt 7: afdelingscodes standaard onleesbaar; alleen getoond na "Toon Afdelingscode" (niet bewaard).
const revealedCodes = new Set();
export function hideDepartmentCodes() {
  if (!revealedCodes.size) return;
  revealedCodes.clear();
  renderLoginCard();
}

export function renderLoginCard() {
  const root = document.getElementById("v4-login-root");
  if (!root || !ctx) return;
  const { dom } = ctx;
  if (loginError) {
    root.replaceChildren(dom`<p class="pin-meta warn">Nog niet beschikbaar: de nieuwe databaseregels staan nog niet live.</p>`);
    return;
  }
  const anyCode = LOGIN_DEPARTMENTS.some((d) => loginAccess[d]);
  root.replaceChildren(dom`<div class="login-card-body">
    <p class="pin-meta">Per afdeling een eigen code. Medewerkers met afdeling "Beide" kunnen met beide codes inloggen; zonder afdeling alleen met een startcode (afdeling instellen op de medewerkerpagina). Op een nieuw toestel typt een medewerker de afdelingscode, de eigen naam en de pincode. Er is nergens een namenlijst te zien. De eerste keer (en na een pincode-reset) blijft de startcode nodig. Deel de code alleen binnen de afdeling; vernieuw hem bij twijfel.</p>
    <div class="login-codes">
      ${LOGIN_DEPARTMENTS.map((d) => dom`<div class="login-code-row">
        <span class="login-code-dept">${LOGIN_DEPARTMENT_LABELS[d]}</span>
        <code class="login-code${loginAccess[d] && !revealedCodes.has(d) ? " login-code--masked" : ""}" data-code-value="${d}" aria-label="${loginAccess[d] && !revealedCodes.has(d) ? `Afdelingscode ${LOGIN_DEPARTMENT_LABELS[d]} verborgen` : ""}">${loginAccess[d] ? (revealedCodes.has(d) ? formatDepartmentCode(loginAccess[d]) : maskCode(formatDepartmentCode(loginAccess[d]))) : "geen code"}</code>
        ${loginAccess[d] ? dom`<button type="button" class="secondary" data-code-toggle="${d}" aria-pressed="${revealedCodes.has(d) ? "true" : "false"}">${revealedCodes.has(d) ? "Verberg Afdelingscode" : "Toon Afdelingscode"}</button>` : ""}
        ${loginAccess[d] ? dom`<button type="button" class="secondary" data-code-copy="${d}">Kopiëren</button>` : ""}
        <button type="button" class="${loginAccess[d] ? "secondary" : ""}" data-code-set="${d}">${loginAccess[d] ? "Vernieuwen" : "Code aanmaken"}</button>
      </div>`)}
    </div>
    ${shownCode ? dom`<p class="pin-meta ok-note" role="status">Nieuwe code ${LOGIN_DEPARTMENT_LABELS[shownCode.dept]} aangemaakt. Tik op Toon Afdelingscode om hem te zien.</p>` : ""}
    ${anyCode ? dom`<p class="pin-meta">${lastSync.error === "login-lookup.js ontbreekt" ? "Het gedeelde bestand login-lookup.js ontbreekt nog; de inloglijst kan niet worden bijgewerkt." : `${lastSync.entries} inlogsleutels actief.${lastSync.noAccount ? ` ${lastSync.noAccount} actieve medewerker(s) hebben nog geen account: eerst een startcode.` : ""}${lastSync.noDepartment ? ` ${lastSync.noDepartment} zonder afdeling (of zonder code voor hun afdeling): die loggen alleen in met de startcode.` : ""}${lastSync.duplicates.length ? ` ${lastSync.duplicates.length} naam/namen komen dubbel voor: pas de naam aan (hernoemen), anders kan die persoon niet met naam inloggen.` : ""}`}</p>
    <div class="form-actions"><button type="button" class="secondary" data-login-sync data-disabled="${flag(syncing)}">Inloglijst nu bijwerken</button></div>` : ""}
  </div>`);
  root.querySelectorAll('[data-disabled="1"]').forEach((el) => { el.disabled = true; });
  root.querySelectorAll("[data-code-set]").forEach((b) => { b.onclick = () => setDepartmentCode(b.dataset.codeSet); });
  // V4.2 punt 7: per code één knop die tonen en verbergen wisselt.
  root.querySelectorAll("[data-code-toggle]").forEach((b) => {
    b.onclick = () => {
      const d = b.dataset.codeToggle;
      if (revealedCodes.has(d)) revealedCodes.delete(d); else revealedCodes.add(d);
      renderLoginCard();
      const again = root.querySelector(`[data-code-toggle="${d}"]`);
      if (again) again.focus();
    };
  });
  root.querySelectorAll("[data-code-copy]").forEach((b) => {
    b.onclick = async () => {
      try { await navigator.clipboard.writeText(formatDepartmentCode(loginAccess[b.dataset.codeCopy])); ctx.showToast("Code gekopieerd.", "ok"); } catch { ctx.showToast("Kopiëren lukt niet op dit toestel."); }
    };
  });
  const s = root.querySelector("[data-login-sync]");
  if (s) s.onclick = () => syncLogin(true);
}

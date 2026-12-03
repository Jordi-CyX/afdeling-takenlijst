// V4.0 (admin v31): pure logica (geen Firebase, geen DOM). Unit-tests: tests/v4-logic.test.mjs.
// Datacontract: /workspace/outputs/zla-v4-data-afspraak.md.

// ---------- Punt 1: dashboardtegels zelf indelen (per apparaat) ----------
export const TILE_STORE_KEY = "zeiklijst-admin-tiles-v4";
export const TILE_SIZES = ["s", "m", "l"];
export const TILE_SIZE_LABELS = { s: "Klein", m: "Normaal", l: "Groot" };
// Ids van de tegels in de standaardvolgorde (zoals in v30).
export const DEFAULT_TILE_ORDER = ["open", "pending", "overdue", "urgent", "audit-tasks", "audit-run"];
export const TILE_LABELS = {
  open: "Openstaande taken",
  pending: "Pending",
  overdue: "Streefdatum",
  urgent: "Spoed open",
  "audit-tasks": "Open audit-taken",
  "audit-run": "Audit"
};

export function defaultTileConfig() {
  return { order: [...DEFAULT_TILE_ORDER], size: {} };
}

// Opgeslagen stand lezen; rommel en onbekende tegels worden genegeerd, nieuwe tegels komen achteraan.
export function parseTileConfig(raw, known = DEFAULT_TILE_ORDER) {
  let obj = null;
  try { obj = JSON.parse(raw || "null"); } catch { obj = null; }
  const cfg = defaultTileConfig();
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return { ...cfg, order: [...known] };
  const order = Array.isArray(obj.order) ? obj.order.filter((id, i, a) => known.includes(id) && a.indexOf(id) === i) : [];
  for (const id of known) if (!order.includes(id)) order.push(id);
  const size = {};
  if (obj.size && typeof obj.size === "object") {
    for (const [id, s] of Object.entries(obj.size)) if (known.includes(id) && TILE_SIZES.includes(s) && s !== "m") size[id] = s;
  }
  return { order, size };
}

export function moveTile(cfg, id, dir) {
  const order = [...cfg.order];
  const i = order.indexOf(id);
  const j = i + (dir < 0 ? -1 : 1);
  if (i < 0 || j < 0 || j >= order.length) return { ...cfg, order };
  [order[i], order[j]] = [order[j], order[i]];
  return { ...cfg, order };
}

export function setTileSize(cfg, id, s) {
  const size = { ...(cfg.size || {}) };
  if (!TILE_SIZES.includes(s) || s === "m") delete size[id];
  else size[id] = s;
  return { ...cfg, size };
}

export function tileSize(cfg, id) {
  return (cfg && cfg.size && cfg.size[id]) || "m";
}

export function isDefaultTileConfig(cfg) {
  return JSON.stringify(cfg.order) === JSON.stringify(DEFAULT_TILE_ORDER) && !Object.keys(cfg.size || {}).length;
}

// ---------- Punt 4: spoedtaak langer dan 24 uur open ----------
export const URGENT_STALE_MS = 24 * 60 * 60 * 1000;

export function taskAgeMs(task, now = Date.now()) {
  const t = Date.parse((task && task.createdAt) || "");
  return Number.isNaN(t) ? 0 : Math.max(0, now - t);
}

export function isUrgentStale(task, now = Date.now()) {
  return Boolean(task && task.urgent && task.status === "open" && taskAgeMs(task, now) > URGENT_STALE_MS);
}

export function urgentAgeText(task, now = Date.now()) {
  const h = Math.floor(taskAgeMs(task, now) / 3600000);
  if (h < 48) return `al ${h} uur open`;
  return `al ${Math.floor(h / 24)} dagen open`;
}

// ---------- Punt 2: bulkacties ----------
export const BULK_ACTIONS = ["finish", "delete", "assign"];

// Welke geselecteerde taken doen mee? Afronden/toewijzen: niet als al afgerond. Verwijderen: alles.
export function bulkEligible(tasks, ids, action) {
  const set = new Set(ids || []);
  const chosen = (tasks || []).filter((t) => set.has(t.id));
  const ok = chosen.filter((t) => (action === "delete" ? true : t.status !== "afgerond"));
  return { ids: ok.map((t) => t.id), skipped: chosen.length - ok.length, missing: set.size - chosen.length };
}

export function bulkConfirmText(action, n, assigneeName = "") {
  const w = n === 1 ? "taak" : "taken";
  if (action === "finish") return `${n} ${w} als afgerond markeren?`;
  if (action === "delete") return `${n} ${w} definitief verwijderen? Dit kan niet ongedaan worden gemaakt.`;
  if (action === "assign") return `${n} ${w} toewijzen aan ${assigneeName || "Allen"}? Een "Opgepakt door" wordt daarbij gewist.`;
  return "";
}

// B1: toewijzen wist altijd de claim (del = deleteField-sentinel van Firestore).
export function assignUpdate(assignee, del) {
  return { assigneeId: assignee.assigneeId, assigneeName: assignee.assigneeName, claimedBy: del, claimedAt: del };
}

// Firestore-batches: max. 500 schrijfacties; wij houden 400 aan.
export function chunk(list, size = 400) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

// ---------- Punt 8 (B3): medewerker verwijderen, naam anonimiseren ----------
export const ANON_NAME = "Oud-medewerker";
export const ANON_ID = "verwijderd";

// Geeft een lijst { col, id, update } (update met veldpaden) voor oude gegevens van deze medewerker.
export function anonymizePlan(employeeId, name, { tasks = [], completions = [], reports = [], audits = [], closingChecks = [] } = {}) {
  const same = (n) => typeof n === "string" && name && n.trim().toLowerCase() === String(name).trim().toLowerCase();
  const out = [];
  for (const t of tasks) {
    const u = {};
    if (t.assigneeId === employeeId || (same(t.assigneeName) && t.assigneeId === employeeId)) u.assigneeName = ANON_NAME;
    if (t.createdByEmployeeId === employeeId && t.createdByName) u.createdByName = ANON_NAME;
    if (t.claimedBy && t.claimedBy.employeeId === employeeId) u["claimedBy.name"] = ANON_NAME;
    if (t.pendingByEmployeeId === employeeId && t.pendingBy) u.pendingBy = ANON_NAME;
    if (Object.keys(u).length) out.push({ col: "tasks", id: t.id, update: u });
  }
  for (const c of completions) if (c.employeeId === employeeId && c.name && c.name !== ANON_NAME) out.push({ col: "taskCompletions", id: c.id, update: { name: ANON_NAME } });
  for (const r of reports) if (r.employeeId === employeeId && r.employeeName && r.employeeName !== ANON_NAME) out.push({ col: "reports", id: r.id, update: { employeeName: ANON_NAME } });
  for (const a of audits) if (same(a.ranBy)) out.push({ col: "audits", id: a.id, update: { ranBy: ANON_NAME } });
  for (const c of closingChecks) {
    const u = {};
    for (const [itemId, v] of Object.entries(c.items || {})) if (v && v.by === employeeId) u[`items.${itemId}.by`] = ANON_ID;
    if (Object.keys(u).length) out.push({ col: "closingChecks", id: c.id, update: u });
  }
  return out;
}

// Resetverzoeken met dezelfde naam (hoofdletterongevoelig).
export function matchingResetRequests(requests, name) {
  const n = String(name || "").trim().toLowerCase();
  return (requests || []).filter((r) => n && String(r.name || "").trim().toLowerCase() === n);
}

// ---------- Punt 3: auditvergelijking per onderdeel ----------
// pcts = [oudste vorige, vorige, deze] (null = geen). Verschil t.o.v. de vorige audit in procentpunten.
export function compareDelta(pcts) {
  const v = pcts || [];
  const cur = v[v.length - 1];
  const prev = v[v.length - 2];
  if (typeof cur !== "number" || typeof prev !== "number") return null;
  return cur - prev;
}

export function deltaText(d) {
  if (d === null || d === undefined) return "–";
  if (d === 0) return "= 0";
  return d > 0 ? `▲ +${d}` : `▼ ${d}`;
}

// ---------- Punt 12: Database-dashboard ----------
export const DATABASE_SECTIONS = ["data", "beheer", "audits", "controle", "workflow"];
export const DATABASE_TILES = [
  { section: "data", label: "Data", sub: "Back-up, Excel, onderhoud" },
  { section: "beheer", label: "Locaties", sub: "Paden, sluitchecklist, plattegrond" },
  { section: "audits", label: "Audits", sub: "Gelopen audits, varianten, vragenlijsten" },
  { section: "controle", label: "Controle", sub: "Pending taken goedkeuren" },
  { section: "workflow", label: "Workflow", sub: "Wie deed wat" }
];

export function sectionParent(section) {
  if (DATABASE_SECTIONS.includes(section)) return "database";
  if (section === "medewerker") return "medewerkers";
  if (section === "dashboard") return null;
  return "dashboard";
}

// Menu-item dat "actief" is voor een sectie (onderdelen van Database tonen Database).
export function menuSectionFor(section) {
  if (DATABASE_SECTIONS.includes(section)) return "database";
  if (section === "medewerker") return "medewerkers";
  return section;
}

// ---------- Punt 10: sluitchecklist ----------
export const CLOSING_DEPARTMENTS = ["sanitair", "tegels"];
export const CLOSING_ITEMS_MAX = 30;
export const CLOSING_TEXT_MAX = 120;
export const CLOSING_TITLE_MAX = 60;

function slug(text, max) {
  return String(text || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, max).replace(/-+$/g, "");
}

export function closingItemId(text, taken = new Set()) {
  const base = slug(text, 40) || "item";
  let id = base;
  let n = 2;
  while (taken.has(id)) {
    const s = `-${n++}`;
    id = base.slice(0, 40 - s.length) + s;
  }
  return id;
}

export function isValidClosingScope(scopeType, scopeId) {
  if (scopeType === "afdeling") return CLOSING_DEPARTMENTS.includes(scopeId);
  if (scopeType === "pad") return /^[a-z0-9-]{1,30}$/.test(String(scopeId || "")) && !CLOSING_DEPARTMENTS.includes(scopeId);
  return false;
}

export function normalizeChecklist(id, data) {
  const d = data || {};
  const items = (Array.isArray(d.items) ? d.items : [])
    .filter((it) => it && typeof it.id === "string" && typeof it.text === "string")
    .map((it) => ({ id: it.id, text: it.text }));
  return {
    id,
    scopeType: d.scopeType === "afdeling" ? "afdeling" : "pad",
    scopeId: typeof d.scopeId === "string" ? d.scopeId : id,
    title: typeof d.title === "string" ? d.title : "",
    items,
    active: d.active !== false,
    order: Number.isFinite(Number(d.order)) ? Number(d.order) : 0
  };
}

// Tekstvak (één item per regel) → items met stabiele ids (bestaande teksten houden hun id).
export function itemsFromText(text, previous = []) {
  const lines = String(text || "").split("\n").map((l) => l.trim()).filter(Boolean);
  const taken = new Set();
  const byText = new Map((previous || []).map((it) => [it.text.trim().toLowerCase(), it.id]));
  const items = [];
  for (const line of lines) {
    const t = line.slice(0, CLOSING_TEXT_MAX);
    const keep = byText.get(t.toLowerCase());
    const id = keep && !taken.has(keep) ? keep : closingItemId(t, taken);
    taken.add(id);
    items.push({ id, text: t });
  }
  return items;
}

// Firestore-payload zonder updatedAt; { error } bij ongeldige invoer.
export function checklistPayload({ scopeType, scopeId, title, items, active = true, order }) {
  if (!isValidClosingScope(scopeType, scopeId)) return { error: "Kies een pad of afdeling." };
  const t = String(title || "").trim().slice(0, CLOSING_TITLE_MAX);
  if (!t) return { error: "Vul een titel in." };
  const list = (items || []).filter((it) => it && it.text && String(it.text).trim());
  if (!list.length) return { error: "Voeg minstens één punt toe." };
  if (list.length > CLOSING_ITEMS_MAX) return { error: `Maximaal ${CLOSING_ITEMS_MAX} punten per checklist.` };
  const ids = list.map((it) => it.id);
  if (new Set(ids).size !== ids.length || ids.some((id) => !/^[A-Za-z0-9_-]{1,40}$/.test(id))) return { error: "Ongeldige of dubbele punten." };
  const payload = { scopeType, scopeId, title: t, items: list.map((it) => ({ id: it.id, text: String(it.text).trim().slice(0, CLOSING_TEXT_MAX) })), itemIds: ids, active: active !== false };
  if (Number.isInteger(order)) payload.order = order;
  return { payload };
}

// Overzicht per dag: welke punten afgevinkt, door wie (employeeId → naam via lookup).
export function checkSummary(list, checkDoc, nameOf = (id) => id) {
  const items = (checkDoc && checkDoc.items) || {};
  return list.items.map((it) => {
    const v = items[it.id];
    return { id: it.id, text: it.text, done: Boolean(v), by: v ? nameOf(v.by) : "", at: v && v.at ? v.at : null };
  });
}

// ---------- Punt 10: plattegrond ----------
export const FLOOR_PLAN_MAX_CHARS = 600000;
export const FLOOR_PLAN_MAX_EDGE = 1400;
export const FLOOR_PLAN_CAPTION_MAX = 120;

export function isSafePlanDataUrl(url) {
  return typeof url === "string" && url.length <= FLOOR_PLAN_MAX_CHARS && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(url);
}

// Doelafmeting: langste zijde max. FLOOR_PLAN_MAX_EDGE, verhouding gelijk.
export function fitSize(w, h, maxEdge = FLOOR_PLAN_MAX_EDGE) {
  const W = Math.max(1, Math.round(w || 1));
  const H = Math.max(1, Math.round(h || 1));
  const s = Math.min(1, maxEdge / Math.max(W, H));
  return { width: Math.max(1, Math.round(W * s)), height: Math.max(1, Math.round(H * s)) };
}

// Volgende poging bij te groot: eerst kwaliteit omlaag, dan kleiner. null = opgeven.
export function nextCompressionStep(step) {
  const q = [0.82, 0.72, 0.62, 0.52];
  const scales = [1, 0.8, 0.64, 0.5];
  const i = step + 1;
  if (i >= q.length * scales.length) return null;
  return { quality: q[i % q.length], scale: scales[Math.floor(i / q.length)], step: i };
}

// settings/locations.plans = { locationId: updatedAt in ms }.
export function plansIndex(planDocs) {
  const out = {};
  for (const p of planDocs || []) if (p && /^[a-z0-9-]{1,30}$/.test(p.id)) out[p.id] = Number(p.updatedAtMs) || 1;
  return out;
}

export function samePlans(a, b) {
  const ka = Object.keys(a || {}).sort();
  const kb = Object.keys(b || {}).sort();
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && Number(a[k]) === Number(b[k]));
}

// ---------- Punt 13: inloggen met afdelingscode + naam + pincode ----------
export const LOGIN_DEPARTMENTS = ["sanitair", "tegels"];
export const LOGIN_DEPARTMENT_LABELS = { sanitair: "Sanitair", tegels: "Tegels" };
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function generateDepartmentCode(randomValues) {
  const bytes = randomValues(new Uint8Array(8));
  let out = "";
  for (const b of bytes) out += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return out;
}

export function isDepartmentCode(code) {
  return /^[A-HJKMNP-Z2-9]{8}$/.test(String(code || ""));
}

export function formatDepartmentCode(code) {
  const c = String(code || "");
  return c.length === 8 ? `${c.slice(0, 4)}-${c.slice(4)}` : c;
}

// settings/loginAccess → { sanitair: "CODE"|"", tegels: "CODE"|"" }.
export function normalizeLoginAccess(data) {
  const out = {};
  for (const d of LOGIN_DEPARTMENTS) {
    const e = data && data[d];
    out[d] = e && isDepartmentCode(e.code) ? e.code : "";
  }
  return out;
}

// Welke afdelingscodes horen bij een medewerker (afspraak ZL 10:45): sanitair/tegels → die afdeling;
// "beide" → beide codes; geen afdeling → geen item (alleen inloggen met startcode).
export function departmentsForEmployee(department) {
  if (LOGIN_DEPARTMENTS.includes(department)) return [department];
  if (department === "beide") return [...LOGIN_DEPARTMENTS];
  return [];
}

// Zelfde normalisatie als login-lookup.js van ZL (alleen als terugval; v4.js geeft die van ZL mee).
export function normalizeLoginName(name) {
  return String(name || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

const LOGIN_KEY_RE = /^[a-hjkmnp-z2-9]{10}$/;
const START_CODE_RE = /^[A-HJKMNP-Z2-9]{10}$/;

function millis(v) {
  if (!v) return 0;
  if (typeof v.toMillis === "function") return v.toMillis();
  if (v instanceof Date) return v.getTime();
  const n = Date.parse(v);
  return Number.isNaN(n) ? 0 : n;
}

// Per actieve medewerker: het account bij de huidige pinVersion (meest recent gebruikte startcode).
// Uitvoer: entries [{ employeeId, name, pinVersion, loginKey, departments }] en duplicates (genormaliseerde namen).
export function computeLoginEntries({ employees = [], staffAccounts = [], startCodes = [], departmentOf = () => "", access = {}, normalize = normalizeLoginName }) {
  const codesOn = LOGIN_DEPARTMENTS.filter((d) => isDepartmentCode(access[d]));
  const usedAt = new Map(startCodes.map((c) => [c.id, millis(c.usedAt)]));
  const active = employees.filter((e) => e && e.active !== false && e.id && e.name);
  const counts = new Map();
  for (const e of active) {
    const k = normalize(e.name);
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const duplicates = [...counts.entries()].filter(([, n]) => n > 1).map(([k]) => k);
  const entries = [];
  let noAccount = 0;
  let noDepartment = 0;
  for (const e of active) {
    if (counts.get(normalize(e.name)) > 1) continue;
    const pv = Number(e.pinVersion) || 0;
    const accounts = staffAccounts
      .filter((a) => a.employeeId === e.id && (Number(a.pinVersion) || 0) === pv && START_CODE_RE.test(a.startCode || ""))
      .sort((a, b) => (usedAt.get(b.startCode) || 0) - (usedAt.get(a.startCode) || 0) || String(a.startCode).localeCompare(String(b.startCode)));
    if (!accounts.length) { noAccount += 1; continue; }
    const loginKey = accounts[0].startCode.toLowerCase();
    if (!LOGIN_KEY_RE.test(loginKey)) { noAccount += 1; continue; }
    const departments = departmentsForEmployee(departmentOf(e.id)).filter((d) => codesOn.includes(d));
    if (!departments.length) { noDepartment += 1; continue; }
    entries.push({ employeeId: e.id, name: e.name, pinVersion: pv, loginKey, departments });
  }
  return { entries, duplicates, noAccount, noDepartment };
}

// desired: Map(id → {employeeId, pinVersion, loginKey}); existing: Map(id → zelfde vorm).
export function diffLookups(desired, existing) {
  const writes = [];
  const deletes = [];
  for (const [id, v] of desired) {
    const cur = existing.get(id);
    if (!cur || cur.employeeId !== v.employeeId || Number(cur.pinVersion) !== Number(v.pinVersion) || cur.loginKey !== v.loginKey) writes.push([id, v]);
  }
  for (const id of existing.keys()) if (!desired.has(id)) deletes.push(id);
  return { writes, deletes };
}


// ---------- Punt 14: goedkeuren verwijdert de taak ----------
// Foto's van een taak staan in tasks/{id}.photos (data-URL's, max. 4). Geen aparte collectie,
// geen Storage. reports.photo hoort bij meldingen en blijft staan. Foto's op het recurring-sjabloon blijven staan.
export const APPROVE_CONFIRM = "Goedkeuren verwijdert de taak definitief";

export function approveConfirmText(n = 1) {
  const c = Number(n) || 0;
  if (c <= 1) return "Goedkeuren verwijdert de taak definitief.";
  return `Goedkeuren verwijdert ${c} taken definitief.`;
}

// Alleen pending taken komen voor goedkeuren in aanmerking.
export function approveEligible(tasks, ids) {
  const set = new Set(ids || []);
  const chosen = (tasks || []).filter((t) => set.has(t.id));
  const ok = chosen.filter((t) => t.status === "pending");
  return { ids: ok.map((t) => t.id), skipped: chosen.length - ok.length, missing: set.size - chosen.length };
}

export function maxGeneratedDate(...vals) {
  const ok = vals.filter((v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v));
  return ok.length ? ok.sort()[ok.length - 1] : "";
}

export async function filterExistingIds(ids, getExists, cache = new Map()) {
  const out = [];
  const seen = new Set();
  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    if (cache.has(id)) {
      if (cache.get(id)) out.push(id);
      continue;
    }
    const exists = Boolean(await getExists(id));
    cache.set(id, exists);
    if (exists) out.push(id);
  }
  return out;
}

export function periodTaskId(templateId, date) {
  return `${templateId}_${date}`;
}

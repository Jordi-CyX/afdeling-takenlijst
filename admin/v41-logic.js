// V4.1 (ZLA, admin v35): pure functies zonder Firebase (tests/v41-logic.test.mjs).
// Datamodel: /workspace/outputs/zla-v4-1-data-afspraak.md

// ---------- Punt 2: toewijzen weg ----------
export const ASSIGNEE_FIELDS = ["assigneeId", "assigneeName", "assignee"];
export function hasAssignee(d) {
  return Boolean(d) && ASSIGNEE_FIELDS.some((k) => k in d);
}
// Update die alle assignee-velden wist (del = deleteField-sentinel), of null als er niets te wissen is.
export function assigneeCleanup(d, del) {
  if (!hasAssignee(d)) return null;
  const u = {};
  for (const k of ASSIGNEE_FIELDS) if (k in d) u[k] = del;
  return u;
}
export function withoutAssignee(d) {
  const out = { ...(d || {}) };
  for (const k of ASSIGNEE_FIELDS) delete out[k];
  return out;
}

// ---------- Punt 1: statistieken alleen als totaal ----------
export function workflowTotals(tasks) {
  let open = 0;
  let pending = 0;
  for (const t of tasks || []) {
    if (t.status === "open") open += 1;
    else if (t.status === "pending") pending += 1;
  }
  return { open, pending };
}

// ---------- Punt 3: onderhoudstimer ----------
export const MAINT_DURATIONS = [15, 30, 60, 120, 240, 480]; // minuten
export const MAINT_DEFAULT = 30;
export const MAINT_EXTEND = [15, 30, 60];
export const MAINT_WARN_MS = 2 * 60 * 1000;
export const MAINT_MAX_MS = 7 * 24 * 60 * 60 * 1000;
const MIN = 60 * 1000;
export function ceilMinute(ms) {
  return Math.ceil(ms / MIN) * MIN;
}
export function durationLabel(min) {
  return min < 60 ? `${min} min` : `${min / 60} uur`;
}
export function maintenanceEnd(nowMs, minutes) {
  return ceilMinute(nowMs + minutes * MIN);
}
export function extendEnd(endMs, nowMs, minutes) {
  const base = Number.isFinite(endMs) && endMs > nowMs ? endMs : nowMs;
  return Math.min(ceilMinute(base + minutes * MIN), Math.floor((nowMs + MAINT_MAX_MS) / MIN) * MIN);
}
export function endMsOf(v) {
  if (v == null) return null;
  let ms = NaN;
  if (typeof v === "number") ms = v;
  else if (typeof v === "string") ms = Date.parse(v);
  else if (v instanceof Date) ms = v.getTime();
  else if (typeof v.toMillis === "function") ms = v.toMillis();
  else if (typeof v.seconds === "number") ms = v.seconds * 1000;
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}
// { on, endMs, remainingMs, expired, warn }. expired = doc staat nog aan, maar de eindtijd is voorbij.
export function maintenanceState(data, nowMs = Date.now()) {
  const enabled = Boolean(data && data.enabled === true);
  const endMs = enabled ? endMsOf(data.endsAt) : null;
  const expired = enabled && endMs != null && nowMs >= endMs;
  const on = enabled && !expired;
  const remainingMs = on && endMs != null ? endMs - nowMs : null;
  return { on, endMs, remainingMs, expired, warn: remainingMs != null && remainingMs <= MAINT_WARN_MS };
}
export function formatCountdown(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}
export function amsClock(ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("nl-NL", { timeZone: "Europe/Amsterdam", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return `${p.hour}:${p.minute}`;
}

// ---------- Punt 4: ongebruikte locatie verwijderen ----------
export const PROTECTED_LOCATION = "overig";
export function canOfferDelete(items, id) {
  if (id === PROTECTED_LOCATION) return { ok: false, reason: "Overig kan niet worden verwijderd." };
  if ((items || []).length <= 1) return { ok: false, reason: "De laatste locatie kan niet worden verwijderd." };
  return { ok: true, reason: "" };
}
function mentions(value, id, depth = 0) {
  if (value == null || depth > 8) return false;
  if (Array.isArray(value)) return value.some((v) => mentions(v, id, depth + 1));
  if (typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if ((k === "locationId" || k === "scopeId") && v === id) return true;
      if (mentions(v, id, depth + 1)) return true;
    }
  }
  return false;
}
// refs = { tasks, recurring, audits, variants, configs, checklists, closingChecks } als lijsten van {id, data}.
export function locationReferences(id, refs = {}) {
  const out = [];
  const count = (key, label) => {
    const n = (refs[key] || []).filter((d) => (key === "checklists" ? d.id === id : false) || mentions(d.data, id)).length;
    if (n) out.push(`${n} ${label}`);
  };
  count("tasks", "taak/taken");
  count("recurring", "herhaling(en)");
  count("audits", "audit(s)");
  count("variants", "auditvariant(en)");
  count("configs", "vragenlijst(en)");
  count("checklists", "sluitchecklist");
  count("closingChecks", "sluitcheck-dag(en)");
  return out;
}
// Nieuwe items/departments/plans zonder het pad. labels rekent saveLocations zelf opnieuw uit.
export function locationsWithout(items, plans, id) {
  const nextItems = (items || []).filter((it) => it.id !== id);
  const nextPlans = plans && typeof plans === "object" ? Object.fromEntries(Object.entries(plans).filter(([k]) => k !== id)) : null;
  return { items: nextItems, plans: nextPlans };
}

// ---------- Punt 5: ruwe back-up zonder geheimen ----------
export const BACKUP_SKIP = new Set(["startCodes", "loginLookup", "nameIndex"]);
// null = niet opnemen; anders de (gekopieerde) data zonder geheime velden.
export function sanitizeBackupDoc(collection, id, data) {
  if (BACKUP_SKIP.has(collection)) return null;
  if (collection === "settings" && id === "loginAccess") return null;
  const out = { ...(data || {}) };
  if (collection === "staffAccounts") delete out.startCode;
  return out;
}

// ---------- Punt 6: anonimiseren na 90 dagen ----------
export const RETENTION_DAYS = 90;
export const ANON_LABEL = "Anoniem";
export const ANON_BY = "anoniem";
export const RETENTION_RUN_KEY = "zeiklijst-admin-anon-run";
export const RETENTION_RUN_EVERY_MS = 12 * 60 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
export function retentionCutoffMs(nowMs = Date.now()) {
  return nowMs - RETENTION_DAYS * DAY;
}
function amsDateKey(ms) {
  return new Date(ms + 3600000).toISOString().slice(0, 10);
}
// Ops: { col, id, update, kinds } met sentinels uit s = { del, ts }. Invoer: lijsten met ruwe velden (tijden als ms,
// ISO-string of Timestamp). V4.2 (admin v36): ook claims (opgepakt door), createdByName (aangemaakt door) en audit ranBy.
// Per taak één update (pending-naam, claim en aanmaker samen), zodat een batch elk doc maar één keer raakt.
export const ANON_CLAIM_ID = "anoniem";
export function retentionPlan({ completions = [], tasks = [], reports = [], closingChecks = [], audits = [] } = {}, nowMs = Date.now(), s = { del: null, ts: null }) {
  const cut = retentionCutoffMs(nowMs);
  const old = (v) => { const ms = endMsOf(v); return ms != null && ms < cut; };
  const out = [];
  for (const c of completions) {
    if (!c || !old(c.at)) continue;
    const named = typeof c.employeeId === "string" && c.employeeId !== "";
    if (!named && (c.name === ANON_LABEL || c.name === "Beheerder" || !c.name)) continue;
    if (!named && !("employeeId" in c) && c.name === ANON_LABEL) continue;
    out.push({ col: "taskCompletions", id: c.id, update: { name: ANON_LABEL, employeeId: s.del, anonymizedAt: s.ts }, kinds: ["afvinking"] });
  }
  for (const t of tasks) {
    if (!t || !t.id) continue;
    const u = {};
    const kinds = [];
    if (old(t.pendingAt) && ((t.pendingBy && t.pendingBy !== ANON_LABEL) || t.pendingByEmployeeId)) {
      u.pendingBy = ANON_LABEL;
      u.pendingByEmployeeId = s.del;
      kinds.push("pending");
    }
    const cb = t.claimedBy && typeof t.claimedBy === "object" ? t.claimedBy : null;
    if (cb && old(t.claimedAt) && !(cb.employeeId === ANON_CLAIM_ID && cb.name === ANON_LABEL)) {
      if (t.status === "open") {
        // Een claim van > 90 dagen op een open taak is verlopen: vrijgeven (dan kan een ander hem oppakken).
        u.claimedBy = s.del;
        u.claimedAt = s.del;
      } else {
        u.claimedBy = { employeeId: ANON_CLAIM_ID, name: ANON_LABEL };
      }
      kinds.push("claim");
    }
    if (old(t.createdAt) && ((t.createdByName && t.createdByName !== ANON_LABEL) || t.createdByEmployeeId)) {
      u.createdByName = ANON_LABEL;
      if (t.createdByEmployeeId) u.createdByEmployeeId = "";
      kinds.push("aangemaakt");
    }
    if (kinds.length) out.push({ col: "tasks", id: t.id, update: u, kinds });
  }
  for (const r of reports) {
    if (!r || r.status !== "opgelost") continue;
    if (!old(r.resolvedAt != null ? r.resolvedAt : r.createdAt)) continue;
    if (r.employeeName === ANON_LABEL && !r.employeeId && !r.device) continue;
    out.push({ col: "reports", id: r.id, update: { employeeName: ANON_LABEL, employeeId: s.del, device: s.del, anonymizedAt: s.ts }, kinds: ["melding"] });
  }
  const cutKey = amsDateKey(cut);
  for (const c of closingChecks) {
    if (!c || typeof c.date !== "string" || c.date >= cutKey) continue;
    const u = {};
    for (const [itemId, v] of Object.entries(c.items || {})) if (v && v.by && v.by !== ANON_BY) u[`items.${itemId}.by`] = ANON_BY;
    if (Object.keys(u).length) out.push({ col: "closingChecks", id: c.id, update: { ...u, updatedAt: s.ts }, kinds: ["sluitcheck"] });
  }
  for (const a of audits) {
    if (!a || !a.id || typeof a.ranBy !== "string" || !a.ranBy.trim() || a.ranBy === ANON_LABEL) continue;
    const when = a.completedAt != null ? a.completedAt : (a.startedAt != null ? a.startedAt : (typeof a.auditDate === "string" ? `${a.auditDate}T12:00:00Z` : null));
    if (!old(when)) continue;
    // De regels (isValidAudit) eisen updatedAt == request.time bij elke schrijfactie.
    out.push({ col: "audits", id: a.id, update: { ranBy: ANON_LABEL, updatedAt: s.ts }, kinds: ["audit"] });
  }
  return out;
}
export function retentionSummary(plan) {
  const k = (kind) => plan.filter((p) => (p.kinds || []).includes(kind)).length;
  return {
    afvinkingen: k("afvinking"), oudePending: k("pending"), meldingen: k("melding"), sluitchecks: k("sluitcheck"),
    claims: k("claim"), aangemaaktDoor: k("aangemaakt"), audits: k("audit"), totaal: plan.length
  };
}
export function retentionDue(lastRunMs, nowMs = Date.now()) {
  return !Number.isFinite(lastRunMs) || nowMs - lastRunMs >= RETENTION_RUN_EVERY_MS;
}

// ---------- Punt 8: herinnering Auth-account ----------
export const AUTH_REMINDER_KEY = "zeiklijst-admin-auth-cleanup";
export function authSearchTerm(employeeId) {
  return `emp-${employeeId}-`;
}
export function addAuthReminder(list, employeeId, atIso) {
  const l = Array.isArray(list) ? list.filter((x) => x && x.id !== employeeId) : [];
  return [...l, { id: employeeId, at: atIso }];
}
export function removeAuthReminder(list, employeeId) {
  return (Array.isArray(list) ? list : []).filter((x) => x && x.id !== employeeId);
}

// V3A (ZLA, admin v28; v4.1 admin v35: onderhoudstimer met endsAt): onderhoudsknop (settings/maintenance) en "Ik pak deze op" tonen/weghalen. Renderen alleen via ctx.dom (geen HTML uit data).
// Datamodel: /workspace/outputs/zla-v3a-data-afspraak.md
import {
  onSnapshot,
  doc,
  setDoc,
  updateDoc,
  serverTimestamp,
  deleteField,
  Timestamp
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";
import { db, formatDateTime } from "../shared.js";
import { cleanMaintenanceMessage, MAINTENANCE_MAX, displayName } from "./v3a-logic.js?v=36";
import {
  MAINT_DURATIONS, MAINT_DEFAULT, MAINT_EXTEND, durationLabel, maintenanceEnd, extendEnd, endMsOf,
  maintenanceState, formatCountdown, amsClock
} from "./v41-logic.js?v=36";

let ctx = null;
let maintenance = null; // { enabled, message, updatedAt, endMs } of null
let maintenanceReady = false;
let maintenanceDirty = false;
let maintTick = 0;
let warnedFor = 0; // eindtijd (ms) waarvoor de 2-minutenmelding al is getoond
let expiring = false;
const noop = () => {};

const tsIso = (v) => (v && typeof v.toDate === "function" ? v.toDate().toISOString() : (typeof v === "string" ? v : ""));

export function initV3a(context) {
  ctx = context;
}

export function startV3aListeners() {
  onSnapshot(doc(db, "settings", "maintenance"), (snap) => {
    const d = snap.exists() ? snap.data() : null;
    maintenance = d ? { enabled: d.enabled === true, message: typeof d.message === "string" ? d.message : "", updatedAt: tsIso(d.updatedAt), endMs: endMsOf(d.endsAt) } : null;
    maintenanceReady = true;
    renderMaintenanceCard();
    tickMaintenance();
  }, noop);
  if (!maintTick) maintTick = setInterval(tickMaintenance, 1000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") tickMaintenance(); });
}

export function isV3aBusy() {
  return maintenanceDirty;
}

function maintData() {
  return maintenance ? { enabled: maintenance.enabled, endsAt: maintenance.endMs } : null;
}

// ---------- V4.1 punt 3: aftelklok (balk bovenaan elk scherm) ----------
function ensureBar() {
  let bar = document.getElementById("maint-bar");
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "maint-bar";
    bar.className = "maint-bar hidden";
    bar.setAttribute("role", "status");
    bar.setAttribute("aria-live", "polite");
    const main = document.getElementById("admin-app");
    if (main && main.parentNode) main.parentNode.insertBefore(bar, main);
    else document.body.prepend(bar);
  }
  return bar;
}

function tickMaintenance() {
  if (!ctx || !maintenanceReady) return;
  const now = Date.now();
  const st = maintenanceState(maintData(), now);
  const bar = ensureBar();
  const loggedIn = !document.getElementById("admin-app") || !document.getElementById("admin-app").classList.contains("hidden");
  if (st.expired) {
    // Eindtijd voorbij: ZL zet onderhoud zelf uit; ZLA ruimt het doc eenmalig op.
    bar.classList.add("hidden");
    if (!expiring && loggedIn) {
      expiring = true;
      const payload = { enabled: false, updatedAt: serverTimestamp() };
      if (maintenance.message) payload.message = maintenance.message;
      setDoc(doc(db, "settings", "maintenance"), payload).then(() => {
        ctx.showToast(`Onderhoud is automatisch gestopt (eindtijd ${amsClock(st.endMs)}).`, "ok");
      }).catch(noop).finally(() => { expiring = false; });
    }
    updateCountdowns(st);
    return;
  }
  if (!st.on || !loggedIn) {
    bar.classList.add("hidden");
    bar.replaceChildren();
    updateCountdowns(st);
    return;
  }
  bar.classList.remove("hidden");
  bar.classList.toggle("maint-bar--warn", st.warn);
  const text = st.endMs == null
    ? "Onderhoud staat aan (zonder eindtijd)"
    : `Onderhoud aan · nog ${formatCountdown(st.remainingMs)} · terug om ${amsClock(st.endMs)}`;
  if (!bar.querySelector("[data-maint-bar-text]")) {
    bar.replaceChildren(ctx.dom`<span data-maint-bar-text></span>
      <span class="maint-bar-actions">
        ${MAINT_EXTEND.map((m) => ctx.dom`<button type="button" class="secondary" data-maint-extend="${String(m)}">+${durationLabel(m)}</button>`)}
        <button type="button" class="danger" data-maint-bar-off>Uitzetten</button>
      </span>`);
    bar.querySelectorAll("[data-maint-extend]").forEach((btn) => { btn.onclick = () => extendMaintenance(Number(btn.dataset.maintExtend)); });
    bar.querySelector("[data-maint-bar-off]").onclick = () => saveMaintenance(false, maintenance ? maintenance.message : "");
  }
  bar.querySelector("[data-maint-bar-text]").textContent = text;
  if (st.warn && st.endMs && warnedFor !== st.endMs) {
    warnedFor = st.endMs;
    ctx.showToast(`Onderhoud stopt over ${Math.max(1, Math.ceil(st.remainingMs / 60000))} minuten (om ${amsClock(st.endMs)}). Verlengen kan met de knoppen bovenaan.`);
    try { if (navigator.vibrate) navigator.vibrate(200); } catch { /* ignore */ }
  }
  updateCountdowns(st);
}

function updateCountdowns(st) {
  const el = document.querySelector("[data-maint-countdown]");
  if (!el) return;
  el.textContent = st.on && st.endMs != null ? `Nog ${formatCountdown(st.remainingMs)} · medewerkers zien "Terug om ${amsClock(st.endMs)}"` : "";
}

// ---------- Onderhoud (settings/maintenance) ----------
export function renderMaintenanceCard() {
  const root = document.getElementById("maintenance-card");
  if (!root || !ctx) return;
  const { dom } = ctx;
  if (!maintenanceReady) {
    root.replaceChildren(dom`<h3>Onderhoudsscherm medewerkers-app</h3><p class="pin-meta">Laden…</p>`);
    return;
  }
  if (maintenanceDirty && root.querySelector("[data-maint-text]")) return; // niet onder de typende gebruiker wegrenderen
  const st = maintenanceState(maintData());
  const on = st.on;
  root.replaceChildren(dom`
    <h3>Onderhoudsscherm medewerkers-app</h3>
    <p class="${on ? "maintenance-on" : "pin-meta"}">${on ? (st.endMs != null ? `AAN tot ${amsClock(st.endMs)}: medewerkers zien nu het onderhoudsscherm.` : "AAN: medewerkers zien nu het onderhoudsscherm.") : "Uit: de medewerkers-app werkt normaal."}</p>
    <p class="pin-meta maint-countdown" data-maint-countdown></p>
    ${maintenance && maintenance.updatedAt ? dom`<p class="pin-meta">Laatst gewijzigd ${formatDateTime(maintenance.updatedAt)}</p>` : ""}
    <label>
      Tekst voor medewerkers (optioneel, max. ${String(MAINTENANCE_MAX)} tekens)
      <textarea rows="2" maxlength="${String(MAINTENANCE_MAX)}" data-maint-text data-no-dirty placeholder="bijv. We werken de app bij."></textarea>
    </label>
    ${on ? "" : dom`<label>Duur
      <select data-maint-duration aria-label="Duur van het onderhoud">
        ${MAINT_DURATIONS.map((m) => dom`<option value="${String(m)}" data-selected="${m === MAINT_DEFAULT ? "1" : ""}">${durationLabel(m)}</option>`)}
      </select>
    </label>
    <p class="pin-meta">Na de gekozen duur gaat onderhoud vanzelf uit, ook als deze app dicht is. Medewerkers zien "Terug om HH:MM".</p>`}
    <div class="form-actions">
      <button type="button" class="${on ? "" : "danger"}" data-maint-toggle>${on ? "Onderhoudsscherm uitzetten" : "Onderhoudsscherm aanzetten"}</button>
      ${on ? MAINT_EXTEND.map((m) => dom`<button type="button" class="secondary" data-maint-card-extend="${String(m)}">Verlengen +${durationLabel(m)}</button>`) : ""}
      ${on ? dom`<button type="button" class="secondary" data-maint-save>Alleen tekst bijwerken</button>` : ""}
    </div>`);
  root.querySelectorAll("[data-selected]").forEach((o) => { o.selected = o.dataset.selected === "1"; });
  const text = root.querySelector("[data-maint-text]");
  text.value = maintenance ? maintenance.message : "";
  text.oninput = () => { maintenanceDirty = true; };
  const dur = root.querySelector("[data-maint-duration]");
  root.querySelector("[data-maint-toggle]").onclick = () => saveMaintenance(!on, text.value, { minutes: dur ? Number(dur.value) : MAINT_DEFAULT });
  root.querySelectorAll("[data-maint-card-extend]").forEach((btn) => { btn.onclick = () => extendMaintenance(Number(btn.dataset.maintCardExtend)); });
  const saveBtn = root.querySelector("[data-maint-save]");
  if (saveBtn) saveBtn.onclick = () => saveMaintenance(true, text.value, { textOnly: true });
  updateCountdowns(st);
}

async function extendMaintenance(minutes) {
  if (!maintenance || !maintenanceState(maintData()).on) return;
  const endMs = extendEnd(maintenance.endMs, Date.now(), minutes);
  const payload = { enabled: true, endsAt: Timestamp.fromMillis(endMs), updatedAt: serverTimestamp() };
  if (maintenance.message) payload.message = maintenance.message;
  const done = await ctx.safeWrite(() => setDoc(doc(db, "settings", "maintenance"), payload));
  if (done) {
    warnedFor = 0;
    ctx.showToast(`Onderhoud verlengd tot ${amsClock(endMs)}.`, "ok");
  }
}

async function saveMaintenance(enabled, rawText, { textOnly = false, minutes = MAINT_DEFAULT } = {}) {
  const message = cleanMaintenanceMessage(rawText);
  const endMs = enabled && !textOnly ? maintenanceEnd(Date.now(), minutes) : null;
  if (!textOnly) {
    const ok = await ctx.confirmAction(
      enabled
        ? `Onderhoudsscherm AANzetten voor ${durationLabel(minutes)} (tot ${amsClock(endMs)})? Alle medewerkers zien direct het onderhoudsscherm met "Terug om ${amsClock(endMs)}". Daarna gaat het vanzelf uit.`
        : "Onderhoudsscherm UITzetten? De medewerkers-app werkt dan direct weer normaal.",
      { title: enabled ? "Onderhoud aan" : "Onderhoud uit", confirmText: enabled ? "Aanzetten" : "Uitzetten", danger: enabled }
    );
    if (!ok) return;
  }
  const payload = { enabled, updatedAt: serverTimestamp() };
  if (message) payload.message = message;
  if (enabled && !textOnly) payload.endsAt = Timestamp.fromMillis(maintenanceEnd(Date.now(), minutes));
  // Alleen tekst: de bestaande eindtijd blijft (en mag niet verstreken zijn).
  if (textOnly && maintenance && maintenance.endMs) {
    if (maintenance.endMs <= Date.now()) { ctx.showToast("De eindtijd is al voorbij."); return; }
    payload.endsAt = Timestamp.fromMillis(maintenance.endMs);
  }
  const done = await ctx.safeWrite(() => setDoc(doc(db, "settings", "maintenance"), payload));
  if (done) {
    maintenanceDirty = false;
    warnedFor = 0;
    ctx.showToast(textOnly ? "Onderhoudstekst bijgewerkt." : (enabled ? `Onderhoudsscherm staat aan tot ${amsClock(payload.endsAt.toMillis())}.` : "Onderhoudsscherm staat uit."), "ok");
    renderMaintenanceCard();
  }
}

// ---------- "Ik pak deze op" ----------
export function claimLine(task, employees) {
  if (!task || !task.claim || !ctx) return "";
  const name = displayName(task.claim.employeeId, task.claim.name, employees) || "medewerker";
  return ctx.dom`<div class="task-claim">Opgepakt door ${name}</div>`;
}

export function claimDetailText(task, employees) {
  if (!task || !task.claim) return "";
  const name = displayName(task.claim.employeeId, task.claim.name, employees) || "medewerker";
  return `Opgepakt door ${name}${task.claim.at ? ` op ${formatDateTime(task.claim.at)}` : ""}`;
}

export async function removeClaim(task) {
  if (!task || !task.claim) return false;
  const ok = await ctx.confirmAction(`Claim “Opgepakt door ${task.claim.name || "medewerker"}” weghalen? De taak is dan weer vrij om op te pakken.`, { title: "Claim weghalen", confirmText: "Weghalen" });
  if (!ok) return false;
  const done = await ctx.safeWrite(() => updateDoc(doc(db, "tasks", task.id), { claimedBy: deleteField(), claimedAt: deleteField() }));
  if (done) ctx.showToast("Claim weggehaald.", "ok");
  return done;
}

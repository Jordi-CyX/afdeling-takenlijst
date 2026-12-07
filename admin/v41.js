// V4.1 (ZLA, admin v35): punt 6 (anonimiseren na 90 dagen: automatisch bij openen + knop) en punt 8 (herinnering
// Auth-account na "medewerker verwijderen"). Renderen alleen via ctx.dom (geen HTML uit data).
// Datamodel: /workspace/outputs/zla-v4-1-data-afspraak.md
import {
  collection, query, where, getDocs, doc, writeBatch, deleteField, serverTimestamp, Timestamp
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";
import { db, formatDateTime } from "../shared.js";
import {
  RETENTION_DAYS, RETENTION_RUN_KEY, retentionCutoffMs, retentionPlan, retentionSummary, retentionDue,
  AUTH_REMINDER_KEY, authSearchTerm, addAuthReminder, removeAuthReminder
} from "./v41-logic.js?v=36";

let ctx = null;
let running = false;
let lastResult = null; // { at, summary } van de laatste run op dit toestel
let autoTimer = 0;

export function initV41(context) {
  ctx = context;
}

export function startV41() {
  renderRetentionCard();
  renderAuthReminders();
  // Automatisch: na het inloggen (gegevens even laten binnenkomen), hooguit één keer per 12 uur per toestel.
  clearTimeout(autoTimer);
  autoTimer = setTimeout(() => {
    const last = Number(localStorage.getItem(RETENTION_RUN_KEY));
    if (retentionDue(last)) runRetention({ auto: true });
  }, 8000);
}

// Leest vers uit Firestore (geen cache) wat ouder is dan 90 dagen.
export async function collectRetention(now = Date.now()) {
  const cut = retentionCutoffMs(now);
  const cutKey = new Date(cut + 3600000).toISOString().slice(0, 10);
  const plain = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  // V4.2: alle taken (pending-naam, claim en aanmaker) en alle audits (ranBy); de planner kiest zelf wat ouder is dan 90 dagen.
  const [completions, tasks, reports, closingChecks, audits] = await Promise.all([
    getDocs(query(collection(db, "taskCompletions"), where("at", "<", Timestamp.fromMillis(cut)))).then(plain),
    getDocs(collection(db, "tasks")).then(plain),
    getDocs(query(collection(db, "reports"), where("status", "==", "opgelost"))).then(plain),
    getDocs(query(collection(db, "closingChecks"), where("date", "<", cutKey))).then(plain).catch(() => []),
    getDocs(collection(db, "audits")).then(plain).catch(() => [])
  ]);
  return { completions, tasks, reports, closingChecks, audits };
}

export async function runRetention({ auto = false } = {}) {
  if (running || !ctx) return null;
  running = true;
  renderRetentionCard();
  try {
    const data = await collectRetention();
    const plan = retentionPlan(data, Date.now(), { del: deleteField(), ts: serverTimestamp() });
    const summary = retentionSummary(plan);
    if (!auto && plan.length) {
      const ok = await ctx.confirmAction(
        `${summary.totaal} ${summary.totaal === 1 ? "document" : "documenten"} met gegevens ouder dan ${RETENTION_DAYS} dagen anonimiseren: ${summary.afvinkingen} afvinkingen, ${summary.oudePending} oude pending-namen, ${summary.claims} keer "opgepakt door", ${summary.aangemaaktDoor} keer "aangemaakt door", ${summary.audits} keer "gelopen door" (audits), ${summary.meldingen} afgehandelde meldingen, ${summary.sluitchecks} sluitcheck-dagen. Namen worden "Anoniem"; een oude claim op een open taak wordt vrijgegeven. Dit kan niet ongedaan worden gemaakt (behalve met een oude back-up).`,
        { title: "Anonimiseren", confirmText: "Anonimiseren", danger: true }
      );
      if (!ok) return null;
    }
    if (plan.length) {
      for (let i = 0; i < plan.length; i += 400) {
        const b = writeBatch(db);
        for (const op of plan.slice(i, i + 400)) b.update(doc(db, op.col, op.id), op.update);
        await b.commit();
      }
    }
    localStorage.setItem(RETENTION_RUN_KEY, String(Date.now()));
    lastResult = { at: new Date().toISOString(), summary };
    if (plan.length) ctx.showToast(`${summary.totaal} oude ${summary.totaal === 1 ? "naam" : "namen"} geanonimiseerd (ouder dan ${RETENTION_DAYS} dagen).`, "ok");
    else if (!auto) ctx.showToast(`Niets ouder dan ${RETENTION_DAYS} dagen om te anonimiseren.`, "ok");
    return summary;
  } catch {
    if (!auto) ctx.showToast("Anonimiseren is mislukt. Er is mogelijk niets gewijzigd; probeer het later opnieuw.");
    return null;
  } finally {
    running = false;
    renderRetentionCard();
  }
}

export function renderRetentionCard() {
  const root = document.getElementById("retention-card");
  if (!root || !ctx) return;
  const { dom } = ctx;
  const last = Number(localStorage.getItem(RETENTION_RUN_KEY));
  root.replaceChildren(dom`
    <h3>Namen anonimiseren na ${String(RETENTION_DAYS)} dagen</h3>
    <p class="pin-meta">Namen ouder dan ${String(RETENTION_DAYS)} dagen worden "Anoniem": bij afvinkingen, pending, opgepakt door, aangemaakt door, gelopen door (audits), afgehandelde meldingen en sluitchecks. Dit gebeurt automatisch als je deze app opent (hooguit elke 12 uur) en kan ook met de knop.</p>
    <p class="pin-meta" data-retention-last>${Number.isFinite(last) && last > 0 ? `Laatst uitgevoerd op dit toestel: ${formatDateTime(new Date(last).toISOString())}${lastResult ? ` (${lastResult.summary.totaal} gewijzigd)` : ""}` : "Nog niet uitgevoerd op dit toestel."}</p>
    <div class="form-actions">
      <button type="button" class="secondary" data-retention-run data-disabled="${running ? "1" : ""}">${running ? "Bezig…" : "Nu anonimiseren"}</button>
    </div>`);
  const btn = root.querySelector("[data-retention-run]");
  btn.disabled = running;
  btn.onclick = () => runRetention({ auto: false });
}

// ---------- Punt 8: herinnering Auth-account ----------
function readReminders() {
  try { const l = JSON.parse(localStorage.getItem(AUTH_REMINDER_KEY) || "[]"); return Array.isArray(l) ? l : []; } catch { return []; }
}
function writeReminders(l) {
  localStorage.setItem(AUTH_REMINDER_KEY, JSON.stringify(l));
}
export function addAuthReminderFor(employeeId) {
  writeReminders(addAuthReminder(readReminders(), employeeId, new Date().toISOString()));
  renderAuthReminders();
}

export function renderAuthReminders() {
  let root = document.getElementById("auth-reminders");
  const section = document.getElementById("section-medewerkers");
  if (!root && section) {
    root = document.createElement("div");
    root.id = "auth-reminders";
    root.className = "emp-dash-card auth-reminders hidden";
    const intro = section.querySelector(".section-intro");
    if (intro) intro.after(root); else section.prepend(root);
  }
  if (!root || !ctx) return;
  const list = readReminders();
  root.classList.toggle("hidden", !list.length);
  if (!list.length) { root.replaceChildren(); return; }
  const { dom } = ctx;
  root.replaceChildren(dom`
    <h3>Nog te doen in de Firebase-console</h3>
    <p class="pin-meta">Verwijderde medewerkers hebben nog een inlogaccount in Firebase Authentication. Dat werkt niet meer, maar wis het voor de volledigheid: Firebase-console → Authentication → Users, zoek op de zoekterm hieronder en verwijder alle treffers. Tik daarna op Gedaan.</p>
    <ul class="auth-reminder-list">${list.map((r) => dom`<li>
      <span><code>${authSearchTerm(r.id)}</code> <span class="pin-meta">verwijderd ${formatDateTime(r.at)}</span></span>
      <span class="form-actions">
        <button type="button" class="secondary" data-auth-copy="${r.id}">Zoekterm kopiëren</button>
        <button type="button" data-auth-done="${r.id}">Gedaan</button>
      </span>
    </li>`)}</ul>`);
  root.querySelectorAll("[data-auth-copy]").forEach((b) => {
    b.onclick = async () => {
      try { await navigator.clipboard.writeText(authSearchTerm(b.dataset.authCopy)); ctx.showToast("Zoekterm gekopieerd.", "ok"); } catch { ctx.showToast(`Zoekterm: ${authSearchTerm(b.dataset.authCopy)}`); }
    };
  });
  root.querySelectorAll("[data-auth-done]").forEach((b) => {
    b.onclick = () => { writeReminders(removeAuthReminder(readReminders(), b.dataset.authDone)); renderAuthReminders(); };
  });
}

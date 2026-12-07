// V4.2 (ZLA, admin v36): pure functies zonder Firebase/DOM (tests/v42-logic.test.mjs).
// Datamodel: /workspace/outputs/zla-v4-2-status.md

// ---------- Punt 1: locatie verwijderen haalt hem ook uit de audits ----------
// Blokkerende verwijzingen: alleen nog lopend werk (taken, herhalingen, sluitchecklist, sluitcheck-dagen).
// Gelopen audits, auditvarianten en de vragenlijst blokkeren niet meer: varianten/vragenlijst worden opgeschoond,
// gelopen audits (met hun eigen kopie van onderdelen en scores) blijven ongewijzigd.
export const BLOCKING_REF_KEYS = ["tasks", "recurring", "checklists", "closingChecks"];

function normSections(sections) {
  return (Array.isArray(sections) ? sections : []).filter((s) => s && typeof s === "object");
}
function questionCount(sections, id) {
  return normSections(sections).filter((s) => s.locationId === id)
    .reduce((n, s) => n + (Array.isArray(s.questions) ? s.questions.length : 0), 0);
}
function sectionsWithout(sections, id) {
  return normSections(sections).filter((s) => s.locationId !== id).map((s, i) => ({ ...s, order: i + 1 }));
}

// variants: lijst zoals mergeVariants (virtual = afgeleid van auditConfig/current, geen eigen doc).
// legacyConfig: data van auditConfig/current (of null). Geeft wat er mee weggaat en welke docs worden bijgewerkt.
export function auditRemovalPlan(variants, legacyConfig, id) {
  const variantUpdates = [];
  const affected = [];
  let questions = 0;
  let sections = 0;
  for (const v of variants || []) {
    const hits = normSections(v.sections).filter((s) => s.locationId === id);
    if (!hits.length) continue;
    sections += hits.length;
    const q = questionCount(v.sections, id);
    questions += q;
    affected.push({ id: v.id, name: v.name || v.id, questions: q });
    if (!v.virtual) variantUpdates.push({ id: v.id, sections: sectionsWithout(v.sections, id), version: Math.max(1, (Number(v.version) || 0) + 1) });
  }
  let configUpdate = null;
  if (legacyConfig && normSections(legacyConfig.sections).some((s) => s.locationId === id)) {
    configUpdate = { sections: sectionsWithout(legacyConfig.sections, id), version: Math.max(1, (Number(legacyConfig.version) || 0) + 1) };
  }
  return { questions, sections, affected, variantUpdates, configUpdate };
}

// Een lopende audit (status "bezig") met dit onderdeel blokkeert: eerst afronden of verwijderen.
export function activeAuditUses(activeAudit, id) {
  const secs = activeAudit && Array.isArray(activeAudit.sections) ? activeAudit.sections : [];
  return secs.some((s) => s && s.locationId === id);
}

export function deleteLocationMessage(label, plan) {
  const head = `"${label}" definitief verwijderen? Er verwijst geen taak, herhaling of sluitchecklist meer naar. De afdeling en een eventuele plattegrond van dit pad worden ook gewist.`;
  if (!plan || !plan.questions && !plan.sections) return `${head}\n\nAudits: dit pad zit in geen enkele vragenlijst, er gaan geen auditvragen mee.`;
  const n = plan.questions;
  const names = plan.affected.map((a) => `${a.name} (${a.questions})`).join(", ");
  return `${head}\n\nAudits: ${n} ${n === 1 ? "auditvraag gaat" : "auditvragen gaan"} mee (onderdeel "${label}" in ${plan.affected.length} ${plan.affected.length === 1 ? "variant" : "varianten"}: ${names}). Gelopen audits en scores uit het verleden blijven bewaard.`;
}

// ---------- Punt 3: altijd openen op Home ----------
export const HOME_SECTION = "dashboard";
export const RESUME_HOME_AFTER_MS = 10 * 60 * 1000;
// Terug uit de achtergrond: na lange afwezigheid naar Home, maar nooit midden in een audit of formulier.
export function shouldGoHomeOnResume(hiddenForMs, busy) {
  return !busy && Number.isFinite(hiddenForMs) && hiddenForMs >= RESUME_HOME_AFTER_MS;
}

// ---------- Punt 4: nieuwe namen ----------
export const LABELS_V42 = Object.freeze({ dashboard: "Home", audit: "Audit", medewerkers: "Medewerkers", "medewerker-nieuw": "Medewerker Toevoegen" });

// ---------- Punt 7: afdelingscode onleesbaar ----------
export function maskCode(code) {
  const s = String(code || "");
  if (!s) return "";
  return s.replace(/[A-Za-z0-9]/g, "•");
}

// ---------- Punt 9: vaste onderbalk ----------
// Home, Audit, Taken, Team (Medewerkers), Data (Database-dashboard met Data, Locaties, Audits, Controle, Workflow).
export const BOTTOM_NAV = Object.freeze([
  { key: "home", section: "dashboard", label: "Home", icon: "home" },
  { key: "audit", section: "audit", label: "Audit", icon: "audit" },
  { key: "taken", section: "taken", label: "Taken", icon: "taken" },
  { key: "team", section: "medewerkers", label: "Team", icon: "team" },
  { key: "data", section: "database", label: "Data", icon: "data" }
]);
const DB_SECTIONS = ["database", "data", "beheer", "audits", "controle", "workflow"];
export function bottomNavKeyFor(section) {
  if (section === "dashboard") return "home";
  if (section === "audit") return "audit";
  if (section === "taken") return "taken";
  if (section === "medewerkers" || section === "medewerker" || section === "medewerker-nieuw") return "team";
  if (DB_SECTIONS.includes(section)) return "data";
  return "";
}

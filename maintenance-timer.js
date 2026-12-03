// V4.1 (ZL v25): onderhoudstimer. Pure functies zonder Firebase (zl-tests/maintenance-timer.test.mjs).
// settings/maintenance = {enabled, message?, endsAt?, updatedAt}. endsAt is de opgeslagen eindtijd
// (Firestore Timestamp; een ISO-string of milliseconden worden ook geaccepteerd). Na endsAt geldt
// onderhoud in ZL als uit, ook als het document nog enabled: true heeft (ZLA dicht).
// Zonder (geldige) endsAt: huidig gedrag, alleen enabled telt.

const ZONE = "Europe/Amsterdam";

export function maintenanceEndMs(data) {
  const v = data && typeof data === "object" ? data.endsAt : null;
  if (v == null) return null;
  let ms = NaN;
  if (typeof v === "number") ms = v;
  else if (typeof v === "string") ms = Date.parse(v);
  else if (v instanceof Date) ms = v.getTime();
  else if (typeof v.toMillis === "function") ms = v.toMillis();
  else if (typeof v.seconds === "number") ms = v.seconds * 1000 + Math.floor((Number(v.nanoseconds) || 0) / 1e6);
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

export function isMaintenanceActive(data, nowMs = Date.now()) {
  if (!data || data.enabled !== true) return false;
  const end = maintenanceEndMs(data);
  return end == null || nowMs < end;
}

function parts(ms) {
  const f = new Intl.DateTimeFormat("nl-NL", {
    timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  });
  const out = {};
  f.formatToParts(new Date(ms)).forEach((p) => { out[p.type] = p.value; });
  return out;
}

export function amsterdamClock(ms) {
  const p = parts(ms);
  return `${p.hour}:${p.minute}`;
}

// "Terug om HH:MM" (Amsterdamse tijd). Valt de eindtijd op een andere dag: "Terug op wo 4 dec. om HH:MM".
export function returnLabel(endMs, nowMs = Date.now()) {
  if (!Number.isFinite(endMs)) return "";
  const e = parts(endMs);
  const n = parts(nowMs);
  const clock = `${e.hour}:${e.minute}`;
  if (e.year === n.year && e.month === n.month && e.day === n.day) return `Terug om ${clock}`;
  const day = new Intl.DateTimeFormat("nl-NL", { timeZone: ZONE, weekday: "short", day: "numeric", month: "short" }).format(new Date(endMs));
  return `Terug op ${day} om ${clock}`;
}

// Hoe lang tot de volgende herbeoordeling (ms), of null zonder eindtijd. Max ~24,8 dagen (setTimeout-limiet).
export function msUntilEnd(data, nowMs = Date.now()) {
  const end = maintenanceEndMs(data);
  if (end == null || !data || data.enabled !== true) return null;
  return Math.min(Math.max(end - nowMs, 0) + 250, 2147483000);
}

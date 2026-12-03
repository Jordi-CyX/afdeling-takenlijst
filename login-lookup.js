// ZL v4: sleutel voor loginLookup/{id}. Geen Firebase, zodat ZL en ZLA dezelfde hash
// maken (en zl-tests in Node kunnen draaien). Geen naam in het document; het id is
// SHA-256 van "zl-login-v1|{CODE}|{naam}". CODE = afdelingscode, 8 tekens, hoofdletters,
// zelfde alfabet als startcodes. Naam: NFD, accenten weg, kleine letters, rest → spatie.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const LOGIN_CODE_LENGTH = 8;

export function normalizeLoginCode(code) {
  return String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function formatLoginCode(code) {
  const v = normalizeLoginCode(code);
  if (v.length <= 4) return v;
  return `${v.slice(0, 4)}-${v.slice(4, LOGIN_CODE_LENGTH)}`;
}

export function isValidLoginCode(code) {
  const v = normalizeLoginCode(code);
  if (v.length !== LOGIN_CODE_LENGTH) return false;
  for (const ch of v) {
    if (!CODE_ALPHABET.includes(ch)) return false;
  }
  return true;
}

export function normalizeLoginName(name) {
  return String(name || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

async function sha256Hex(text) {
  if (globalThis.crypto && crypto.subtle) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  const { createHash } = await import("node:crypto");
  return createHash("sha256").update(text).digest("hex");
}

export async function loginLookupId(code, name) {
  const raw = `zl-login-v1|${normalizeLoginCode(code)}|${normalizeLoginName(name)}`;
  return sha256Hex(raw);
}

// V4.2 (ZLA v37): de ECHTE admin-app in headless Chrome tegen de lokale emulators (demo-project, nep-gegevens).
// Test op 390 en 1280 breed + screenshots op 390 (Home, Audit, Medewerkers, Medewerker Toevoegen, Database).
// Draai (in tests/): npx firebase emulators:exec --config firebase.v42ui.json --only firestore,auth --project demo-zeiklijst "node v42-ui-browser.mjs [uitvoermap]"
// Geen productie, geen echte namen of codes; het testwachtwoord wordt per run willekeurig gemaakt en nergens opgeslagen.
import { createServer } from "node:http";
import { readFileSync, existsSync, writeFileSync, mkdirSync, mkdtempSync } from "node:fs";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import firebase from "firebase/compat/app";
import "firebase/compat/firestore";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const OUT = process.argv[2] || "";
const PROJECT = "demo-zeiklijst";
const ADMIN = "Of3mAU2qJeczN6NDUfkgT73kfJn1";
const FS_PORT = Number(String(process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8097").split(":").pop());
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || "127.0.0.1:9197";
const EMAIL = "admin@example.test";
const PASS = randomBytes(18).toString("base64url");
const CODE = "ABCD2345"; // nep-afdelingscode, alleen in de emulator

// ---------- nepdata ----------
const env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { rules: readFileSync(path.join(ROOT, "firestore.rules"), "utf8"), host: "127.0.0.1", port: FS_PORT } });
await env.clearFirestore();
const TS = firebase.firestore.Timestamp;
const DAY = 86400000;
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  const now = TS.now();
  const emps = [["emp-a", "Medewerker A", "sanitair"], ["emp-b", "Medewerker B", "tegels"], ["emp-c", "Medewerker C", "beide"]];
  for (const [id, name, dep] of emps) {
    await db.doc(`employees/${id}`).set({ name, active: true, pinVersion: 1, createdAt: now });
    await db.doc(`staffProfiles/${id}`).set({ department: dep, canAdmin: false, updatedAt: now });
  }
  await db.doc("employees/emp-d").set({ name: "Medewerker E", active: false, pinVersion: 1, createdAt: now });
  await db.doc("settings/loginAccess").set({ sanitair: { code: CODE, updatedAt: now }, tegels: { code: "WXYZ6789", updatedAt: now } });
  const items = [["pad-1", "Pad 1"], ["pad-2", "Pad 2"], ["kassa", "Kassa"], ["overig", "Overig"]].map(([id, label], i) => ({ id, label, order: i + 1, active: true, staffSelectable: true }));
  await db.doc("settings/locations").set({ items, labels: Object.fromEntries(items.map((x) => [x.id, x.label])), updatedAt: now });
  const q = (p, n) => Array.from({ length: n }, (_, i) => ({ id: `${p}-${i}`, text: `Is ${p} vraag ${i + 1} in orde?`, trigger: "nee" }));
  await db.doc("auditVariants/standaard").set({ name: "Standaard", compare: true, active: true, order: 1, version: 2, sections: [{ locationId: "pad-1", order: 1, questions: q("pad-1", 3) }, { locationId: "pad-2", order: 2, questions: q("pad-2", 2) }, { locationId: "kassa", order: 3, questions: q("kassa", 2) }], updatedAt: now });
  await db.doc("auditVariants/kort").set({ name: "Korte ronde", compare: false, active: true, order: 2, version: 1, sections: [{ locationId: "kassa", order: 1, questions: q("kassa", 1) }], updatedAt: now });
  const task = (title, over) => ({ title, description: "", status: "open", createdAt: new Date().toISOString(), photos: [], locationId: "pad-1", ...over });
  await db.doc("tasks/t1").set(task("Schap bijvullen", {}));
  await db.doc("tasks/t2").set(task("Lekkage bij de kranen", { urgent: true, locationId: "pad-2" }));
  await db.doc("tasks/t3").set(task("Prijskaartjes vervangen", { status: "pending", pendingAt: new Date().toISOString(), pendingBy: "Medewerker A", completedAt: new Date().toISOString() }));
  await db.doc("tasks/t4").set(task("Pallet weghalen", { dueDate: new Date(Date.now() - 3 * DAY).toISOString().slice(0, 10) }));
});

// admin-gebruiker met de vaste UID in de auth-emulator
const signUp = await fetch(`http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts`, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer owner" }, body: JSON.stringify({ localId: ADMIN, email: EMAIL, password: PASS }) });
if (!signUp.ok) throw new Error(`auth-emulator: ${signUp.status}`);

// ---------- webserver: worktree, met emulator-firebase-init en zonder CSP/sw ----------
const emuInit = `import { initializeApp } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-app.js";
import { getAuth, connectAuthEmulator, onAuthStateChanged, signInAnonymously, signInWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js";
import { initializeFirestore, connectFirestoreEmulator } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";
export const firebaseConfig = { apiKey: "demo-key", authDomain: "${PROJECT}.firebaseapp.com", projectId: "${PROJECT}", appId: "1:1:web:1" };
export const ADMIN_UID = "${ADMIN}";
export const app = initializeApp(firebaseConfig, "zla");
export const db = initializeFirestore(app, {});
connectFirestoreEmulator(db, "127.0.0.1", ${FS_PORT});
export const auth = getAuth(app);
connectAuthEmulator(auth, "http://${AUTH_HOST}", { disableWarnings: true });
export { onAuthStateChanged, signInAnonymously, signInWithEmailAndPassword, signOut };
`;
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".ttf": "font/ttf", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json" };
const server = createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/firebase-init.js") { res.writeHead(200, { "content-type": "text/javascript" }); res.end(emuInit); return; }
  if (url.pathname.endsWith("/sw.js")) { res.writeHead(404); res.end(); return; }
  const p = path.join(ROOT, decodeURIComponent(url.pathname));
  if (!p.startsWith(ROOT) || !existsSync(p)) { res.writeHead(404); res.end(); return; }
  let body = readFileSync(p);
  if (p.endsWith("admin/index.html")) body = String(body).replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, "");
  res.writeHead(200, { "content-type": types[path.extname(p)] || "application/octet-stream" });
  res.end(body);
}).listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
const BASE = `http://127.0.0.1:${server.address().port}`;

// ---------- Chrome via CDP ----------
const chrome = spawn("google-chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars", "--remote-debugging-port=0", `--user-data-dir=${mkdtempSync(path.join(tmpdir(), "zla42-"))}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
const wsUrl = await new Promise((resolve, reject) => {
  let s = ""; chrome.stderr.on("data", (d) => { s += d; const m = s.match(/DevTools listening on (ws:\/\/\S+)/); if (m) resolve(m[1]); });
  setTimeout(() => reject(new Error("chrome start")), 20000);
});
const httpPort = new URL(wsUrl).port;
const target = await (await fetch(`http://127.0.0.1:${httpPort}/json/new?about:blank`, { method: "PUT" })).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let seq = 0; const pending = new Map();
ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const { resolve, reject } = pending.get(m.id); pending.delete(m.id); m.error ? reject(new Error(m.error.message)) : resolve(m.result); } });
const cdp = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
const js = async (expr) => { const r = await cdp("Runtime.evaluate", { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (expr, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await js(`return Boolean(${expr})`).catch(() => false)) return true; await sleep(150); } return false; };
await cdp("Page.enable"); await cdp("Runtime.enable");

const results = [];
const t = (name, ok, extra = "") => results.push([ok ? "PASS" : "FAIL", name, ok ? "" : extra].filter(Boolean));
const shot = async (file, full = false) => { if (!OUT) return; mkdirSync(OUT, { recursive: true }); await js("window.scrollTo(0,0)"); await sleep(250); const H = full ? await js("return document.documentElement.scrollHeight") : 0; const W = await js("return innerWidth"); const r = await cdp("Page.captureScreenshot", full ? { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: W, height: H, scale: 1 } } : { format: "png" }); writeFileSync(path.join(OUT, file), Buffer.from(r.data, "base64")); };
const visible = (sel) => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); return e && !e.closest(".hidden") && e.getClientRects().length > 0; })()`;
const fit = (w) => js(`const wide = [...document.querySelectorAll("body *")].filter((e) => { const r = e.getBoundingClientRect(); const pr = e.parentElement && e.parentElement.getBoundingClientRect(); return r.width && r.right > ${w} + 1 && !e.closest(".hidden") && !e.closest("#bottom-nav") && !(pr && pr.right > ${w} + 1); }).slice(0, 6).map((e) => e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + "." + [...e.classList].join(".") + ":" + Math.round(e.getBoundingClientRect().right));
  const lo = document.getElementById("logout-btn"), lr = lo ? lo.getBoundingClientRect() : { left: 0, right: 0, width: 0 };
  return { iw: innerWidth, sw: document.documentElement.scrollWidth, wide, logoutVisible: lr.width >= 44 && lr.left >= 0 && lr.right <= ${w} + 0.5, logoutRight: Math.round(lr.right) }`);
const fits = (f, w) => f.iw === w && f.sw <= w && f.wide.length === 0 && f.logoutVisible;
const titleFull = (expected) => js(`const c = document.getElementById("nav-current"), tg = document.getElementById("nav-toggle"), cr = c.getBoundingClientRect(), tr = tg.getBoundingClientRect(), cs = getComputedStyle(c);
  const range = document.createRange(); range.selectNodeContents(c); const words = [...c.textContent.trim().split(/\\s+/)];
  return { text: c.textContent.trim(), clipped: c.scrollWidth > c.clientWidth + 1 || c.scrollHeight > c.clientHeight + 1, ellipsis: cs.textOverflow === "ellipsis" && c.scrollWidth > c.clientWidth, inside: cr.left >= tr.left - 0.5 && cr.right <= tr.right + 0.5 && cr.bottom <= tr.bottom + 0.5, h: Math.round(tr.height), rowOk: (() => { const lo = document.getElementById('logout-btn').getBoundingClientRect(); return lo.top < tr.bottom && tr.top < lo.bottom; })(), markOk: (() => { const m = document.querySelector('h1 .wordmark'), mr = m.getBoundingClientRect(), a = document.querySelector('.header-actions').getBoundingClientRect(), h1 = document.querySelector('header h1'); return mr.right <= a.left + 0.5 && h1.scrollWidth <= h1.clientWidth + 1 && mr.right <= h1.getBoundingClientRect().right + 0.5; })(), expected: ${JSON.stringify(expected)} }`);
const titleOk = (r) => r.text === r.expected && !r.clipped && !r.ellipsis && r.inside && r.rowOk && r.markOk;
const goNav = async (key) => { await until(`document.querySelector('#bottom-nav [data-bottom-nav="${key}"]')`, 15000); return js(`document.querySelector('#bottom-nav [data-bottom-nav="${key}"]').click(); return true;`); };

for (const [w, h] of [[390, 844], [1280, 900]]) {
  const tag = `${w}`;
  await cdp("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: w < 500 ? 2 : 1, mobile: w < 500 });
  await cdp("Page.navigate", { url: `${BASE}/admin/index.html` });
  await until(visible("#login-form"));
  await js(`localStorage.setItem("zeiklijst-admin-section", "medewerkers"); document.getElementById("login-email").value = ${JSON.stringify(EMAIL)}; document.getElementById("login-password").value = ${JSON.stringify(PASS)}; document.getElementById("login-form").requestSubmit(); return true;`);
  const loggedIn = await until(visible("#bottom-nav"), 20000);
  t(`${tag}: inloggen op de emulator, onderbalk zichtbaar`, loggedIn);
  await until(`document.querySelectorAll("#section-dashboard .stat-card").length > 0`, 8000);
  await sleep(1200);
  t(`${tag}: p3 opent op Home (ook als er een oude pagina in localStorage stond)`, await js(`return document.body.dataset.section === "dashboard" && !document.getElementById("section-dashboard").classList.contains("hidden")`));
  t(`${tag}: p4 titel Home + menu Home, Audit, Medewerkers`, await js(`const m = [...document.querySelectorAll("#nav-menu [role=menuitem]")].map((b) => b.textContent.trim()); return document.querySelector("#section-dashboard h2").textContent.trim() === "Home" && m.includes("Home") && m.includes("Audit") && m.some((x) => x.startsWith("Medewerkers")) && !m.some((x) => /Dashboard|Audit lopen|Overzicht/.test(x))`));
  const layout = await js(`const n = document.getElementById("bottom-nav"), r = n.getBoundingClientRect(), cs = getComputedStyle(n); const btns = [...n.querySelectorAll(".bottom-nav-btn")].map((b) => b.getBoundingClientRect());
    return { fixed: cs.position === "fixed", bottom: Math.round(r.bottom), vh: innerHeight, inside: btns.every((b) => b.left >= 0 && b.right <= innerWidth + 0.5 && b.width >= 44 && b.height >= 44), n: btns.length, overflow: document.documentElement.scrollWidth - innerWidth,
      active: n.querySelector('[aria-current="page"]')?.dataset.bottomNav || "", bg: cs.backgroundColor,
      btn: [...n.querySelectorAll(".bottom-nav-btn")].map((b) => getComputedStyle(b).backgroundColor + "/" + getComputedStyle(b).color) }`);
  t(`${tag}: p9 onderbalk vast onderaan, 5 knoppen van >= 44px, past in de breedte`, layout.fixed && Math.abs(layout.bottom - layout.vh) <= 1 && layout.inside && layout.n === 5, JSON.stringify(layout));
  if (w >= 900) { const b = await js(`return [...document.querySelectorAll("#dashboard-nav .dash-nav-btn")].map((e) => { const c = getComputedStyle(e), r = e.getBoundingClientRect(); return { bg: c.backgroundColor, fg: c.color, bw: parseFloat(c.borderTopWidth), radius: parseFloat(c.borderTopLeftRadius), h: r.height }; })`);
    t(`${tag}: v37 snelknoppen Home: oranje pil, tekst antraciet, geen rand`, b.length >= 4 && b.every((x) => x.bg === "rgb(255, 122, 0)" && x.fg === "rgb(43, 45, 49)" && x.bw === 0 && x.radius >= x.h / 2), JSON.stringify(b)); }
  { const f = await fit(w); t(`${tag}: p9 Home past precies in ${w}px (geen element breder)`, fits(f, w), JSON.stringify(f)); }
  t(`${tag}: p9 Home actief in de onderbalk, balk antraciet`, layout.active === "home" && layout.bg === "rgb(43, 45, 49)", JSON.stringify(layout));
  t(`${tag}: p9 onderbalk-knoppen transparant, actief oranje #FF7A00, rest #9A9DA5`, layout.btn.every((x, i) => x.startsWith("rgba(0, 0, 0, 0)") && x.endsWith(i === 0 ? "rgb(255, 122, 0)" : "rgb(154, 157, 165)")), JSON.stringify(layout.btn));
  const style = await js(`const wm = getComputedStyle(document.querySelector("h1 .wordmark")), b = getComputedStyle(document.body), btn = document.querySelector("#section-dashboard button:not(.secondary):not(.stat-card):not(.danger)") || document.querySelector("button[type=submit]"), bs = getComputedStyle(btn);
    await document.fonts.ready; return { wm: wm.fontFamily, body: b.fontFamily, bg: b.backgroundColor, rubik: document.fonts.check('16px "Rubik Distressed"'), btnBg: bs.backgroundColor, btnFg: bs.color }`);
  t(`${tag}: p9 merk in Rubik Distressed (geladen), rest Arial`, /Rubik Distressed/.test(style.wm) && /^Arial/.test(style.body) && style.rubik, JSON.stringify(style));
  t(`${tag}: p9 achtergrond #F4F4F5`, style.bg === "rgb(244, 245, 246)" || style.bg === "rgb(244, 244, 245)", style.bg);
  if (w === 390) { await shot("v37-home-390.png"); await shot("v37-home-vol-390.png", true); } else { await shot("v37-home-1280.png"); await shot("v37-home-vol-1280.png", true); }

  // Audit (p5)
  await goNav("audit");
  await until(`document.querySelector("#section-audit [data-start]") && document.querySelector("#section-audit [data-goto-audits]") && document.querySelectorAll("#section-audit select[data-start-variant] option").length >= 2`, 20000);
  const au = await js(`const s = document.getElementById("section-audit"); const sel = s.querySelector("select[data-start-variant]"); const st = s.querySelector("[data-start]"); const go = s.querySelector("[data-goto-audits]");
    return { title: s.querySelector("h2").textContent.trim(), opts: sel ? sel.options.length : 0, start: st ? st.textContent.trim() : "", go: Boolean(go), ronde: /Ronde:/.test(s.textContent), active: document.querySelector('#bottom-nav [aria-current="page"]')?.dataset.bottomNav, overflow: document.documentElement.scrollWidth - innerWidth }`);
  t(`${tag}: p5 Audit: keuzelijst, Start Audit, knop naar Audits, geen paden-lijst`, au.title === "Audit" && au.opts >= 2 && au.start === "Start Audit" && au.go && !au.ronde && au.active === "audit" && au.overflow <= 0, JSON.stringify(au));
  { const f = await fit(w); t(`${tag}: p9 Audit past precies in ${w}px`, fits(f, w), JSON.stringify(f)); }
  if (w === 390) await shot("v37-audit-390.png");
  await js(`const b = document.querySelector("#section-audit [data-goto-audits]"); if (b) b.click(); return true;`);
  t(`${tag}: p5 knop opent de bestaande pagina Audits`, await until(`document.body.dataset.section === "audits"`, 5000));

  // Medewerkers (p4, p6, p7)
  await goNav("team");
  await until(`document.querySelectorAll("#section-medewerkers [data-code-toggle]").length > 0`, 8000);
  const md = await js(`const s = document.getElementById("section-medewerkers"); const txt = s.textContent;
    return { title: s.querySelector("h2").textContent.trim(), masked: !txt.includes(${JSON.stringify(CODE.slice(0, 4) + "-" + CODE.slice(4))}) && !txt.includes(${JSON.stringify(CODE)}) && txt.includes("••••-••••"), toggles: [...s.querySelectorAll("[data-code-toggle]")].map((b) => b.textContent.trim() + "|" + b.getAttribute("aria-pressed")), addBtn: Boolean(s.querySelector("#add-employee-open")), inlineForm: Boolean(s.querySelector("#add-employee-form")), overflow: document.documentElement.scrollWidth - innerWidth }`);
  t(`${tag}: p4 titel Medewerkers`, md.title === "Medewerkers");
  if (w < 900) { const r = await titleFull("Medewerkers"); t(`${tag}: v37 kop toont "Medewerkers" volledig (niet afgekapt)`, titleOk(r), JSON.stringify(r)); const f = await fit(w); t(`${tag}: v37 kop Medewerkers: uitlogknop zichtbaar, geen horizontale overflow`, fits(f, w), JSON.stringify(f)); }
  t(`${tag}: p7 afdelingscodes standaard onleesbaar, knop Toon Afdelingscode`, md.masked && md.toggles.length === 2 && md.toggles.every((x) => x === "Toon Afdelingscode|false"), JSON.stringify(md));
  t(`${tag}: p6 alleen knop Medewerker Toevoegen op het overzicht`, md.addBtn && !md.inlineForm && md.overflow <= 0, JSON.stringify(md));
  { const f = await fit(w); t(`${tag}: p9 Medewerkers past precies in ${w}px`, fits(f, w), JSON.stringify(f)); }
  if (w === 390) await shot("v37-medewerkers-390.png");
  await until(`document.querySelector("#section-medewerkers [data-code-toggle]")`, 15000);
  await js(`document.querySelector("#section-medewerkers [data-code-toggle]").click(); return true;`); await sleep(300);
  const shown = await js(`const s = document.getElementById("section-medewerkers"); return { code: s.textContent.includes(${JSON.stringify(CODE.slice(0, 4) + "-" + CODE.slice(4))}), btn: s.querySelector("[data-code-toggle]").textContent.trim() + "|" + s.querySelector("[data-code-toggle]").getAttribute("aria-pressed") }`);
  t(`${tag}: p7 Toon Afdelingscode toont die ene code, knop wordt Verberg`, shown.code && shown.btn === "Verberg Afdelingscode|true", JSON.stringify(shown));
  await goNav("home"); await sleep(200); await goNav("team"); await sleep(400);
  t(`${tag}: p7 na weggaan weer verborgen`, await js(`return !document.getElementById("section-medewerkers").textContent.includes(${JSON.stringify(CODE.slice(0, 4) + "-" + CODE.slice(4))})`));

  await until(`document.getElementById("add-employee-open")`, 15000);
  await js(`document.getElementById("add-employee-open").click(); return true;`);
  const np = await until(`document.body.dataset.section === "medewerker-nieuw"`, 4000);
  await until(`document.activeElement && document.activeElement.id === "employee-name"`, 2000);
  const nf = await js(`const s = document.getElementById("section-medewerker-nieuw"); return { title: s.querySelector("h2").textContent.trim(), focus: document.activeElement && document.activeElement.id, active: document.querySelector('#bottom-nav [aria-current="page"]')?.dataset.bottomNav, overflow: document.documentElement.scrollWidth - innerWidth }`);
  t(`${tag}: p6 eigen pagina Medewerker Toevoegen (focus op naam, Team actief)`, np && nf.title === "Medewerker Toevoegen" && nf.focus === "employee-name" && nf.active === "team" && nf.overflow <= 0, JSON.stringify(nf));
  if (w < 900) { const r = await titleFull("Medewerker Toevoegen"); t(`${tag}: v37 kop toont "Medewerker Toevoegen" volledig (niet afgekapt)`, titleOk(r), JSON.stringify(r)); }
  { const f = await fit(w); t(`${tag}: p9 Medewerker Toevoegen past precies in ${w}px`, fits(f, w), JSON.stringify(f)); }
  if (w === 390) { await js(`document.activeElement.blur(); return true;`); await shot("v37-medewerker-toevoegen-390.png"); }
  const newName = w === 390 ? "Medewerker F" : "Medewerker G";
  await js(`document.getElementById("employee-name").value = ${JSON.stringify(newName)}; document.getElementById("add-employee-form").requestSubmit(); return true;`);
  const back = await until(`document.body.dataset.section === "medewerkers" && document.getElementById("employee-list").textContent.includes(${JSON.stringify(newName)})`, 8000);
  t(`${tag}: p6 na opslaan terug op het overzicht, nieuwe medewerker in de lijst`, back);
  t(`${tag}: p8 geen formulier Extra gegevens in de app`, await js(`return !document.getElementById("emp-details-form") && !/Laatst opgeslagen|Vaste werkdagen/.test(document.body.textContent)`));

  // Database (toast van het toevoegen eerst weg, anders ligt die over de kop)
  await js(`const t = document.querySelector(".app-toast"); if (t) t.classList.add("hidden"); return true;`);
  await goNav("data");
  await until(`document.body.dataset.section === "database"`, 4000); await sleep(400);
  const db = await js(`return { active: document.querySelector('#bottom-nav [aria-current="page"]')?.dataset.bottomNav, tiles: document.querySelectorAll("#section-database [data-db-go]").length, icon: getComputedStyle(document.querySelector('#section-database [data-db-go]'), "::after").maskImage || getComputedStyle(document.querySelector('#section-database [data-db-go]'), "::after").webkitMaskImage, overflow: document.documentElement.scrollWidth - innerWidth }`);
  t(`${tag}: p9 Database: Data actief, tegels met symbool`, db.active === "data" && db.tiles >= 4 && /svg/.test(db.icon || "") && db.overflow <= 0, JSON.stringify(db));
  { const f = await fit(w); t(`${tag}: p9 Database past precies in ${w}px`, fits(f, w), JSON.stringify(f)); }
  if (w === 390) await shot("v37-database-390.png"); else await shot("v37-database-1280.png");

  // contrastkleuren uit ZL v42 in de echte app
  const cc = await js(`const g = (sel, pseudo) => { const e = document.querySelector(sel); return e ? getComputedStyle(e, pseudo || null) : null; };
    const inp = document.getElementById("employee-name"); const ic = getComputedStyle(inp); const ph = getComputedStyle(inp, "::placeholder");
    return { border: ic.borderTopColor, ph: ph.color }`);
  t(`${tag}: p9 invoerveld rand #8A8D95, placeholder #6B6E76`, cc.border === "rgb(138, 141, 149)" && cc.ph === "rgb(107, 110, 118)", JSON.stringify(cc));
  await js(`document.getElementById("logout-btn") && document.getElementById("logout-btn").click(); return true;`);
  await sleep(500);
}

ws.close(); chrome.kill(); server.close(); await env.cleanup();
for (const r of results) console.log(r.join(" | "));
const pass = results.filter((r) => r[0] === "PASS").length;
console.log(`RESULT ${pass}/${results.length}`);
process.exit(pass === results.length ? 0 : 1);

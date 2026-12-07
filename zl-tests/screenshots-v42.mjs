// Gebruik: node zl-tests/screenshots-v42.mjs [voorvoegsel]  (headless google-chrome, geen Firebase)
// Screenshots van de ZL-schermen met de echte index.html + styles.css; app.js wordt vervangen door een
// preview-script dat dezelfde markup vult als app.js (voorbeeldtaken zonder namen of codes).
// Schrijft ${ZL_SHOTS_DIR:-/workspace}/zl-v42-<scherm>-<breedte>.png
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const OUT = process.env.ZL_SHOTS_DIR || "/workspace";
const PREFIX = process.argv[2] || "zl-v42";
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".png": "image/png", ".ttf": "font/ttf", ".svg": "image/svg+xml" };
const previewJs = `
import { returnLabel } from "./maintenance-timer.js";
const mode = new URLSearchParams(location.search).get("mode");
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
const hide = (id) => { const e = $(id); if (e) { e.classList.add("hidden"); e.hidden = true; } };
const show = (id) => { const e = $(id); if (e) { e.classList.remove("hidden"); e.hidden = false; } };
const logged = mode !== "login";
if (logged) { document.body.classList.remove("is-locked"); hide("staff-login"); }
function task(title, loc, status, opts = {}) {
  const item = el("div", "task-item " + status + (opts.urgent ? " is-urgent" : ""));
  item.setAttribute("role", "button"); item.tabIndex = 0;
  const main = el("div", "task-item-main"); const col = el("div");
  col.append(el("div", "task-title", title), el("div", "task-location", loc));
  if (opts.claim) col.append(el("div", "task-claim", opts.claim));
  col.append(el("div", "task-age", opts.age || "2 uur geleden"));
  main.append(col);
  const badges = [];
  if (opts.urgent) badges.push(el("span", "badge urgent", "Spoed"));
  if (status === "pending") badges.push(el("span", "badge pending", "Ter controle"));
  if (opts.rec) badges.push(el("span", "badge recurring", "Herhalend"));
  if (opts.own) badges.push(el("span", "badge staff-created", "Zelf aangemaakt"));
  if (badges.length) { const r = el("div", "badge-row"); r.append(...badges); main.append(r); }
  item.append(main); return item;
}
function board() {
  $("location-filter").append(Object.assign(el("option", "", "Pad 14"), { value: "p14" }), Object.assign(el("option", "", "Sanitair balie"), { value: "sb" }));
  show("floorplan-filter-btn");
  document.querySelector('[data-filter="all"]').classList.add("is-active");
  $("task-list").replaceChildren(
    task("Lekkage onder wastafel", "Pad 14", "open", { urgent: true, own: true }),
    task("Prijskaartjes controleren", "Sanitair balie", "open", { rec: true, claim: "Opgepakt door een collega" }),
    task("Kopstelling bijvullen", "Tegel balie", "open", { age: "gisteren" })
  );
  $("pending-list").replaceChildren(task("Pallet opruimen", "Pad 22", "pending"));
  $("heading-open").textContent = "Openstaande taken (3)";
  $("heading-pending").textContent = "Ter controle (1)";
  if (mode === "closing" || mode === "board") {
    show("closing-section");
    $("closing-count").textContent = "1/3";
    const wrap = $("closing-lists"); const block = el("div", "closing-list");
    block.append(el("h3", "closing-list-title", "Sanitair"));
    [["Deuren van de showroom dicht", true, false], ["Kassalade geleegd", false, false], ["Alarm gezet", true, true]].forEach(([t, chk, lock]) => {
      const b = el("button", "closing-item" + (chk ? " is-checked" : "") + (lock ? " is-locked" : "")); b.type = "button";
      b.setAttribute("aria-pressed", String(chk)); b.disabled = lock;
      const box = el("span", "closing-box"); box.setAttribute("aria-hidden", "true");
      b.append(box, el("span", "closing-text", t)); block.append(b);
    });
    wrap.replaceChildren(block);
  }
}
if (mode === "board" || mode === "closing" || mode === "task" || mode === "floor") {
  board();
  $("header-user").textContent = "Voorbeeld"; show("header-user");
  show("logout-btn"); show("admin-switch-btn");
}
if (mode === "task") {
  $("modal-title").textContent = "Lekkage onder wastafel";
  $("modal-location").textContent = "Pad 14"; $("modal-location").hidden = false;
  show("modal-floorplan-btn");
  $("modal-status").replaceChildren(el("span", "badge urgent", "Spoed"), el("span", "badge staff-created", "Zelf aangemaakt"));
  const p = el("p", "modal-description-text", "Water onder de wastafel in de showroom. Emmer neergezet."); $("modal-description").replaceChildren(p, el("div", "task-meta", "Aangemaakt op 7 dec, 09:12 (2 uur geleden)"));
  const a = $("modal-actions");
  const ok = el("button", "success", "Markeer als gedaan"); ok.type = "button";
  const cl = el("button", "secondary", "Ik pak deze op"); cl.type = "button";
  a.replaceChildren(ok, cl);
  show("modal"); $("modal").classList.remove("hidden");
}
if (mode === "floor") {
  const svg = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 400 260'><rect width='400' height='260' fill='#fff'/><g fill='none' stroke='#2B2D31' stroke-width='3'><rect x='10' y='10' width='380' height='240'/><rect x='30' y='30' width='90' height='200'/><rect x='150' y='30' width='90' height='200'/><rect x='270' y='30' width='100' height='90'/></g><circle cx='195' cy='130' r='12' fill='#FF7A00'/></svg>";
  $("floorplan-img").src = "data:image/svg+xml;utf8," + encodeURIComponent(svg);
  $("floorplan-caption").textContent = "Pad 14"; show("floorplan-caption");
  show("floorplan-modal");
}
if (mode === "maint") {
  const end = Date.now() + 90 * 60000;
  $("maintenance-message").textContent = "We zetten een nieuwe versie klaar.";
  $("maintenance-until").textContent = returnLabel(end, Date.now());
  show("maintenance-until"); show("maintenance-screen");
  document.body.classList.add("is-maintenance");
}
if (mode === "report") { show("report-page"); $("report-info-name").textContent = "Voorbeeld"; $("report-info-time").textContent = "7 dec, 10:15"; $("report-info-version").textContent = "v26"; $("report-info-device").textContent = "Android"; }
if (mode === "add") {
  const sel = $("add-task-location-input"); const o = el("option", "", "Pad 14"); o.selected = true; sel.append(o);
  $("add-task-title-input").value = "Lekkage onder wastafel";
  show("add-task-page");
}
if (mode === "toast") { board(); $("toast").textContent = "Taak toegevoegd"; $("toast").classList.add("is-success"); show("toast"); }
if (mode === "login") {
  show("staff-login"); show("staff-login-tabs"); show("staff-pin-form");
  $("staff-pin-name").value = "Voorbeeld"; $("staff-dept-code").value = "ABCD-1234";
}
`;
const server = createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/__preview.js") { res.writeHead(200, { "content-type": "text/javascript" }); res.end(previewJs); return; }
  if (url.pathname === "/" || url.pathname === "/index.html") {
    let html = readFileSync(path.join(ROOT, "index.html"), "utf8");
    html = html.replace(/<script type="module" src="app\.js\?v=[\d-]+"><\/script>/, '<script type="module" src="__preview.js"></script>');
    res.writeHead(200, { "content-type": "text/html" }); res.end(html); return;
  }
  const p = path.join(ROOT, decodeURIComponent(url.pathname));
  if (!p.startsWith(ROOT) || !existsSync(p)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": types[path.extname(p)] || "application/octet-stream" });
  res.end(readFileSync(p));
}).listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
const port = server.address().port;
const extra = process.env.ZL_SHOT_EXTRA || "";
const shots = [
  ["inloggen", "login", [360, 800], [1280, 800]],
  ["takenlijst", "board", [360, 1100], [1280, 900]],
  ["taakvenster", "task", [360, 800], [1280, 800]],
  ["taak-toevoegen", "add", [360, 900], [1280, 900]],
  ["fout-melden", "report", [360, 1000], [1280, 900]],
  ["plattegrond", "floor", [360, 800], [1280, 800]],
  ["onderhoud", "maint", [360, 740], [1280, 800]]
];
for (const [name, mode, ...sizes] of shots) {
  for (const [w, h] of sizes) {
    const out = `${OUT}/${PREFIX}-${name}-${w}.png`;
    await new Promise((resolve) => spawn("google-chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1",
      `--window-size=${w},${h}`, "--virtual-time-budget=3000", `--screenshot=${out}`, `http://127.0.0.1:${port}/?mode=${mode}${extra}`], { stdio: "ignore" }).on("close", resolve));
    console.log(out);
  }
}
server.close();

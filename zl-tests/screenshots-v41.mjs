// Gebruik: node zl-tests/screenshots-v41.mjs  (headless google-chrome, geen Firebase; schrijft /workspace/zl-v41-*.png)
// Screenshots ZL v4.1 met de echte index.html + styles.css, zonder Firebase (app.js vervangen door een preview-script).
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const OUT = process.env.ZL_SHOTS_DIR || "/workspace";
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".png": "image/png", ".ttf": "font/ttf" };
const previewJs = `
import { returnLabel } from "./maintenance-timer.js";
const mode = new URLSearchParams(location.search).get("mode");
document.body.classList.remove("is-locked");
const hide = (id) => { const e = document.getElementById(id); if (e) { e.classList.add("hidden"); e.hidden = true; } };
const show = (id) => { const e = document.getElementById(id); if (e) { e.classList.remove("hidden"); e.hidden = false; } };
hide("staff-login");
if (mode === "maint") {
  const end = Date.now() + 90 * 60000;
  document.getElementById("maintenance-message").textContent = "We zetten een nieuwe versie klaar.";
  const u = document.getElementById("maintenance-until");
  u.textContent = returnLabel(end, Date.now());
  show("maintenance-until"); show("maintenance-screen");
  document.body.classList.add("is-maintenance");
} else if (mode === "report") {
  show("report-page");
} else {
  const sel = document.getElementById("add-task-location-input");
  const o = document.createElement("option"); o.textContent = "Pad 14"; o.selected = true; sel.append(o);
  document.getElementById("add-task-title-input").value = "Lekkage onder wastafel";
  show("add-task-page");
}
`;
const server = createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/__preview.js") { res.writeHead(200, { "content-type": "text/javascript" }); res.end(previewJs); return; }
  if (url.pathname === "/" || url.pathname === "/index.html") {
    let html = readFileSync(path.join(ROOT, "index.html"), "utf8");
    html = html.replace(/<script type="module" src="app\.js\?v=\d+"><\/script>/, '<script type="module" src="__preview.js"></script>');
    res.writeHead(200, { "content-type": "text/html" }); res.end(html); return;
  }
  const p = path.join(ROOT, decodeURIComponent(url.pathname));
  if (!p.startsWith(ROOT) || !existsSync(p)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": types[path.extname(p)] || "application/octet-stream" });
  res.end(readFileSync(p));
}).listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
const port = server.address().port;
const shots = [
  ["waarschuwing", "add", [360, 900], [1280, 900]],
  ["melding", "report", [360, 900], [1280, 900]],
  ["onderhoud", "maint", [360, 740], [1280, 800]]
];
for (const [name, mode, ...sizes] of shots) {
  for (const [w, h] of sizes) {
    const out = `${OUT}/zl-v41-${name}-${w}.png`;
    await new Promise((resolve) => spawn("google-chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1",
      `--window-size=${w},${h}`, "--virtual-time-budget=3000", `--screenshot=${out}`, `http://127.0.0.1:${port}/?mode=${mode}`], { stdio: "ignore" }).on("close", resolve));
    console.log(out);
  }
}
server.close();

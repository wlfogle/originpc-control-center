// Runs the built frontend ONLY, never the Tauri desktop app or hardware commands.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createServer as createSocketServer } from "node:net";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join, extname, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

const root = fileURLToPath(new URL("../dist/", import.meta.url));
const profile = await mkdtemp(join(tmpdir(), "occ-firefox-profile-"));
const output = await mkdtemp(join(tmpdir(), "occ-browser-verification-"));
const server = createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    const path = resolve(root, "." + (pathname === "/" ? "/index.html" : pathname));
    if (!path.startsWith(root.endsWith(sep) ? root : root + sep)) { res.writeHead(403).end(); return; }
    const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png" };
    const body = await readFile(path); res.setHeader("Content-Type", types[extname(path)] ?? "application/octet-stream"); res.end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise(r => server.listen(0, "127.0.0.1", r));
const portReservation = createSocketServer();
await new Promise(r => portReservation.listen(0, "127.0.0.1", r));
const debugPort = portReservation.address().port;
await new Promise(r => portReservation.close(r));
const browser = spawn(process.env.FIREFOX_BIN ?? "firefox",
  ["--headless", "--no-remote", "--profile", profile, "--remote-debugging-port", String(debugPort)],
  { stdio: ["ignore", "pipe", "pipe"] });
let socket;
let sequence = 0;
const pending = new Map();
const browserErrors = [];
const results = [];
let log = "";
const ready = new Promise((accept, reject) => {
  const timer = setTimeout(() => reject(new Error(`Firefox BiDi startup timed out: ${log.slice(-1000)}`)), 15000);
  function chunk(data) {
    log += data.toString();
    if (/WebDriver BiDi listening on/.test(log)) { clearTimeout(timer); accept(); }
  }
  browser.stdout.on("data", chunk); browser.stderr.on("data", chunk);
  browser.once("error", e => { clearTimeout(timer); reject(e); });
  browser.once("exit", code => { clearTimeout(timer); reject(new Error(`Firefox exited before connection (${code}): ${log.slice(-1000)}`)); });
});
function call(method, params = {}) {
  return new Promise((accept, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`BiDi timeout: ${method}`)); }, 15000);
    pending.set(id, { accept, reject, timer });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
let context;
async function js(expression) {
  const result = await call("script.evaluate", { expression, target: { context }, awaitPromise: true });
  if (result.type !== "success") throw new Error(`Browser evaluation failed: ${result.exceptionDetails?.text ?? JSON.stringify(result)}`);
  return result.result.value;
}
async function check(expression, label) {
  const until = Date.now() + 7000;
  while (Date.now() < until) {
    if (await js(expression)) { results.push(label); return; }
    await sleep(30);
  }
  throw new Error(`UI assertion failed: ${label}`);
}
async function click(text, scope = "body") {
  await js(`(() => {
    const root = document.querySelector(${JSON.stringify(scope)});
    const button = [...root.querySelectorAll("button")].find(b => b.textContent.trim() === ${JSON.stringify(text)} && b.getClientRects().length);
    if (!button || button.disabled) throw new Error("Missing/enabled button: " + ${JSON.stringify(text)});
    button.click(); return true;
  })()`);
}
async function field(selector, value) {
  await js(`(() => {
    const node = document.querySelector(${JSON.stringify(selector)});
    if (!node) throw new Error("Missing input");
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), "value").set.call(node, ${JSON.stringify(value)});
    node.dispatchEvent(new Event("input", { bubbles: true }));
    node.dispatchEvent(new Event("change", { bubbles: true })); return true;
  })()`);
}
async function upload(selector, value) {
  await js(`(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([${JSON.stringify(JSON.stringify(value))}], "profile.json", { type: "application/json" }));
    const input = document.querySelector(${JSON.stringify(selector)}); input.files = transfer.files;
    input.dispatchEvent(new Event("change", { bubbles: true })); return true;
  })()`);
}
async function key(value) {
  await call("input.performActions", { context, actions: [{ type: "key", id: "keyboard", actions: [{ type: "keyDown", value }, { type: "keyUp", value }] }] });
}
async function screenshot(name) {
  await js("window.scrollTo(0, 0); true");
  await sleep(200); // Capture settled styles rather than an in-progress UI transition.
  const result = await call("browsingContext.captureScreenshot", { context, origin: "viewport" });
  await writeFile(join(output, `${name}.png`), Buffer.from(result.data, "base64"));
}
try {
  await ready;
  socket = new WebSocket(`ws://127.0.0.1:${debugPort}/session`);
  socket.addEventListener("message", event => {
    const message = JSON.parse(event.data);
    if (message.method === "log.entryAdded" && message.params.level === "error") browserErrors.push(message.params.text);
    if (!message.id || !pending.has(message.id)) return;
    const handler = pending.get(message.id); pending.delete(message.id); clearTimeout(handler.timer);
    if (message.type === "error") handler.reject(new Error(`${message.error}: ${message.message}`));
    else handler.accept(message.result);
  });
  await new Promise((r, reject) => { socket.addEventListener("open", r, { once: true }); socket.addEventListener("error", reject, { once: true }); });
  await call("session.new", { capabilities: {} });
  await call("session.subscribe", { events: ["log.entryAdded"] });
  context = (await call("browsingContext.create", { type: "tab" })).context;
  await call("browsingContext.setViewport", { context, viewport: { width: 1380, height: 1000 } });
  const url = `http://127.0.0.1:${server.address().port}/`;
  await call("browsingContext.navigate", { context, url, wait: "complete" });
  await check(`document.querySelector("#page-system:not([hidden]) .cpu-dial") && document.querySelector(".source-preview")`, "system dashboard and explicit preview status");
  await screenshot("system");
  await field('[aria-label="Temperature unit"]', "C");
  await check(`document.querySelector(".hero-readouts").textContent.includes("°C")`, "Celsius applies to dashboard");
  await js(`document.getElementById("nav-system").focus(); true`);
  await key("\uE015"); // ArrowDown
  await check(`document.activeElement.id === "nav-keyboard" && !document.getElementById("page-keyboard").hidden`, "keyboard navigation switches accessible pages");
  await check(`document.querySelectorAll("#page-keyboard .keyboard-key").length > 100`, "mapped keyboard rendered");
  await click("WASD"); await click("Paint selection");
  await field('[aria-label="Keyboard brightness"]', "65");
  await click("Apply to keyboard");
  await check(`document.querySelector(".lighting-runtime").textContent.includes("Lighting scene applied")`, "explicit scene application succeeds in preview");
  await field('[aria-label="Lighting profile name"]', "Gaming");
  await js(`[...document.querySelectorAll("#page-keyboard button")].find(b => b.textContent === "Save profile").focus(); true`);
  await click("Save profile");
  await check(`!!document.querySelector("dialog[open]")`, "lighting save opens review dialog");
  await key("\uE00C"); // Escape
  await check(`!document.querySelector("dialog[open]")`, "Escape dismisses modal");
  await check(`document.activeElement.textContent === "Save profile"`, "dialog restores trigger focus");
  await click("Save profile"); await click("Save preset", "dialog");
  await check(`document.querySelector(".saved-profiles").textContent.includes("Gaming")`, "lighting preset saved");
  await screenshot("keyboard");
  await click("Keyboard effect");
  for (const [label, id] of [["Wave", "wave"], ["Breath", "breathing"], ["Scan", "scan"], ["Blink", "blink"], ["Random", "random"], ["Snake", "snake"], ["Rainbow", "rainbow"]]) {
    const selector = `.effect-option`;
    await js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(selector)})].find(b => b.querySelector("strong").textContent === ${JSON.stringify(label)}); b.click(); return true; })()`);
    const running = await js(`!!document.querySelector(".header-controls .danger-button")`);
    await click(running ? "Update effect" : "Start effect");
    await check(`document.querySelector(".lighting-runtime").textContent.includes(${JSON.stringify(`Running: ${id} · speed 5 · brightness 65%`)})`, `${label} effect uses requested settings in preview`);
  }
  await js(`document.getElementById("nav-system").click(); true`);
  await js(`document.getElementById("nav-keyboard").click(); true`);
  await check(`document.querySelector(".lighting-runtime").textContent.includes("Running: rainbow")`, "effect state survives navigation");
  await click("Stop lighting");
  await check(`document.querySelector(".lighting-runtime").textContent.includes("No software effect running")`, "global Stop works after navigation");
  await js(`document.getElementById("nav-flexikey").click(); true`);
  await field('[aria-label="Flexikey profile name"]', "Work");
  await click("New", "#page-flexikey");
  await check(`document.querySelector(".macro-editor").textContent.includes("Source key")`, "Flexikey profile creation opens mapping editor");
  await field('[aria-label="Macro action value"]', "KEY_LEFTCTRL,KEY_C");
  await click("Save mapping");
  await check(`document.querySelector(".mapping-list").textContent.includes("KEY_LEFTCTRL")`, "Express Key mapping persists");
  await click("Set active");
  await click("Enable engine");
  await check(`document.querySelector(".engine-control").textContent.includes("Disable engine")`, "explicit preview engine enable");
  await click("Disable engine");
  await field('[aria-label="Flexikey profile name"]', "Office");
  await click("Rename", "#page-flexikey");
  await check(`document.querySelector(".profile-list").textContent.includes("Office") && document.querySelector(".mapping-list").textContent.includes("KEY_LEFTCTRL")`, "profile rename preserves mappings");
  await upload('[aria-label="Import Flexikey profile"]', { name: "Imported", mappings: { KEY_B: { type: "text", text: "Hello" } } });
  await check(`document.querySelector("dialog[open]")?.textContent.includes("Import Flexikey profile")`, "Flexikey import previews mappings");
  await click("Confirm", "dialog");
  await check(`document.querySelector(".profile-list").textContent.includes("Imported") && document.querySelector(".engine-control").textContent.includes("Enable engine")`, "import does not start engine");
  await check(`document.querySelector('[aria-label="Macro source key"]').value === "KEY_B" && document.querySelector('[aria-label="Macro action value"]').value === "Hello"`, "imported profile editor shows its own mapping, not stale fields");
  await screenshot("flexikey");
  await upload('[aria-label="Import Flexikey profile"]', { name: "Bad", mappings: { KEY_B: { type: "unknown" } } });
  await check(`document.querySelector("#page-flexikey .error-text")?.textContent.includes("Unknown mapping action") && !document.querySelector("dialog[open]")`, "invalid import is rejected before confirmation or storage");
  await click("Delete", "#page-flexikey");
  await click("Cancel", "dialog");
  await check(`document.querySelector(".profile-list").textContent.includes("Imported")`, "delete confirmation cancellation preserves profile");
  await js(`document.getElementById("nav-system").click(); true`);
  await click("Fixed 30%");
  await check(`document.querySelector("dialog[open]")?.textContent.includes("not a temperature-aware quiet curve")`, "fixed fan request requires warning confirmation");
  await key("\uE00C");
  await check(`!document.querySelector("dialog[open]")`, "fan confirmation can be cancelled with Escape");
  await call("browsingContext.reload", { context, wait: "complete" });
  await check(`document.querySelector('[aria-label="Temperature unit"]').value === "C"`, "unit preference survives reload");
  await js(`document.getElementById("nav-keyboard").click(); true`);
  await check(`document.querySelector('[aria-label="Keyboard brightness"]').value === "65" && document.querySelector(".saved-profiles").textContent.includes("Gaming")`, "lighting draft and preset survive reload");
  await check(`!document.querySelector(".header-controls .danger-button")`, "reload does not automatically start an effect");
  await js(`(() => {
    window.__originalCreateURL = URL.createObjectURL;
    window.__originalAnchorClick = HTMLAnchorElement.prototype.click;
    URL.createObjectURL = blob => {
      blob.text().then(text => { window.__exportedJson = text; });
      return window.__originalCreateURL.call(URL, blob);
    };
    HTMLAnchorElement.prototype.click = function () {
      if (this.download) { window.__exportedName = this.download; return; }
      return window.__originalAnchorClick.call(this);
    };
    return true;
  })()`);
  await click("Export JSON", "#page-keyboard");
  await check(`window.__exportedName === "Gaming.json" && JSON.parse(window.__exportedJson).brightness === 65`, "lighting JSON export contains the selected native preset");
  await js(`URL.createObjectURL = window.__originalCreateURL; HTMLAnchorElement.prototype.click = window.__originalAnchorClick; true`);
  await call("browsingContext.setViewport", { context, viewport: { width: 600, height: 900 } });
  await check(`document.documentElement.scrollWidth <= window.innerWidth + 1`, "responsive layout confines keyboard scrolling");
  await screenshot("keyboard-narrow");
  assert.deepEqual(browserErrors, [], "browser JavaScript errors");
  await writeFile(join(output, "result.json"), JSON.stringify({ passed: results.length, assertions: results, browserErrors }, null, 2));
  console.log(`Browser assertions passed: ${results.length}`);
  console.log(`Screenshots and receipt: ${output}`);
} finally {
  for (const item of pending.values()) { clearTimeout(item.timer); item.reject(new Error("Browser test cleanup")); }
  pending.clear();
  socket?.close();
  browser.kill("SIGTERM");
  await Promise.race([new Promise(r => browser.once("exit", r)), sleep(2000)]);
  if (browser.exitCode === null) browser.kill("SIGKILL");
  await new Promise(r => server.close(r));
  await rm(profile, { recursive: true, force: true }); // Only this run's mkdtemp browser profile.
}

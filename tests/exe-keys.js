// Windows-app check (run on Linux under Xvfb): the real Electron app with its network bridge.
// A local HTTPS server stands in for the AI services (hostnames mapped to 127.0.0.1), so pasting keys,
// sorting them and checking them all go through the same path as on Tracy's PC, without spending credits.
//   cd desktop && npm install && cd ../tests && xvfb-run -a node exe-keys.js
const path = require("path");
const fs = require("fs");
const https = require("https");
const os = require("os");
const { execFileSync } = require("child_process");
const { _electron } = require("playwright");
const DESK = path.join(__dirname, "../desktop");
const ELECTRON = require(path.join(DESK, "node_modules/electron"));
const OUT = (f) => path.join(__dirname, "out", f);
const K = {
  ant: "sk-ant-api03-" + "a".repeat(80), antBad: "sk-ant-api03-" + "b".repeat(80),
  oai: "sk-proj-" + "Xy7".repeat(30), xi: "sk_" + "0123456789abcdef".repeat(3), px: "P".repeat(20) + "q1".repeat(18),
  google: "AIza" + "S".repeat(35), antBroke: "sk-ant-api03-" + "c".repeat(80),
};
const GOOD = new Set([K.ant, K.oai, K.xi, K.px, K.google]);
let fails = 0;
const check = (name, ok, extra = "") => { console.log((ok ? "ok   " : "FAIL ") + name, extra); if (!ok) fails++; };
const hits = [];
(async () => {
  execFileSync(process.execPath, [path.join(__dirname, "../web/build.mjs")], { stdio: "ignore" });
  fs.mkdirSync(path.join(DESK, "app"), { recursive: true });
  fs.copyFileSync(path.join(__dirname, "../web/dist/content-factory.html"), path.join(DESK, "app/index.html"));
  // self-signed certificate for the service names
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cfexe-"));
  const HOSTS = ["api.anthropic.com", "api.openai.com", "api.elevenlabs.io", "api.pexels.com", "generativelanguage.googleapis.com", "api.github.com"];
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", path.join(tmp, "k.pem"), "-out", path.join(tmp, "c.pem"), "-days", "2", "-subj", "/CN=cf-test", "-addext", "subjectAltName=" + HOSTS.map((h) => "DNS:" + h).join(",")], { stdio: "ignore" });
  const srv = https.createServer({ key: fs.readFileSync(path.join(tmp, "k.pem")), cert: fs.readFileSync(path.join(tmp, "c.pem")) }, (req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const h = req.headers;
      const key = h["x-api-key"] || h["xi-api-key"] || h["x-goog-api-key"] || String(h.authorization || "").replace(/^Bearer /, "");
      hits.push(`${req.method} ${h.host}${req.url.split("?")[0]} key=${key.slice(0, 10)}`);
      if (key === K.antBroke) { res.writeHead(400, { "content-type": "application/json" }); return res.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits." } })); }
      if (/chat\/completions/.test(req.url) && /gpt-4\.1/.test(body)) { res.writeHead(404, { "content-type": "application/json" }); return res.end(JSON.stringify({ error: { message: "The model `gpt-4.1-mini` does not exist or you do not have access to it.", code: "model_not_found" } })); }
      const ok = GOOD.has(key);
      res.writeHead(ok ? 200 : 401, { "content-type": "application/json" });
      if (!ok) return res.end(JSON.stringify({ error: { message: "invalid x-api-key" } }));
      if (/anthropic/.test(h.host)) return res.end(JSON.stringify({ content: [{ type: "text", text: "ok" }], usage: { input_tokens: 1, output_tokens: 1 } }));
      if (/googleapis/.test(h.host)) return res.end(JSON.stringify({ models: [{ name: "models/gemini-3-flash", supportedGenerationMethods: ["generateContent"] }] }));
      if (/elevenlabs/.test(h.host)) return res.end(JSON.stringify({ voices: [{ voice_id: "v1", name: "Test" }] }));
      if (/chat\/completions/.test(req.url)) return res.end(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }], usage: { prompt_tokens: 5, completion_tokens: 5 } }));
      if (/openai/.test(h.host)) return res.end(JSON.stringify({ data: [{ id: "gpt-4.1-mini", shutdown_date: "2027-01-14" }, { id: "gpt-6-luna" }, { id: "gpt-6" }, { id: "gpt-6-luna-2026-10-01" }, { id: "gpt-image-2" }, { id: "gpt-4o-mini-tts" }] }));
      res.end(JSON.stringify({ photos: [] }));
    });
  });
  await new Promise((r) => srv.listen(443, "127.0.0.1", r));

  const app = await _electron.launch({
    executablePath: ELECTRON, cwd: DESK,
    args: [path.join(DESK, "main.js"), "--no-sandbox", "--host-resolver-rules=" + HOSTS.map((h) => `MAP ${h} 127.0.0.1`).join(","), "--ignore-certificate-errors", `--user-data-dir=${path.join(tmp, "profile")}`],
    env: { ...process.env, HTTPS_PROXY: "", https_proxy: "", HTTP_PROXY: "", http_proxy: "", NO_PROXY: "*", ELECTRON_DISABLE_SECURITY_WARNINGS: "1" },
    timeout: 60000,
  });
  const w = await app.firstWindow();
  w.on("pageerror", (e) => console.log("PAGEERROR", e.message));
  w.on("console", (m) => m.type() === "error" && console.log("   console:", m.text().slice(0, 200)));
  await w.waitForSelector("nav .link", { timeout: 60000 });
  check("running in the Windows app (bridge on)", await w.evaluate(() => !!window.cfNet && !!window.__cfNetBridged));
  await w.click("nav .link:has-text('Connect')"); await w.waitForTimeout(500);
  const paste = `OPENAI_API_KEY=${K.oai}\nclaude: ${K.ant}\n${K.xi}\n${K.px}\n${K.google}`;
  await w.fill("textarea[placeholder*='paste here']", paste);
  await w.click("button:has-text('Add key')");
  await w.waitForSelector("text=/Used for/", { timeout: 30000 }); await w.waitForTimeout(4000);
  const lines = await w.$$eval(".card .small[style*='border-radius:10px']", (els) => els.map((e) => e.textContent.trim()));
  for (const t of lines) console.log("   -", t.slice(0, 140));
  const saved = await w.evaluate(() => JSON.parse(localStorage.getItem("cf-keys") || "{}"));
  for (const [n, v] of [["ANTHROPIC_API_KEY", K.ant], ["OPENAI_API_KEY", K.oai], ["ELEVENLABS_API_KEY", K.xi], ["PEXELS_API_KEY", K.px], ["GEMINI_API_KEY", K.google]]) check("sorted + saved " + n, saved[n] === v);
  const page = await w.innerText("main, body");
  check("no 'rejected' / 'couldn't reach' for good keys", !/rejected|Couldn't reach/i.test(page), (page.match(/.*(rejected|Couldn't reach).*/i) || [""])[0]);
  check("each service was really called through the bridge", ["api.anthropic.com", "api.openai.com", "api.elevenlabs.io", "api.pexels.com", "generativelanguage.googleapis.com"].every((h) => hits.some((x) => x.includes(h))));
  console.log("   calls:", [...new Set(hits)].join(" | "));
  await w.screenshot({ path: OUT("exe-keys.png"), fullPage: true });

  // a wrong key must say so plainly
  hits.length = 0;
  await w.fill("textarea[placeholder*='paste here']", K.antBad);
  await w.click("button:has-text('Add key')"); await w.waitForTimeout(4000);
  const page2 = await w.innerText("body");
  check("bad key is called out", /rejected/i.test(page2), (page2.match(/.*rejected.*/i) || [""])[0].slice(0, 120));

  // a key with no money on it says so (instead of "rejected")
  await w.fill("textarea[placeholder*='paste here']", K.antBroke);
  await w.click("button:has-text('Add key')"); await w.waitForTimeout(4000);
  const page3 = await w.innerText("body");
  check("no-credit key is explained", /no credit yet/i.test(page3), (page3.match(/.*no credit.*/i) || [""])[0].slice(0, 140));
  // OpenAI models: newest ones picked from the account, old retired ones skipped
  const om = await w.evaluate(() => JSON.parse(localStorage.getItem("cf-openai-models") || "null"));
  check("OpenAI models picked from the account", om?.cheap === "gpt-6-luna" && om?.quality === "gpt-6", JSON.stringify(om));
  await w.evaluate(() => localStorage.setItem("cf-openai-models", JSON.stringify({ cheap: "gpt-4.1-mini", quality: "gpt-4.1" })));
  const r = await w.evaluate(async () => { const p = window.__cf.providers?.openai || null; return p ? (await p.complete({ tier: "cheap", system: "s", prompt: "p", maxTokens: 5 })).model : "no handle"; });
  check("retired model recovers by itself", r === "gpt-6-luna", r);

  // keys survive a restart of the .exe
  await app.close();
  const app2 = await _electron.launch({ executablePath: ELECTRON, cwd: DESK, args: [path.join(DESK, "main.js"), "--no-sandbox", `--user-data-dir=${path.join(tmp, "profile")}`], env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: "1" } });
  const w2 = await app2.firstWindow(); await w2.waitForSelector("nav .link", { timeout: 60000 });
  const saved2 = await w2.evaluate(() => Object.keys(JSON.parse(localStorage.getItem("cf-keys") || "{}")));
  check("keys still there after reopening the app", ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "ELEVENLABS_API_KEY"].every((k) => saved2.includes(k)), saved2.join(","));
  await app2.close();
  srv.close();
  console.log(fails ? `${fails} FAILED` : "all checks passed");
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("FAIL", e.message); process.exit(1); });

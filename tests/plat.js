const path = require("path");
const APP = require("url").pathToFileURL(path.join(__dirname, "../web/dist/content-factory.html")).href;
const OUT = (f) => path.join(__dirname, "out", f);
// Platforms + the user's own formats + series outlines.
// TikTok, YouTube Shorts and Snapchat at Auto length: each video gets its platform's own best length.
// A saved format and a saved series go into the prompts, and a second batch carries on the episodes.
const { chromium } = require("playwright");
const LINES = (n, w) => Array.from({ length: n }, (_, i) => `Line ${i + 1}: ` + Array.from({ length: w }, (_, j) => "word" + j).join(" ") + ".");
const prompts = [];
let fails = 0;
const check = (name, ok, extra = "") => { console.log((ok ? "ok   " : "FAIL ") + name, extra); if (!ok) fails++; };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 1100 } });
  await ctx.addInitScript(() => {
    if (!localStorage.getItem("cf-init")) {
      localStorage.setItem("cf-init", "1");
      localStorage.setItem("cf-keys", JSON.stringify({ ANTHROPIC_API_KEY: "sk-ant-test-123456" }));
      localStorage.setItem("cf-roles", JSON.stringify({ writer: "anthropic", voice: "no-voice", visuals: "offline-cards" }));
    }
  });
  let ep = 0;
  await ctx.route("https://api.anthropic.com/**", async (route) => {
    const body = JSON.parse(route.request().postData() || "{}");
    const t = (body.system || "") + "\n" + body.messages.map((m) => (typeof m.content === "string" ? m.content : m.content.map((c) => c.text || "").join(""))).join("\n");
    prompts.push(t);
    let out;
    if (body.max_tokens === 1) out = "ok";
    else if (/Design a style/.test(t)) out = JSON.stringify({ name: "Live updates", emoji: "📱", description: "Real-time horror updates", hookStyle: "timestamp", structure: "update, worse, cliffhanger", visualStyle: "dark phone flash photos", voiceStyle: "nervous whisper", captionStyle: "clean-white", musicStyle: "dark-drone", lengthSec: 40 });
    else if (/video ideas|NEXT \d+ episodes/.test(t)) { const n = Number((t.match(/NEXT (\d+) episodes/) || t.match(/Give (\d+)/) || [])[1] || 1); out = JSON.stringify({ ideas: Array.from({ length: n }, () => (++ep, { title: `Ep ${ep}: the mask moves`, angle: `Episode ${ep} happens` })) }); }
    else if (/Score 1-10/.test(t)) out = JSON.stringify({ hook: 8, pacing: 8, escalation: 8, ending: 8, rules: 9, issues: [], pass: true });
    else if (/image prompt/.test(t)) { const n = Number((t.match(/exactly (\d+) items/) || [])[1] || 5); out = JSON.stringify({ scenes: Array.from({ length: n }, (_, i) => ({ visual: "dark hallway " + i, search: "hallway" })) }); }
    else { const sec = Number((t.match(/Length: (\d+)s/) || [])[1] || 40); out = JSON.stringify({ title: "Update 4", lines: LINES(Math.round(sec / 3.5), 7), caption: "It moved again", hashtags: ["#horror"] }); }
    await route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ content: [{ type: "text", text: out }], usage: { input_tokens: 100, output_tokens: 100 } }) });
  });
  const p = await ctx.newPage(); p.on("pageerror", (e) => console.log("PAGEERROR", e.message));
  await p.goto(APP); await p.waitForSelector("text=GENERATE VIDEOS"); await p.waitForTimeout(600);

  // Sora is gone from Connect AI
  await p.click("nav .link:has-text('Connect')"); await p.waitForTimeout(400);
  check("no Sora on Connect page", !(await p.isVisible("text=Sora")));
  await p.click("nav .link:has-text('Make')"); await p.waitForTimeout(300);

  // main platforms up front, the rest folded away
  for (const n of ["TikTok", "YouTube Shorts", "Snapchat Spotlight"]) check("main chip " + n, await p.isVisible(`button.chip:has-text('${n}')`));
  check("Douyin folded under More", !(await p.isVisible("button.chip:has-text('Douyin')")));

  // save a format
  await p.fill("textarea >> nth=0", "Make 2 episodes");
  check("no second content box", !(await p.isVisible("text=What type of content?")));
  await p.click("button.chip:has-text('New format')");
  await p.fill("input[placeholder='e.g. Live updates horror']", "Live updates horror");
  await p.fill("textarea >> nth=1", "Open with a timestamp like Update 4 - 2:13 AM. Nervous whisper. End on a cliffhanger.");
  await p.click("button:has-text('Save format')"); await p.waitForTimeout(300);
  check("format chip shown", await p.isVisible("button.chip:has-text('⭐ Live updates horror')"));
  check("format saved", (await p.evaluate(() => JSON.parse(localStorage.getItem("cf-formats") || "[]"))).length === 1);

  // new series
  await p.click("button.chip:has-text('New series')");
  await p.fill("input[placeholder^='Series name']", "The Red Mask");
  await p.fill("textarea[placeholder^='Who it']", "Entity: a red tengu mask. Rule: never look up at the roof. Victim 1: Daniel, 23, Gifu.");
  await p.click("button:has-text('Save series')"); await p.waitForTimeout(300);
  check("series chip on", await p.isVisible("button.chip.on:has-text('The Red Mask')"));

  // platforms, Auto length
  for (const n of ["TikTok", "YouTube Shorts", "Snapchat Spotlight"]) await p.click(`button.chip:has-text('${n}')`);
  const lens = await p.$$eval(".plat-lens .badge", (els) => els.map((e) => e.textContent.trim()));
  console.log("   length badges:", lens.join(" | "));
  check("per-platform lengths shown", lens.some((x) => /TikTok: 70–90/.test(x)) && lens.some((x) => /YouTube: 30–60/.test(x)) && lens.some((x) => /Snapchat: 70–90/.test(x)));
  await p.screenshot({ path: OUT("p1-home.png"), fullPage: true });

  await p.click("text=GENERATE VIDEOS");
  await p.waitForSelector("text=All done", { timeout: 400000 });
  let vs = await p.evaluate(async () => (await window.__cf.db.all("videos")).map((v) => ({ platform: v.platform, title: v.title, secs: v.steps.final_check.output?.seconds })));
  for (const v of vs) console.log("   VIDEO", v.platform, v.title, v.secs?.toFixed(1) + "s");
  check("6 videos (2 episodes x 3 platforms)", vs.length === 6);
  const byPlat = (id) => vs.filter((v) => v.platform === id).map((v) => v.secs);
  check("TikTok over 1 min", byPlat("tiktok").every((s) => s > 61));
  check("Snapchat over 1 min", byPlat("snapchat").every((s) => s >= 60));
  check("Shorts shorter than TikTok", Math.max(...byPlat("youtube")) < Math.min(...byPlat("tiktok")));
  const sp = prompts.filter((x) => /Hook style/.test(x));
  check("script prompt has format rules", sp.every((x) => /Format rules from the user[\s\S]*cliffhanger/.test(x)));
  check("script prompt has outline", sp.every((x) => /Series outline from the user[\s\S]*tengu/.test(x)));
  check("ideas start at episode 1", prompts.some((x) => /NEXT 2 episodes/.test(x) && /Start from episode 1/.test(x)));
  const proj = await p.evaluate(async () => (await window.__cf.db.all("projects"))[0]);
  check("project keeps series + format", proj.seriesName === "The Red Mask" && /cliffhanger/.test(proj.formatNote));

  // second batch carries on
  await p.click("nav .link:has-text('Make')"); await p.waitForTimeout(400);
  await p.fill("textarea >> nth=0", "Make 1 episode");
  await p.click("button.chip:text-is('1')");
  check("format still picked", await p.isVisible("button.chip.on:has-text('⭐ Live updates horror')"));
  check("series still picked", await p.isVisible("button.chip.on:has-text('The Red Mask')"));
  const n0 = prompts.length;
  await p.click("text=GENERATE VIDEOS");
  await p.waitForSelector("text=All done", { timeout: 400000 });
  const ip = prompts.slice(n0).find((x) => /NEXT 1 episodes/.test(x)) || "";
  check("next batch continues after Ep 2", /Episodes already made/.test(ip) && /Ep 2:/.test(ip), ip.match(/Episodes already made[^]*?\n\n?/)?.[0]?.slice(0, 120));
  vs = await p.evaluate(async () => (await window.__cf.db.all("videos")).map((v) => v.title));
  check("Ep 3 made", vs.some((t) => /Ep 3/.test(t)));
  await p.screenshot({ path: OUT("p2-project.png"), fullPage: true });
  console.log(fails ? `${fails} FAILED` : "all checks passed");
  await b.close();
})();

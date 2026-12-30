const { chromium } = require(process.env.PW_PATH || "playwright"),
  fs = require("node:fs"),
  assert = require("node:assert/strict"),
  path = require("node:path");
const lab = require("node:child_process").spawn(
  "python",
  ["-Bu", path.join(__dirname, "lab.py")],
  { stdio: ["pipe", "pipe", "inherit"] },
);
const stream = require("readline")
  .createInterface({ input: lab.stdout })
  [Symbol.asyncIterator]();
async function ask(x) {
  if (x !== undefined) lab.stdin.write(JSON.stringify(x) + "\n");
  return JSON.parse((await stream.next()).value);
}
const out = path.resolve(process.argv[2] || "checks/onboarding");
fs.mkdirSync(out, { recursive: true });
const log = (...v) => {
  console.log(...v);
  fs.appendFileSync(path.join(out, "trace.txt"), v.join(" ") + "\n");
};
const now = () => Math.round(performance.now());
(async () => {
  const base = await ask(),
    b = await chromium.launch({ headless: true }),
    c = await b.newContext({
      isMobile: true,
      hasTouch: true,
      viewport: { width: 390, height: 844 },
    }),
    p = await c.newPage();
  p.setDefaultTimeout(7500);
  p.on("pageerror", (e) => log("JS error", e.message));
  const get = (s) => p.locator(s),
    click = (s) => get(s).click(),
    fill = (s, t) => get(s).fill(t),
    txt = (s) => get(s).innerText(),
    snap = async (n) => {
      await p.screenshot({
        path: path.join(out, n + ".png"),
        fullPage: true,
        animations: "disabled",
      });
      log(
        n,
        "overflow",
        await p.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        ),
      );
    },
    sleep = (t) => p.waitForTimeout(t);
  try {
    const d = await ask({});
    assert.match(d.pairing_code, /^[A-Z]{4}$/);
    log("screen code length", d.pairing_code.length);
    const t = now();
    await p.goto(base + "/portal/login.html#pair");
    await click("[data-t=register]");
    await fill("#email", "newuser@example.invalid");
    await click("#sendCode");
    await get("#msg").filter({ hasText: "Check your inbox" }).waitFor();
    log("entry through mail capture ms", now() - t);
    await snap("01-register");
    const code = await ask("mail");
    await fill("#code", code === "000000" ? "111111" : "000000");
    await fill("#password", "ExampleOnly#Demo123");
    await click("#submit");
    await get("#msg")
      .filter({ hasText: /invalid|wrong|incorrect|expired|code/i })
      .waitFor();
    log("bad email code", await txt("#msg"));
    await fill("#code", code);
    let t1 = now();
    await click("#submit");
    await get("#bindCode").waitFor();
    log(
      "register to bind ms",
      now() - t1,
      "placeholder",
      await get("#bindCode").getAttribute("placeholder"),
    );
    assert.match(await get("#bindCode").getAttribute("placeholder"), /WXYZ/);
    await snap("02-pair");
    await p.setViewportSize({ width: 320, height: 660 });
    await fill("#bindCode", "123456");
    await click("#bindGo");
    await get("#bindStatus")
      .filter({ hasNotText: /Pairing your/ })
      .waitFor();
    log("wrong code:", await txt("#bindStatus"));
    await snap("03-wrong");
    await fill("#bindCode", d.pairing_code.toLowerCase());
    await fill("#bindName", "Desk");
    t1 = now();
    await click("#bindGo");
    await get("#setupCoach").waitFor();
    log("bind to guide ms", now() - t1, "url", new URL(p.url()).hash);
    await snap("04-guide");
    let x = await ask({});
    assert.equal(x.pairing_bound, true);
    log("bound on next sync", x.pairing_bound);
    for (let i = 0; i < 3; i++) {
      log("guide", await txt("#coachTitle"));
      await click("[data-coach=next]");
      await sleep(300);
    }
    await p.setViewportSize({ width: 390, height: 844 });
    await p.goto(base + "/#device");
    await get("#overviewConnection").waitFor();
    log("first state", await txt("#overviewConnection"));
    await snap("05-online");
    const setPage = async (name) => {
      const r = p.waitForResponse((r) =>
        r.url().includes("/api/v1/admin/page?"),
      );
      let start = now();
      await click("#quick [data-p=" + name + "]");
      const data = await (await r).json();
      log("page saved", name, "ms", now() - start);
      return { start, rev: data.rev };
    };
    const r = await setPage("weather");
    await sleep(450);
    x = await ask({ page: "clock" });
    log("device received", x.pages?.current, x.rev === r.rev);
    await ask({ page: "weather", rev: r.rev });
    await get("#pageStatus")
      .filter({ hasText: /Confirmed/ })
      .waitFor();
    log("confirmed ms including fake 450ms", now() - r.start);
    await snap("06-confirmed");
    assert.ok((await get("#bindCode").count()) === 0);
    await c.setOffline(true);
    await sleep(6900);
    log(
      "phone disconnected 6.9s",
      await txt("#overviewConnection"),
      await txt("#devText"),
    );
    assert.equal(await txt("#overviewConnection"), "Status unknown");
    assert(await get("#pageStatus").isHidden());
    await snap("07-phone-offline");
    await c.setOffline(false);
    await sleep(3400);
    for (let age of [21, 96, 126]) {
      const db = await ask({ age });
      await sleep(3400);
      log("aged", age, "db", db, "UI", await txt("#overviewConnection"));
      assert.equal(
        await txt("#overviewConnection"),
        age === 21 ? "Sync delayed" : "Offline",
      );
      if (age === 96 || age === 126) await snap("08-age-" + age);
    }
    const off = await setPage("calendar");
    await sleep(1200);
    log("saved offline", await txt("#pageStatus"));
    t1 = now();
    x = await ask({ page: "weather" });
    log(
      "reconnection payload",
      x.pages?.current,
      "revision",
      x.rev,
      "requested",
      off.rev,
    );
    assert.equal(x.pages.current, "calendar");
    await ask({ page: "calendar", rev: x.rev });
    await get("#overviewConnection")
      .filter({ hasText: /^Online$/ })
      .waitFor();
    log("recovered ms", now() - t1, await txt("#pageStatus"));
    await snap("09-recovered");
    assert.match(
      await txt("#pageStatus"),
      /Confirmed|Display reports this page/,
    );
    let delay = 1500;
    await p.route("**/api/v1/admin/page?*", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, delay));
      await route.continue();
    });
    await click("#quick [data-p=weather]");
    await click("#quick [data-p=clock]");
    await click("#quick [data-p=calendar]");
    await sleep(3400);
    x = await ask({});
    log("3 taps, 1.5s write, final", x.pages?.current);
    assert.equal(x.pages.current, "calendar");
    const samples = [];
    for (let i = 0; i < 60; i++) {
      let start = performance.now();
      await ask({ rev: x.rev, page: "calendar" });
      samples.push(performance.now() - start);
    }
    samples.sort((a, b) => a - b);
    log(
      "60 syncs p50 p95 max ms",
      ...[29, 56, 59].map((i) => samples[i].toFixed(1)),
    );
    log("COMPLETE");
  } catch (e) {
    log("FAILED", e.message);
    log((await txt("body")).slice(0, 640));
    await snap("error");
    process.exitCode = 1;
  } finally {
    await b.close();
  }
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => lab.stdin.end('"stop"\n'));

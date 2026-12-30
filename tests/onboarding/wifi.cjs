// Simulate a captive portal. No browser requests leave the fixture.
const { chromium } = require(process.env.PW_PATH || "playwright");
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const dir = path.resolve(process.argv[2] || "checks/wifi");
(async () => {
  const browser = await chromium.launch();
  let server;
  try {
    for (const width of [320, 390]) {
      const p = await browser.newPage({
        viewport: { width, height: 740 },
        hasTouch: true,
        isMobile: true,
      });
      p.setDefaultTimeout(5500);
      let step = "ready",
        scans = 0,
        posts = 0,
        attempts = [];
      const ssid = 'Kitchen & "Desk"';
      server = require("node:http").createServer(async (req, res) => {
        res.setHeader("Cache-Control", "no-store");
        if (req.url === "/networks") {
          if (step === "manual") return res.destroy();
          res.setHeader("Content-Type", "application/json");
          return res.end(
            JSON.stringify({
              busy: scans++ === 0,
              names: step === "retry" ? [] : [ssid],
            }),
          );
        }
        if (req.url === "/save" && req.method === "POST") {
          let body = "";
          for await (const chunk of req) body += chunk;
          const args = new URLSearchParams(body);
          attempts.push([
            args.get("network") || args.get("ssid"),
            args.get("pass"),
            args.get("token"),
          ]);
          posts++;
          step = "checking";
          res.writeHead(303, { location: "/" });
          return res.end();
        }
        if (req.url !== "/") {
          res.writeHead(404);
          return res.end();
        }
        const name = step === "manual" ? "ready" : step;
        const body = fs.readFileSync(path.join(dir, name + ".html"), "utf8");
        if (step === "checking") step = posts === 1 ? "retry" : "joined";
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.end(body);
      });
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      const base = "http://127.0.0.1:" + server.address().port + "/";
      async function snap(name) {
        assert.equal(
          await p.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          true,
        );
        await p.screenshot({
          path: path.join(dir, width + "-" + name + ".png"),
          fullPage: true,
        });
      }
      await p.goto(base);
      await p.selectOption("#network", ssid);
      assert(await p.isDisabled("#ssid"));
      await p.fill("#pass", "bad-demo-pass");
      await p.check("#reveal");
      assert.equal(await p.getAttribute("#pass", "type"), "text");
      await p.uncheck("#reveal");
      await snap("wifi");
      await p.click("#wifi button");
      await p.getByText(/up to 25 seconds/).waitFor();
      await p.getByText(/Could not connect/).waitFor();
      assert.equal(await p.inputValue("#ssid"), ssid);
      assert.equal(await p.inputValue("#pass"), "");
      await snap("retry");
      await p.fill("#pass", "good-demo-pass");
      await p.click("#wifi button");
      await p.getByText(/up to 25 seconds/).waitFor();
      await p.locator("#login").waitFor();
      assert.deepEqual(attempts, [
        [ssid, "bad-demo-pass", "sim"],
        [ssid, "good-demo-pass", "sim"],
      ]);
      const login = new URL(await p.getAttribute("#login", "href"));
      assert.equal(login.hash, "#pair");
      assert.equal(login.search, "");
      await snap("joined");
      step = "manual";
      await p.goto(base);
      await p.getByText(/Scan unavailable/).waitFor();
      await p.fill("#ssid", "Hidden");
      assert(await p.isEnabled("#pass"));
      await snap("manual");
      step = "transfer";
      await p.goto(base);
      await p.getByText(/expires in 10 minutes/).waitFor();
      console.log(
        width,
        "PASS: busy scan, retry, masked password, saved network, manual entry, transfer",
      );
      await p.close();
      server.close();
      server = null;
    }
  } finally {
    server?.close();
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

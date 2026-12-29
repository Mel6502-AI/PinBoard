import assert from "node:assert/strict";
import { once } from "node:events";
import { resolve } from "node:path";
import test from "node:test";
import express from "express";
import QRCode from "qrcode";
import { chromium, webkit } from "playwright";

const invite = "https://example-class.trycloudflare.com/join/" + "a".repeat(32);
const button = (page, name) => page.getByRole("button", { name, exact: true });
async function setup(t, engine) {
  const app = express();
  app.use(express.static(resolve("dist/phone")));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const browser = await engine.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 375, height: 812 }, reducedMotion: "reduce" });
  const errors = [];
  t.after(async () => {
    await browser.close();
    server.closeAllConnections();
    server.close();
    assert.deepEqual(errors, []);
  });
  page.setDefaultTimeout(9000);
  page.on("pageerror", e => errors.push(e.message));
  const base = "http://127.0.0.1:" + server.address().port + "/pinboard-mobile/";
  await page.goto(base);
  await button(page, "Scan QR code").waitFor();
  return { page, base };
}

for (const engine of [chromium, webkit]) {
  test(engine.name() + " phone layout, join validation, offline poll, saved round and brainstorm", async t => {
    const { page, base } = await setup(t, engine);
    await page.evaluate(() => document.fonts.ready);
    for (const width of [320, 375, 430, 768]) {
      await page.setViewportSize({ width, height: 810 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    }
    await page.setViewportSize({ width: 375, height: 812 });
    await button(page, "Install").click();
    await page.getByText("iPhone or iPad", { exact: true }).waitFor();
    await button(page, "Got it").click();
    await page.route("https://melvynkui.com/**", route => route.abort());
    for (const origin of ["https://invalid.example", "https://melvynkui.com/sharedboard/live/" + "a".repeat(24)]) {
      await page.getByLabel("Student link").fill(origin + "/join/" + "x".repeat(32));
      await page.getByRole("alert").waitFor({ state: "hidden" });
      await button(page, "Join class").click();
      await page.getByRole("alert").waitFor();
      assert.equal(page.url(), base);
    }
    await page.getByLabel("Student link").fill("http://192.168.5.12:51968/join/" + "m".repeat(32));
    await button(page, "Join class").click();
    await page.getByRole("link", { name: "Open local class" }).waitFor();
    if (engine === chromium) {
      await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
      await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
      await page.context().setOffline(true);
      await page.reload();
    }
    await page.getByRole("button", { name: /Pass the phone/ }).click();
    await page.getByLabel("Question", { exact: true }).fill("Which one?");
    await page.getByLabel("Choice 1").fill("Tea");
    await page.getByLabel("Choice 2").fill("Coffee");
    await button(page, "Start round").click();
    await page.getByText("Tea", { exact: true }).click();
    await button(page, "Record answer").click();
    await button(page, "Next person").click();
    assert.equal(await page.locator("input:checked").count(), 0);
    await page.getByText("Coffee", { exact: true }).click();
    await button(page, "Record answer").click();
    await button(page, "Reveal answers").waitFor();
    await page.reload();
    await page.getByRole("button", { name: /Resume round/ }).click();
    await button(page, "Reveal answers").click();
    assert.deepEqual(await page.locator("progress").evaluateAll(bars => bars.map(bar => bar.value)), [1, 1]);
    await button(page, "Hide answers").click();
    assert.equal(await page.locator("li").count(), 0);
    await button(page, "End round").click();
    await button(page, "Delete round").click();
    await page.getByRole("button", { name: /Pass the phone/ }).click();
    await button(page, "Brainstorm").click();
    await page.getByLabel("Question", { exact: true }).fill("What did you hear?");
    await button(page, "Start round").click();
    for (const word of ["River", "river"]) {
      await page.getByLabel("Your answer").fill(word);
      await button(page, "Record answer").click();
      if (word === "River") await button(page, "Next person").click();
    }
    await button(page, "Reveal answers").click();
    assert.equal(await page.locator("li").count(), 1);
    assert.equal(await page.locator("progress").evaluate(el => el.value), 2);
    await button(page, "End round").click();
    await button(page, "Delete round").click();
    assert.equal(await page.evaluate(() => localStorage.length), 0);
    await page.context().setOffline(false);
    await page.route(invite, route => route.fulfill({ contentType: "text/html", body: "<h1>Class opened</h1>" }));
    await page.getByLabel("Student link").fill(invite);
    await button(page, "Join class").click();
    await page.getByText("Class opened").waitFor();
  });
}

test("the phone scanner reads a QR locally, waits for confirmation and releases the camera", async t => {
  const { page } = await setup(t, chromium);
  const code = await QRCode.toDataURL(invite, { width: 540, margin: 4 });
  await page.evaluate(async src => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 540;
    const image = new Image();
    image.src = src;
    await image.decode();
    const ctx = canvas.getContext("2d");
    const stream = canvas.captureStream(12);
    window.testStream = stream;
    navigator.mediaDevices.getUserMedia = async () => {
      const timer = setInterval(() => {
        if (!stream.active) clearInterval(timer);
        ctx.drawImage(image, 0, 0);
      }, 75);
      return stream;
    };
  }, code);
  await button(page, "Scan QR code").click();
  const target = page.getByRole("link", { name: "Open class" });
  await target.waitFor();
  assert.equal(await target.getAttribute("href"), invite);
  assert.equal(await page.evaluate(() => window.testStream.active), false);
  assert.equal(await page.evaluate(() => localStorage.length), 0);
});

test("a permission sheet keeps the scanner open, leaving the app releases its camera", async t => {
  const { page } = await setup(t, chromium);
  await page.evaluate(() => {
    let invisible = false;
    Object.defineProperty(document, "hidden", { get: () => invisible, configurable: true });
    window.hidePage = hidden => {
      invisible = hidden;
      document.dispatchEvent(new Event("visibilitychange"));
    };
    navigator.mediaDevices.getUserMedia = async options => {
      window.cameraRequest = options;
      window.hidePage(true);
      await new Promise(resolve => { window.acceptCamera = resolve; });
      window.hidePage(false);
      const canvas = document.createElement("canvas");
      const track = canvas.captureStream(12);
      window.testStream = track;
      canvas.getContext("2d").fillRect(0, 0, 40, 40);
      return track;
    };
  });
  await button(page, "Scan QR code").click();
  await page.waitForFunction(() => typeof window.acceptCamera === "function");
  assert.equal(await page.evaluate(() => window.cameraRequest.video.facingMode.exact), "environment");
  assert.equal(await page.evaluate(() => window.cameraRequest.audio), false);
  await page.evaluate(() => window.acceptCamera());
  await page.waitForFunction(() => document.querySelector("video")?.srcObject?.active);
  await page.evaluate(() => window.hidePage(true));
  await button(page, "Scan QR code").waitFor();
  assert.equal(await page.evaluate(() => window.testStream.active), false);
});

test("camera refusal offers a link without asking again", async t => {
  const { page } = await setup(t, webkit);
  await page.evaluate(() => {
    window.asked = 0;
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { async getUserMedia() {
        window.asked++;
        throw new DOMException("Denied", "NotAllowedError");
      } },
    });
  });
  await button(page, "Scan QR code").click();
  await button(page, "Use a link").click();
  await page.getByLabel("Student link").waitFor();
  assert.equal(await page.evaluate(() => window.asked), 1);
});

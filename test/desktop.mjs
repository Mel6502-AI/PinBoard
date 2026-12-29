import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { _electron as electron } from "playwright";

const executablePath = process.env.PINBOARD_EXECUTABLE || resolve("dist/desktop", "PinBoard-" + process.platform + "-" + process.arch,
  process.platform === "win32" ? "PinBoard.exe" : "PinBoard.app/Contents/MacOS/PinBoard");
const button = (page, name) => page.getByRole("button", { name, exact: true });
const link = (page, name) => page.getByRole("link", { name, exact: true });

test("packaged app keeps Studio private and runs a complete practice round in separate windows", { timeout: 240000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), "pinboard-desktop-"));
  let app;
  t.after(async () => {
    await app?.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const errors = [];
  async function launch() {
    app = await electron.launch({
      executablePath, args: ["--pinboard-headless", "--user-data-dir=" + dir],
      timeout: 75000, env: { ...process.env, ELECTRON_ENABLE_LOGGING: "1" },
    });
    app.on("window", page => {
      page.on("pageerror", error => errors.push(error.message));
      page.setDefaultTimeout(25000);
    });
    const page = await app.firstWindow({ timeout: 35000 });
    page.setDefaultTimeout(25000);
    assert.equal(await realpath(await app.evaluate(({ app }) => app.getPath("userData"))), await realpath(dir));
    await page.locator(".starter.brainstorm").waitFor();
    return page;
  }
  async function popup(page, name) {
    const [created] = await Promise.all([app.waitForEvent("window", { timeout: 30000 }), link(page, name).click()]);
    return created;
  }
  const studio = await launch();
  const url = new URL("/api/library", studio.url());
  assert.equal((await fetch(url)).status, 403);
  assert.equal(await studio.evaluate(() => typeof window.require), "undefined");
  const practice = await popup(studio, "Practice");
  await practice.locator(".starter.brainstorm").click();
  await practice.locator("textarea").fill("Which colour?");
  await button(practice, "Create activity").click();
  await button(practice, "Start practice").click();
  const student = await popup(practice, "Open student view");
  await button(student, "Join activity").click();
  assert.notEqual(new URL(student.url()).origin, url.origin);
  assert.equal((await fetch(new URL("/api/library", student.url()))).status, 404);
  const board = await popup(practice, "Open board");
  await student.locator("textarea").fill("Indigo");
  await button(student, "Send answer").click();
  await practice.getByText("Indigo", { exact: true }).waitFor();
  await board.getByText("Answers are hidden", { exact: true }).waitFor();
  await button(practice, "Reveal answers").click();
  await board.getByText("Indigo", { exact: true }).waitFor();
  const previous = student.url();
  await button(practice, "Activity options").click();
  await button(practice.getByRole("dialog"), "Switch session").click();
  await button(practice.getByRole("dialog"), "Start new session").click();
  await student.waitForURL(url => url.origin === new URL(previous).origin && url.href !== previous);
  await student.locator("textarea").fill("Amber");
  assert.equal(await student.getByText("Indigo", { exact: true }).count(), 0);
  await button(student, "Send answer").click();
  await practice.getByText("Amber", { exact: true }).waitFor();
  await button(practice, "End session").click();
  await button(practice.getByRole("dialog"), "End session").click();
  await student.getByText("This link has ended.").waitFor();
  assert.deepEqual(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(w => w.isVisible())), [false, false, false, false]);
  await app.close();
  const restarted = await launch();
  assert.equal(await restarted.getByText("Which colour?").count(), 0);
  const again = await popup(restarted, "Practice");
  await again.getByText("Which colour?").first().waitFor();
  assert.deepEqual(errors, []);
});

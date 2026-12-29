import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import express from "express";
import { chromium, webkit } from "playwright";
import { DesktopRelay } from "../dist/server/desktop-relay.js";
import { createTeacherApp } from "../dist/server/teacher-app.js";
import { createParticipantApp } from "../dist/server/participant-app.js";
import { Lesson } from "../dist/server/lesson.js";

const engine = process.env.PINBOARD_BROWSER === "webkit" ? webkit : chromium;
const button = (page, name) => page.getByRole("button", { name, exact: true });
const link = (page, name) => page.getByRole("link", { name, exact: true });

async function classroom(context, wifi = false, internet) {
  const dir = await mkdtemp(join(tmpdir(), "pinboard-browser-"));
  const databasePath = join(dir, "practice.sqlite");
  const servers = [];
  const browser = await engine.launch({ headless: true });
  const errors = [];
  context.after(async () => {
    await browser.close();
    for (const server of servers) {
      server.closeAllConnections();
      await new Promise(done => server.close(done));
    }
    await rm(dir, { recursive: true, force: true });
    assert.deepEqual(errors, []);
  });

  async function listen(app) {
    app.use(express.static(resolve("dist/client")));
    app.all("/api/{*path}", (_req, res) => res.status(404).json({ error: "not_found" }));
    app.get("/{*path}", (_req, res) => res.sendFile(resolve("dist/client/index.html")));
    const server = app.listen(0, "127.0.0.1");
    servers.push(server);
    await once(server, "listening");
    return "http://127.0.0.1:" + server.address().port;
  }

  const lesson = new Lesson();
  const participants = createParticipantApp({ databasePath, lesson });
  const student = await listen(participants);
  const relay = wifi
    ? new DesktopRelay(participants, internet ?? {
      start: async () => { throw new Error("The Wi-Fi path must not open a tunnel"); },
      stop: async () => {},
    }, () => ["127.0.0.1"])
    : { start: async () => student, stop: async () => {} };
  context.after(() => relay.stop());
  const home = await listen(createTeacherApp({
    databasePath, practice: !wifi, desktop: wifi, relay, participantOrigin: student, lesson,
  }));
  async function page(width, height) {
    const tab = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" });
    tab.setDefaultTimeout(8000);
    tab.on("pageerror", error => errors.push(error.message));
    return tab;
  }
  const teacher = await page(1366, 768);
  const phone = await page(320, 740);
  const board = await page(1280, 800);
  await teacher.goto(home);
  return { teacher, phone, board, home, student, page };
}

async function fits(page) {
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
}

test("practice, submit, moderate, reveal and keep old answers across rounds", async context => {
  const { home, teacher, phone, board } = await classroom(context);
  await teacher.locator(".starter.brainstorm").click();
  await teacher.locator("textarea").fill("Which words did you hear?");
  await button(teacher, "Create activity").click();
  await button(teacher, "Start practice").click();
  await link(teacher, "Open student view").waitFor();
  const session = await (await teacher.request.get(home + "/api/relay/session")).json();
  await board.goto(home + "/board/" + session.activityId);
  await phone.goto(session.joinUrl);
  await button(phone, "Join activity").click();
  for (const word of ["Station", "Platform"]) {
    await phone.locator("textarea").fill(word);
    await button(phone, "Send answer").click();
    await phone.getByText(word, { exact: true }).waitFor();
  }
  await fits(phone);
  await phone.reload();
  await phone.getByText("Platform", { exact: true }).waitFor();
  await button(teacher, "Hide Platform").click();
  await button(teacher, "Show Platform").waitFor();
  await board.getByText("Answers are hidden", { exact: true }).waitFor();
  assert.equal(await board.getByText("Station", { exact: true }).count(), 0);
  await button(teacher, "Reveal answers").click();
  await board.getByText("Station", { exact: true }).waitFor();
  assert.equal(await board.getByText("Platform", { exact: true }).count(), 0);
  await button(teacher, "End session").click();
  await button(teacher.getByRole("dialog"), "End session").click();
  await phone.getByText("This link has ended.").waitFor();
  await button(teacher, "Start practice").click();
  await button(teacher, "Start new session").click();
  await teacher.getByText("Student answers will appear here.").waitFor();
  await teacher.getByLabel("Session results").selectOption({ index: 1 });
  await teacher.getByText("Station", { exact: true }).waitFor();
  await board.getByText("Answers are hidden", { exact: true }).waitFor();
  await phone.goto(home);
  await phone.getByText("Which words did you hear?", { exact: true }).waitFor();
  for (const width of [320, 390, 760]) {
    await phone.setViewportSize({ width, height: 800 });
    await fits(phone);
  }
});

test("a revised vote survives a reload and a teacher edit", async context => {
  const { teacher, phone } = await classroom(context);
  await teacher.locator(".starter.mcq").click();
  await teacher.locator("textarea").fill("Which platform?");
  await teacher.getByLabel("Choice A", { exact: true }).fill("Four");
  await teacher.getByLabel("Choice B", { exact: true }).fill("Six");
  await button(teacher, "Create activity").click();
  await button(teacher, "Start practice").click();
  await phone.goto(await link(teacher, "Open student view").getAttribute("href"));
  await button(phone, "Join activity").click();
  await phone.getByText("Four", { exact: true }).click();
  await button(phone, "Send answer").click();
  await button(phone, "Answer saved").waitFor();
  await phone.getByText("Six", { exact: true }).click();
  await button(phone, "Update answer").click();
  await button(phone, "Answer saved").waitFor();
  await phone.reload();
  await button(phone, "Answer saved").waitFor();
  assert.equal(await phone.getByRole("radio").last().isChecked(), true);
  await link(teacher, "Edit").click();
  assert.equal(await teacher.getByLabel("Choice A", { exact: true }).isDisabled(), true);
  await teacher.locator("textarea").fill("Which platform was announced?");
  await button(teacher, "Save changes").click();
  await teacher.locator(".bar").last().getByText("100%", { exact: true }).waitFor();
  await fits(teacher);
});

test("one Internet scan follows activities and new rounds until the connection ends", async context => {
  let starts = 0, open = false;
  const { teacher, phone, home, student, page } = await classroom(context, true, {
    async start() { starts++; open = true; return "https://lesson.example.invalid"; },
    bindSession: () => open,
    async stop() { open = false; },
  });
  const session = async () => (await teacher.request.get(home + "/api/relay/session")).json();
  const dialog = teacher.getByRole("dialog");
  const second = await (await teacher.request.post(home + "/api/activities", { data: {
    title: "Second question", prompt: "What next?", type: "brainstorm",
    identityMode: "anonymous", entryLimit: 2, maxEntryLength: 30,
  } })).json();
  await teacher.locator(".starter.brainstorm").click();
  await teacher.locator("textarea").fill("Which word?");
  await button(teacher, "Create activity").click();
  await button(teacher, "Start live session").click();
  await button(dialog, "Start live session").click();
  await button(teacher, "End session").waitFor();
  const first = await session();
  await phone.goto(student + new URL(first.joinUrl).pathname);
  await button(phone, "Join activity").click();
  await phone.locator("textarea").fill("Apple");
  await button(phone, "Send answer").click();
  await teacher.getByText("Apple", { exact: true }).waitFor();
  await button(teacher, "Switch activity").click();
  await link(dialog, second.title).click();
  await button(teacher, "Start live session").click();
  await button(dialog, "Start live session").click();
  await button(teacher, "End session").waitFor();
  assert.equal(starts, 1);
  const next = await session();
  assert.equal(next.activityId, second.id);
  assert.notEqual(first.joinToken, next.joinToken);
  await phone.getByRole("heading", { name: "What next?" }).waitFor();
  assert.equal(phone.url(), student + new URL(next.joinUrl).pathname);
  assert.equal(await phone.getByText("Apple", { exact: true }).count(), 0);
  const late = await page(390, 800);
  await late.goto(student + new URL(first.joinUrl).pathname);
  await late.getByText("This link has ended.").waitFor();
  await late.goto(student + new URL(next.joinUrl).pathname);
  await button(late, "Join activity").click();
  await late.locator("textarea").waitFor();
  await phone.locator("textarea").fill("Pear");
  await button(phone, "Send answer").click();
  await teacher.getByText("Pear", { exact: true }).waitFor();
  await phone.reload();
  await phone.getByText("Pear", { exact: true }).waitFor();
  assert.equal(await late.getByText("Pear", { exact: true }).count(), 0);
  // A transient restore failure must not leave a student waiting for a tap.
  await late.route("**/me", route => route.abort(), { times: 1 });
  await button(teacher, "Activity options").click();
  await button(dialog, "Switch session").click();
  await button(dialog, "Start new session").click();
  await dialog.waitFor({ state: "hidden" });
  const fresh = await session();
  assert.notEqual(fresh.joinToken, next.joinToken);
  await phone.waitForURL(student + new URL(fresh.joinUrl).pathname);
  await late.waitForURL(phone.url());
  await late.locator("textarea").waitFor();
  await phone.locator("textarea").waitFor();
  assert.equal(await phone.getByText("Pear", { exact: true }).count(), 0);
  assert.equal(starts, 1);
  assert.equal(open, true);
  // Only losing the underlying process should require a replacement tunnel.
  open = false;
  await button(teacher, "Activity options").click();
  await button(dialog, "Switch session").click();
  await button(dialog, "Start new session").click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(starts, 2);
  assert.equal(open, true);
  await phone.getByText("This link has ended.").waitFor();
  await button(teacher, "End session").click();
  await button(dialog, "End session").click();
  await button(teacher, "Start live session").waitFor();
  assert.equal(open, false);
  assert.equal((await teacher.request.get(home + "/api/relay/session")).status(), 204);
});

test("Internet startup shows automatic retry status and never offers an unverified QR", async context => {
  const { teacher } = await classroom(context, true);
  await teacher.locator(".starter.brainstorm").click();
  await teacher.locator("textarea").fill("Which season?");
  await button(teacher, "Create activity").click();
  await button(teacher, "Start live session").click();
  const dialog = teacher.getByRole("dialog");
  const { promise, resolve } = Promise.withResolvers();
  await teacher.route("**/api/relay/start", async route => {
    await promise;
    await route.fulfill({ status: 503, json: { error: "relay_unavailable" } });
  });
  try {
    await button(dialog, "Start live session").click();
    await dialog.getByRole("status").filter({ hasText: /retry automatically/ }).waitFor();
    assert.equal(await teacher.locator('img[alt="Scan to join"]').count(), 0);
  } finally { resolve(); }
  await dialog.getByRole("alert").waitFor();
  assert.equal(await dialog.getByText(/retry automatically/).count(), 0);
  assert.equal(await button(dialog, "Start live session").isEnabled(), true);
  assert.equal(await teacher.locator('img[alt="Scan to join"]').count(), 0);
});

test("a limited Internet start shows a local wait, keeps Wi-Fi available and never retries by itself", async context => {
  const { teacher } = await classroom(context, true);
  let requests = 0;
  await teacher.route("**/api/relay/start", async route => {
    requests++;
    await route.fulfill({ status: 429, headers: { "Retry-After": "2" }, json: { error: "relay_rate_limited" } });
  });
  await teacher.locator(".starter.brainstorm").click();
  await teacher.locator("textarea").fill("How do we travel?");
  await button(teacher, "Create activity").click();
  await button(teacher, "Start live session").click();
  const dialog = teacher.getByRole("dialog");
  const connection = dialog.getByRole("combobox", { name: "Student connection" });
  await button(dialog, "Start live session").click();
  await dialog.getByText(/Cloudflare is limiting/).waitFor();
  assert.equal(await dialog.getByRole("button", { name: /Try again in/ }).isDisabled(), true);
  await connection.selectOption("127.0.0.1");
  assert.equal(await button(dialog, "Start live session").isEnabled(), true);
  await connection.selectOption("");
  await button(dialog, "Start live session").waitFor();
  assert.equal(await button(dialog, "Start live session").isEnabled(), true);
  assert.equal(requests, 1);
  assert.equal(await teacher.locator('img[alt="Scan to join"]').count(), 0);
});

test("trusted Wi-Fi uses a student-only listener and shuts it down when the class ends", async context => {
  const { home, teacher, phone, board } = await classroom(context, true);
  await teacher.locator(".starter.brainstorm").click();
  await teacher.locator("textarea").fill("Which season?");
  await button(teacher, "Create activity").click();
  await button(teacher, "Start live session").click();
  const dialog = teacher.getByRole("dialog");
  const connection = dialog.getByRole("combobox", { name: "Student connection" });
  assert.equal(await connection.inputValue(), "");
  await connection.selectOption("127.0.0.1");
  await dialog.getByText(/travel unencrypted/).waitFor();
  await button(dialog, "Start live session").click();
  await button(teacher, "End session").waitFor();
  const session = await (await teacher.request.get(home + "/api/relay/session")).json();
  assert.equal(new URL(session.joinUrl).hostname, "127.0.0.1");
  assert.match(session.qrDataUrl, /^data:image\/png;base64,/);
  assert.equal((await fetch(new URL("/api/library", session.joinUrl))).status, 404);
  await board.goto(home + "/board/" + session.activityId);
  await phone.goto(session.joinUrl);
  await button(phone, "Join activity").click();
  await phone.locator("textarea").fill("Autumn");
  await button(phone, "Send answer").click();
  await teacher.getByText("Autumn", { exact: true }).waitFor();
  await board.getByText("Answers are hidden", { exact: true }).waitFor();
  await button(teacher, "Reveal answers").click();
  await board.getByText("Autumn", { exact: true }).waitFor();
  const poll = await (await teacher.request.post(home + "/api/activities", { data: {
    title: "Weather", prompt: "What is the forecast?", type: "mcq", identityMode: "anonymous", selectionMode: "single",
    options: [{ text: "Rain", correct: true }, { text: "Sun", correct: false }],
  } })).json();
  await phone.locator("textarea").fill("Unsent");
  await button(teacher, "Switch activity").click();
  await link(dialog, poll.title).click();
  await button(teacher, "Start live session").click();
  await dialog.getByText(/Joined students/).waitFor();
  assert.equal(await connection.inputValue(), "127.0.0.1");
  await connection.selectOption("");
  await dialog.getByText(/Everyone will need to scan/).waitFor();
  await connection.selectOption("127.0.0.1");
  await button(dialog, "Start live session").click();
  await button(teacher, "End session").waitFor();
  const next = await (await teacher.request.get(home + "/api/relay/session")).json();
  assert.equal(new URL(next.joinUrl).origin, new URL(session.joinUrl).origin);
  assert.notEqual(next.joinToken, session.joinToken);
  await phone.getByRole("heading", { name: poll.prompt }).waitFor();
  assert.equal(phone.url(), next.joinUrl);
  assert.equal(await phone.locator("textarea").count(), 0);
  await phone.getByText("Rain", { exact: true }).click();
  await button(phone, "Send answer").click();
  await button(phone, "Answer saved").waitFor();
  await fits(phone);
  const results = await (await teacher.request.get(home + "/api/activities/" + poll.id + "/results")).json();
  assert.equal(results.joinedCount, 1);
  assert.equal(results.correctCount, 1);
  await button(teacher, "End session").click();
  await button(teacher.getByRole("dialog"), "End session").click();
  await button(teacher, "Start live session").waitFor();
  await assert.rejects(fetch(session.joinUrl));
});

test("a returning phone skips missed questions, supplies a nickname once and resumes its own vote", async context => {
  const { home, teacher, phone, student } = await classroom(context);
  async function create(data) {
    const response = await teacher.request.post(home + "/api/activities", { data });
    assert.equal(response.status(), 201);
    return response.json();
  }
  const plain = prompt => create({ title: prompt, prompt, type: "brainstorm",
    identityMode: "anonymous", entryLimit: 2, maxEntryLength: 30 });
  const first = await plain("First prompt");
  const skipped = await plain("Missed prompt");
  const named = await create({ title: "Travel", prompt: "How did they travel?", type: "mcq",
    identityMode: "nickname", selectionMode: "single", options: [{ text: "Bus", correct: false }, { text: "Bike", correct: false }] });
  const path = activity => home + "/api/activities/" + activity.id;
  const pause = (activity, state) => teacher.request.patch(path(activity) + "/state", { data: { state } });
  let replaceJoinToken;
  async function start(activity, roundId) {
    const response = await teacher.request.post(path(activity) + "/sessions", { data: {
      publicBaseUrl: student, replaceJoinToken, ...(roundId ? { roundId } : { newRound: true }),
    } });
    assert.equal(response.status(), 201);
    const session = await response.json();
    replaceJoinToken = session.joinToken;
    return session;
  }
  await pause(first, "open");
  await phone.addInitScript(() => {
    Object.defineProperty(window, "localStorage", { get() { throw new Error("Storage blocked"); } });
  });
  await phone.goto((await start(first)).joinUrl);
  await button(phone, "Join activity").click();
  await phone.locator("textarea").fill("Unsent");
  await phone.context().setOffline(true);
  await phone.getByText(/Connection lost/).waitFor();
  await start(skipped);
  const vote = await start(named);
  await phone.context().setOffline(false);
  await phone.getByRole("heading", { name: named.prompt }).waitFor();
  assert.equal((await (await teacher.request.get(path(skipped) + "/results")).json()).joinedCount, 0);
  await phone.getByPlaceholder("Enter a nickname").fill("Blue");
  await button(phone, "Continue").click();
  await phone.getByText("Bike", { exact: true }).click();
  await button(phone, "Send answer").click();
  await button(phone, "Answer saved").waitFor();
  await start(first);
  await pause(first, "closed");
  await phone.getByText(/Responses are paused/).waitFor();
  await pause(first, "open");
  await phone.locator("textarea").waitFor();
  assert.equal(await phone.locator("textarea").inputValue(), "");
  await start(named, vote.roundId);
  await button(phone, "Answer saved").waitFor();
  assert.equal(await phone.getByRole("radio", { checked: true }).count(), 1);
  const next = await start(named);
  await phone.waitForURL(next.joinUrl);
  await phone.getByText("Bike", { exact: true }).waitFor();
  assert.equal(await phone.getByRole("radio", { checked: true }).count(), 0);
  assert.equal(await phone.getByPlaceholder("Enter a nickname").count(), 0);
  await teacher.request.post(home + "/api/relay/stop", { data: { joinToken: next.joinToken } });
  await phone.getByText("This link has ended.").waitFor();
});

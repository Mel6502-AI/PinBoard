import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { openDatabase } from "../../dist/server/database.js";
import { maxWordLength, responseIdPattern, validWord } from "./words.mjs";

const origin = new URL(process.env.SHAREDBOARD_DEMO_ORIGIN ?? "https://melvynkui.com");
const boardKey = process.env.SHAREDBOARD_DEMO_BOARD_KEY;
const databasePath = process.env.SHAREDBOARD_DATABASE;
const activityId = process.argv[2];

if (!boardKey?.match(/^[0-9a-f]{64}$/)) throw new Error("Set SHAREDBOARD_DEMO_BOARD_KEY.");
if (origin.origin !== "https://melvynkui.com" && !(origin.protocol === "http:" && origin.hostname === "127.0.0.1")) {
  throw new Error("Unexpected demo origin.");
}
if (!databasePath || !existsSync(databasePath)) throw new Error("Set SHAREDBOARD_DATABASE to the running local demo database.");

const database = openDatabase(databasePath);
const activityStatement = database.prepare(
  "SELECT title, type, identity_mode, state, max_entry_length FROM activities WHERE id = ?",
);

function requireDemoActivity() {
  const activity = activityStatement.get(activityId);
  if (activity?.title !== "WeChat mobile data test" || activity.type !== "brainstorm" ||
      activity.identity_mode !== "anonymous" || activity.state !== "open" || activity.max_entry_length < maxWordLength) {
    throw new Error("Select the open anonymous WeChat demo activity.");
  }
}

const sessionId = "website-demo:" + activityId;
const insertSession = database.prepare(`
  INSERT OR IGNORE INTO live_sessions
    (id, activity_id, join_token_hash, public_base_url, created_at, expires_at)
  VALUES (?, ?, ?, ?, ?, ?)
`);
const insertParticipant = database.prepare(`
  INSERT OR IGNORE INTO participants (id, live_session_id, capability_hash, joined_at)
  VALUES (?, ?, ?, ?)
`);
const insertResponse = database.prepare(`
  INSERT OR IGNORE INTO brainstorm_responses
    (id, activity_id, participant_id, text, normalized_text, created_at)
  VALUES (?, ?, ?, ?, ?, ?)
`);
const responseExists = database.prepare("SELECT 1 FROM brainstorm_responses WHERE id = ?");

const importWords = database.transaction((words) => {
  requireDemoActivity();
  let count = 0;
  for (const { id, word, receivedAt } of words) {
    const text = validWord(word);
    if (!text || !responseIdPattern.test(id) || !Number.isSafeInteger(receivedAt)) {
      throw new Error("Unexpected word from the demo server.");
    }
    const localId = sessionId + ":" + id;
    if (responseExists.get(localId)) continue;
    const at = new Date(receivedAt).toISOString();
    insertSession.run(sessionId, activityId, randomBytes(32).toString("hex"), origin.origin, at,
      new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString());
    insertParticipant.run(localId, sessionId, randomBytes(32).toString("hex"), at);
    count += insertResponse.run(localId, activityId, localId, text, text.normalize("NFKC").toLocaleLowerCase("und"), at).changes;
  }
  return count;
});

async function fetchWords() {
  const response = await fetch(new URL("/sharedboard/teacher-test", origin), {
    headers: { Authorization: "Bearer " + boardKey },
    redirect: "error",
    signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) throw new Error("Demo server returned HTTP " + response.status);
  const { words } = await response.json();
  if (!Array.isArray(words)) throw new Error("Unexpected demo server response.");
  return words;
}

try {
  requireDemoActivity();
  console.log("Waiting for words. Board: http://127.0.0.1:4310/board/" + activityId);
  const deadline = Date.now() + 45 * 60 * 1000;
  let failures = 0;
  while (Date.now() < deadline) {
    const words = await fetchWords().catch((error) => {
      if (++failures >= 4) throw error;
      return null;
    });
    if (words) {
      failures = 0;
      const count = importWords.immediate(words);
      if (count) console.log(`Imported ${count} response(s).`);
    }
    await delay(2200);
  }
} finally {
  database.close();
}

# PinBoard

Run a classroom brainstorm, quick poll or scored question. Students scan a QR code, answer on their phones and see their own submissions. The teacher reviews responses privately and decides when to reveal them on the class board.

I first made PinBoard, then called SharedBoard, for my IELTS Listening students.

**[Try the live demo](https://melvynkui.com/pinboard)** · **[Quick start](#quick-start)** · **[Run a class](#run-a-class)** · **[Development and tests](docs/development.md)**

![PinBoard's interactive sample with a travel question and illustrated answer cards](docs/images/demo.png)

## Quick start

**Try the demo with no setup.** Download the [source ZIP](https://github.com/Mel6502-AI/PinBoard/archive/refs/heads/main.zip), extract it and open [demo/index.html](demo/index.html) in a browser. The demo starts with sample answers and keeps changes in that tab. Try a poll, hide the results, then reveal them.

**Try the actual classroom app on one computer.** Use Node.js 24 and pnpm 11. The steps below are tested on macOS.

```sh
git clone https://github.com/Mel6502-AI/PinBoard.git
cd PinBoard
pnpm install --frozen-lockfile
pnpm build
pnpm practice
```

Open [Teacher Studio](http://127.0.0.1:4310). Choose **Brainstorm** or **Multiple choice**, write your question and select **Create activity**. Select **Start practice** and **Open student view**. Submit an answer, then use **Open board** and **Reveal answers** to check what the class will see.

Practice links work on this computer only. Practice uses its own library at `data/practice.sqlite`, with no tunnel, website account or live key.

![The Teacher Studio library with activity types, a folder and sample listening questions](docs/images/library.png)

## Run a class

Stop practice with Ctrl+C. For phone access, install [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) and run `pnpm start`. Open the Teacher Studio address printed in the terminal.

1. **Prepare a question.** Use Brainstorm for short answers. With Multiple choice, leave every answer unticked to run a poll or tick the correct answer to score it. Enable multiple selections when appropriate.
2. **Invite the class.** Choose **Start live session**. Share the generated student link or display the QR code. Anonymous participation is the default. You can request a nickname in Activity settings.
3. **Project the board.** Select **Open board** to open a separate tab and share only that tab with the class. Answers start hidden in a new session. The teacher can hide individual brainstorm entries before revealing the board.
4. **Review the results.** Repeat words count together. A student can revise a vote while responses are open. Only the latest selection counts. A scored multi-select question requires an exact match.
5. **Pause or end.** Pause responses to discuss the results and reopen the same link. End the session to invalidate the link. Next time, start a blank session or resume a saved one. Duplicate a question to change choices after voting.

Keep PinBoard running and the teacher computer awake during class. A live link expires after eight hours. Test the QR code on the students’ network before class. Some networks block temporary tunnels.

## Privacy and storage

- Teacher Studio and the student listener bind to loopback ports `4310` and `4311`. Only the student listener is shared through the relay. Never tunnel the teacher port.
- Anyone with an active student link can join. Nicknames do not verify identity. Avoid asking for sensitive information. The relay handles requests in transit. PinBoard saves the classroom library and responses in `data/sharedboard.sqlite` on the teacher computer.
- Browsers that allow local storage can restore a student's own submissions on reload. Students do not receive other students’ answers or the answer key.
- Archive keeps an activity indefinitely. The bin lets you restore a discarded activity or folder for one calendar month. Expired items are permanently removed at startup, on library access or during hourly cleanup.
- Keep the data folder, database backups and relay secrets out of source control. Existing installations keep their original database, `SHAREDBOARD_*` settings and student link paths.

## Configuration

The default live setup uses a temporary Cloudflare Quick Tunnel. To change local ports or the database location, set `SHAREDBOARD_TEACHER_PORT`, `SHAREDBOARD_PARTICIPANT_PORT` or `SHAREDBOARD_DATABASE` before starting the app.

The optional [website relay](deploy/website-demo/) is for a separately provisioned deployment. It requires a matching server-side `LIVE_KEY` and local `SHAREDBOARD_LIVE_KEY`. An existing installation with a private `data/website-live.env` can run `pnpm start:website`. The public demo is independent of this connection.

## Development

```sh
pnpm typecheck
pnpm test
pnpm test:load
pnpm exec playwright install chromium
pnpm test:browser
```

`pnpm dev` builds the client once and watches the server. Restart it after changing client assets. The [browser test guide](docs/development.md) covers isolated classroom checks and WebKit.

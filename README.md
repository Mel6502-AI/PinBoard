# PinBoard

Run a classroom brainstorm, quick poll or scored question. Students scan a QR code, answer on their phones and see their own submissions. The teacher reviews responses privately and decides when to reveal them on the class board.

**[Try the live demo](https://melvynkui.com/pinboard)** · **[Download the app](#download-pinboard)** · **[Run a class](#run-a-class)** · **[Development and tests](docs/development.md)**

![PinBoard's interactive sample with a travel question and illustrated answer cards](docs/images/demo.png)

## Download PinBoard

| Device | Get the app | First step |
| --- | --- | --- |
| Mac with Apple silicon | [Download DMG](https://github.com/Mel6502-AI/PinBoard/releases/download/v0.2.0/PinBoard-mac-arm64.dmg) | Drag PinBoard into Applications. |
| Intel Mac | [Download DMG](https://github.com/Mel6502-AI/PinBoard/releases/download/v0.2.0/PinBoard-mac-x64.dmg) | Drag PinBoard into Applications. |
| Windows x64 | [Download installer](https://github.com/Mel6502-AI/PinBoard/releases/download/v0.2.0/PinBoard-Windows-x64.exe) | Run the installer, then open PinBoard from Start. |
| Android | [Download APK](https://github.com/Mel6502-AI/PinBoard/releases/download/v0.2.0/PinBoard-Android.apk) | Install on Android 8 or later, or use the [web app](https://melvynkui.com/pinboard-mobile/). |
| iPhone and iPad | [Open the web app](https://melvynkui.com/pinboard-mobile/) | In Safari, tap **Share → Add to Home Screen**. Turn on **Open as Web App** if offered, then tap **Add**. |

The Mac builds require macOS 13 or later. They have local signatures and are not Apple-notarized. Windows has no publisher signature. Your system may warn or block installation. Check the [release details and SHA-256 checksums](https://github.com/Mel6502-AI/PinBoard/releases/tag/v0.2.0). If your device blocks the app, keep its protections enabled and use the browser demo or source setup below.

**On a computer**, open **Practice** to try Teacher Studio without a class. Create a question, select **Start practice**, then **Open student view**. Send an answer. Use **Open board** and **Reveal answers** to check what students will see. Your practice library is separate from your live classes.

**On a phone**, scan a teacher’s QR code or paste a student link. You can also use your regular camera without installing anything. For an offline group activity, choose **Pass the phone**. Create a poll or brainstorm, take turns responding, then reveal the answers. **End round → Delete round** clears the round on that device. Load the web app online once before using it offline.

## Quick start from source

**Try the demo with no setup.** Download the [source ZIP](https://github.com/Mel6502-AI/PinBoard/archive/refs/heads/main.zip), extract it and open [demo/index.html](demo/index.html) in a browser. The demo starts with sample answers and keeps changes in that tab. Try a poll, hide the results, then reveal them.

**Run Teacher Studio from source.** Use Node.js 24 and pnpm 11. The steps below are tested on macOS.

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

Open Teacher Studio in the desktop app. To run from source instead, stop practice with Ctrl+C, install [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) and run `pnpm start`. Open the address printed in the terminal.

1. **Prepare a question.** Use Brainstorm for short answers. With Multiple choice, leave every answer unticked to run a poll or tick the correct answer to score it. Enable multiple selections when appropriate.
2. **Invite the class.** Choose **Start live session**. If prompted, choose **Internet** for a temporary Cloudflare link or **Same Wi-Fi** for a trusted private network. Local Wi-Fi responses travel unencrypted. Share the generated student link or display the QR code. Anonymous participation is the default. You can request a nickname in Activity settings.
3. **Project the board.** Select **Open board** to open a separate window or tab and share only the board with the class. Answers start hidden in a new session. The teacher can hide individual brainstorm entries before revealing the board.
4. **Review the results.** Repeat words count together. A student can revise a vote while responses are open. Only the latest selection counts. A scored multi-select question requires an exact match.
5. **Pause or end.** Pause responses to discuss the results and reopen the same link. End the session to invalidate the link. Next time, start a blank session or resume a saved one. Duplicate a question to change choices after voting.

Keep PinBoard running and the teacher computer awake during class. A live link expires after eight hours. Some networks block temporary tunnels or prevent devices on Wi-Fi from reaching each other. Check the student link on a second device before relying on it.

## Privacy and storage

- The desktop app uses dynamic local ports. Teacher Studio accepts requests only from its own app session. Only the student listener is shared. **Same Wi-Fi** uses the private address you choose until the session ends. Never tunnel the teacher port.
- Desktop libraries live under `~/Library/Application Support/PinBoard` on macOS and `%APPDATA%\\PinBoard` on Windows. The files are `library.sqlite` and `practice.sqlite`. Existing command-line libraries stay separate.
- The phone scanner processes images on the device. Camera access is optional. Android opens class links in your browser. Offline rounds stay in local storage, which can be lost if you clear the app or browser data.
- Anyone with an active student link can join. Nicknames do not verify identity. Avoid asking for sensitive information. The relay handles requests in transit. The source version uses ports `4310` and `4311` by default and saves the classroom library and responses in `data/sharedboard.sqlite` on the teacher computer.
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
pnpm exec playwright install chromium webkit
pnpm test:browser
pnpm test:phone
```

`pnpm dev` builds the client once and watches the server. Restart it after changing client assets. The [developer guide](docs/development.md) covers building installers, isolated classroom checks and WebKit.

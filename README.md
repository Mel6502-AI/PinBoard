# PinBoard

PinBoard is a local-first classroom response app for live brainstorming and multiple choice activities. Its homepage is an event library with folders, sorting, archive and a recoverable bin. Open an event for Teacher Studio and its classroom whiteboard. Students join through the event’s link or QR and see their own responses. Activities and results stay in a local SQLite database.

Moving an event or folder to the bin preserves its contents and records a discard date and expiry one calendar month later. Restore it before expiry to recover its settings and answers. Expired items are permanently removed when PinBoard opens, on library access, or during hourly cleanup while the teacher server is running. Archive has no expiry.

PinBoard began as SharedBoard, a tool for students in an IELTS Listening class. Existing configuration, storage and public link paths retain their original identifiers.

## Run it

Requirements: macOS, Node.js 24+, pnpm, and `cloudflared`.

```bash
pnpm install
pnpm build
pnpm start
```

Open [http://127.0.0.1:4310](http://127.0.0.1:4310) on the teacher Mac. PinBoard also runs a participant-only listener on `127.0.0.1:4311`.

With `SHAREDBOARD_LIVE_KEY` configured on the Mac and its matching `LIVE_KEY` configured in the website Worker, **Start live session** creates a student QR under `https://melvynkui.com/sharedboard/live/`. The Mac connects outbound to the relay. The relay forwards only participant requests for the selected activity, and SQLite on the Mac saves the answers. Keep PinBoard running during class. You can close responses and reopen them, or stop the session and start a new QR with the saved activity.

After provisioning the Mac's private `data/website-live.env` file, run `pnpm start:website`. Use the Teacher Studio address it prints. The website mode can run alongside an older Studio by using separate loopback ports in that file.

Without a website key, **Start live session** uses a temporary Cloudflare Quick Tunnel. That fallback requires `cloudflared` and did not work on the tested mobile connection without a VPN. The fixed test page at `/sharedboard` uses its own demo flow. Use the per-activity QR from Teacher Studio for class.

For local development:

```bash
pnpm dev
```

`pnpm dev` rebuilds the client and watches the server. Re-run it after client-side changes.

## Teacher path

1. Create a Brainstorming or Multiple Choice Activity.
2. Choose Anonymous or Nickname identity.
3. Select **Start live session**.
4. Display the QR code. The public URL remains temporary and works only while PinBoard and the Live Session are running.
5. Monitor private Results, moderate Brainstorming entries, and reveal or hide the classroom Board.
6. Close Responses or stop the Live Session. Local Activities and Results remain saved.

## Student path

Students scan the QR code, join without an account, and see only the Activity plus their own Responses. Anonymous mode does not request or store a nickname. Nickname mode stores the chosen nickname locally with Responses.

## Local data and deletion

The default database is `data/sharedboard.sqlite`. Deleting an Activity from the Teacher studio requires confirmation and removes its configuration, sessions, participants, and Results through database cascades. The public relay is not the durable authority.

To use a different database path:

```bash
SHAREDBOARD_DATABASE=/absolute/path/sharedboard.sqlite pnpm start
```

## Verification

```bash
pnpm typecheck
pnpm test
pnpm test:load
```

The repeatable PinBoard ↔ Wooclap script is in [docs/testing/wooclap-comparison.md](docs/testing/wooclap-comparison.md). Passing checks makes the build **ready for first use**; the MVP is achieved only after the Teacher completes the representative phone-to-board path and reports the result.

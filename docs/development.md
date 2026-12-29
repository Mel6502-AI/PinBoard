# PinBoard development checks

1. Inspect the checkout status and reproduce the reported behavior at the narrowest
   relevant test or application boundary. Record the input, expected result, actual
   result, and revision. Compare with a clean revision if the checkout is dirty.
2. Trace the failure through its real entry point. Add a targeted regression test
   when existing checks miss it and the new test can fail for the observed reason.
   Apply the smallest correction that preserves behavior other callers rely on.
3. Re-run the reproducer and the relevant project checks below. Report existing
   failures, fixture coverage, and any real environment checks still needed.

## Project checks

- Run `pnpm typecheck`, `pnpm test`, and `pnpm test:load` as appropriate. Use freshly
  built browser assets for UI verification. `pnpm dev` builds the frontend once and
  watches the server. Restart or rebuild after client changes.
- Use a temporary SQLite file, loopback listeners, separate teacher and student
  browser contexts, and a mock relay for the classroom path. Exercise create, join,
  submit, results reveal, and the affected event-library action. Confirm that allowed
  participant requests work and teacher routes stay on the teacher side.
- Check the library at 320, 390 and 760 pixels. The activity list and its menus
  should fit the viewport without horizontal scrolling.
  Verify actions remain reachable by touch and keyboard.
- Test fixtures verify the local flow. Physical device and live tunnel checks
  require the appropriate real setup and must be reported separately.
- The old SharedBoard routes in `deploy/website-demo/` only redirect visitors
  to the showcase or return HTTP 410. Keep them separate from the desktop
  student listener. `pnpm test` covers the redirect and retired endpoints.

## Reproduce a classroom session

Run `pnpm exec playwright install chromium` once, then `pnpm test:browser`.
The browser suite builds the client and runs headless classroom scenarios.
Each test uses a temporary database and random loopback ports. No live relay,
student data or teacher configuration is required.

For a second browser engine, install WebKit with `pnpm exec playwright install webkit`
and run `PINBOARD_BROWSER=webkit pnpm test:browser`. For the standalone demo,
open `demo/index.html`, submit a sample answer, try the poll, hide and reveal
the results, then reset. No activity or response should be sent to a server.

## Desktop packages

Use Node 24 and pnpm 11. Install dependencies with `pnpm install --frozen-lockfile`.
On macOS, `pnpm build:desktop` builds both Mac architectures and a Windows x64
installer. It needs curl, tar, macOS signing and disk image tools and the NSIS
compiler (`makensis`) on PATH. To build one target, run `pnpm build` and then
`node desktop/build.mjs darwin-arm64`, `darwin-x64` or `win32-x64`.

The builder checks the SHA-256 digests of the pinned Electron and cloudflared
downloads before use. Set `PINBOARD_CACHE` to reuse them across builds.
Only built client assets, bundled server code, runtime dependencies and notices
belong in an installer. Keep databases, keys and configuration out of the staging
directory. The Mac build uses ad hoc signing. Windows output is unsigned.

Run `pnpm test:desktop` on the matching host. To test an installed build, point
`PINBOARD_EXECUTABLE` at its executable. The check uses hidden windows and a
temporary profile, exercises the teacher, student and projected board, restarts
the app and verifies that practice and live libraries stay separate.
Test the Wi-Fi path with an isolated loopback fixture before using a real class.
A live smoke test requires a trusted network or a working temporary tunnel and
a separate student device. Use a disposable activity and end the session.

## Internet connection checks

Run `pnpm exec vitest run test/tunnel-check.test.ts` to simulate connection
resets, delayed DNS records and incorrect readiness responses. The normal
path uses the system resolver. A connection error on a new Quick Tunnel
hostname can trigger a Cloudflare DNS over HTTPS lookup for that name alone.
The fallback checks only `/api/ready` using the original TLS hostname. It
requires the marker from this instance and rejects redirects. Local practice
and Same Wi-Fi never use this lookup.

Run `pnpm exec vitest run test/session-switch.test.ts test/quick-tunnel-limit.test.ts`
to check invitation rotation, independent results and the one-minute local
pause after an explicit provisioning HTTP 429. These tests use a simulated
provider. Never trigger a real rate limit to test the message.

For a live check, start a fresh packaged app with a disposable library and no
DNS overrides. Choose **Start live session → Internet**. Scan the QR with
a phone on a separate network, submit an anonymous answer and verify that it
reaches Teacher Studio. Switch to another activity with Internet selected.
Keep the phone tab open. Confirm that the hostname stays the same and the
next question appears without scanning or tapping Join again. Submit a new
answer and check each round separately. In a fresh browser, the previous QR
must be closed and the current one must admit late arrivals. Repeat using
Same Wi-Fi on a trusted network. End the session and confirm that the
connection closes and a subsequent class requires a new scan.

Only an admitted phone receives a lesson pass. It checks `POST /api/lesson`
every two seconds and on return to the tab. The first check after a switch
enrols that phone in the current round. The pass cannot submit answers.
Each invitation has its own response capabilities. The teacher process keeps
the association between rounds in memory and discards it on End session.
`pnpm test:load` checks that duplicate requests count each student once.

## Phone app

`pnpm build:phone` writes the static app to `dist/phone/pinboard-mobile/`.
Serve that directory at `/pinboard-mobile/` on HTTPS or localhost, including the
manifest, icons, fonts and service worker. The cache is limited to static shell
files. The phone companion and public demo are static. Class links point to
the teacher computer through a local address or a temporary tunnel.
Run `pnpm exec playwright install chromium webkit` and `pnpm test:phone` to check
small screens, offline reload, QR handling and pass-the-phone rounds.

For Android, set `JAVA_HOME` to JDK 21 and `ANDROID_HOME` to an SDK containing
platform 36.1 and build tools 36.0.0. The build also uses `zip`. Set
`PINBOARD_SIGNING` to a private directory **outside the checkout** containing
a PKCS#12 keystore named `release.p12`, alias `pinboard`, and a restricted file
named `password` containing its store password. Use a separate testing key for
development. Keep the release key for app updates and never upload it.
Update the Android version code and name for each release. `pnpm build:android`
builds the app, signs it, verifies alignment and prints the certificate digest.

## Release checks

The installers are in `dist/release/`. Check the actual packages and test fresh
installs before release. Generate checksums there with
`shasum -a 256 PinBoard-*.dmg PinBoard-*.exe PinBoard-*.apk > SHA256SUMS.txt`.
Publish only the release files and checksums. Verify each public download against
the local digest, then check the demo download links and the mobile install path.

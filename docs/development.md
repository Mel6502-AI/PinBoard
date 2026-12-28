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
- Test fixtures verify the local flow. Classroom-device and public relay checks
  require the appropriate real setup and must be reported separately.


## Reproduce a classroom session

Run `pnpm exec playwright install chromium` once, then `pnpm test:browser`.
The browser suite builds the client and runs two headless classroom scenarios.
Each test uses a temporary database and random loopback ports. No live relay,
student data or teacher configuration is required.

For a second browser engine, install WebKit with `pnpm exec playwright install webkit`
and run `PINBOARD_BROWSER=webkit pnpm test:browser`. For the standalone demo,
open `demo/index.html`, submit a sample answer, try the poll, hide and reveal
the results, then reset. No activity or response should be sent to a server.

---
name: debugging-pinboard
description: Diagnoses PinBoard teacher, student, whiteboard, SQLite and relay regressions using isolated classroom and browser checks.
---

# Debugging PinBoard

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
- At a phone width check document width as well as the table wrapper. The page
  should fit the viewport while the wide event table can scroll within its wrapper.
  Verify actions remain reachable by touch and keyboard.
- Test fixtures verify the local flow. Classroom-device and public relay checks
  require the appropriate real setup and must be reported separately.

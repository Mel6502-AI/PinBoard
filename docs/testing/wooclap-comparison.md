# PinBoard ↔ Wooclap Comparison Protocol

Status: baseline established; authenticated Wooclap test pending

Last updated: 2026-11-12

## Cycle 1 — PinBoard side completed

The PinBoard half of the repeatable script was executed against the assembled application with a real Cloudflare Quick Tunnel:

- Teacher created and opened an Anonymous Brainstorming Activity.
- Participant joined through the public HTTPS URL and submitted `Quiet music`.
- Participant saw only their own entry.
- Teacher saw joined/responded/raw counts update to 1/1/1 and saw the aggregate term.
- The classroom Board remained held until the Teacher selected Reveal, then displayed `Quiet music`.
- Participant listener returned JSON 404 for the Teacher Activity API.
- A second public same-origin join returned HTTP 201 after origin protection was enabled.

The final documented-command run committed 50/50 Responses with 23.9 ms p95 submission latency. This is local-host evidence, not a Cloudflare uptime or internet-latency claim.

The Wooclap half of Cycle 1 remains blocked at the authenticated Teacher sign-in boundary. The next comparison action is to use an existing Wooclap account, run the same Brainstorming/Word Cloud and MCQ script, and record only observed differences before accepting any further PinBoard change.

## Evidence boundary

Official Wooclap documentation establishes documented capabilities. Interactive observations establish what the current product actually exposes in the available account. Do not convert a documentation claim into a current UI claim, and do not infer paid-plan access.

Verified interactively on the real public product:

- `app.wooclap.com` opens a participant page with event-code entry and a Join action.
- The Wooclap public site links Teacher access to `auth.wooclap.com`.
- The Teacher product currently requires authentication before event creation can be observed.

Not yet observed interactively:

- event creation and launch;
- current Word Cloud, MCQ, Poll, Results, and export UI;
- post-submission MCQ revision;
- reconnect and re-entry behavior;
- plan-specific limits.

The authenticated baseline is blocked until an existing Wooclap account is available in the controlled browser or the user signs in. No account creation, paywall bypass, or plan purchase is part of this protocol.

## Like-for-like mapping

| PinBoard | Wooclap comparison target | Intentional boundary |
|---|---|---|
| Brainstorming short words/phrases | Word Cloud | Wooclap's feature named Brainstorming is categorized notes and is not the primary comparison. |
| Scored Multiple Choice | MCQ | Compare selection, reveal, correctness, and result distribution. |
| Unscored Multiple Choice | Poll | Compare response and distribution without correctness. |
| Anonymous / Nickname | Anonymous / pseudonym event setting | Neither product's nickname is verified identity. |
| Teacher Board | Presenter Results views | Participant devices must remain input + own Responses only in PinBoard. |
| Resume same Results | Reopen/reset behavior | Wooclap reset deletes prior answers; it is not evidence of PinBoard-style resume. |

## Repeatable script

Use one Teacher browser and two independent 320-pixel-wide Participant contexts.

1. Create a short-word Activity allowing three entries.
2. Start it, expose the QR join screen, and record creation-to-ready time and steps.
3. Join both Participants in Anonymous mode and submit `focus`, `Focus`, and `memory`.
4. Record normalization, duplicate weighting, Participant own-answer visibility, Teacher private monitoring, reveal, hide/unhide, and the text-list alternative.
5. Repeat join in Nickname mode and record nickname friction and persistence disclosure.
6. Create a scored multi-select question, submit a partial selection, revise it while Open, then reveal and close.
7. Create an unscored single-select poll and inspect distribution.
8. Refresh and reconnect a Participant; record whether own Responses return.
9. Stop and reopen the Activity; record persistence and whether the join address changes.
10. Review Results and record available counts, percentages, correctness, history, deletion, and export.

## Measurements

For each product and cycle, capture:

- number of Teacher actions from Activity creation to join-ready;
- elapsed time from creation to join-ready;
- number of Participant actions from opening link to first accepted Response;
- submit-to-Teacher-visible latency;
- task failures, ambiguous labels, and recovery path;
- horizontal scrolling or clipped controls at 320 CSS pixels;
- whether a visual Result has a usable text equivalent; and
- intentional differences caused by PinBoard's local-first, one-class scope.

## Improvement rule

An observation becomes an improvement candidate only when it reduces classroom friction, improves safety/accessibility, or supports the confirmed local-first outcome. Record the observation, proposed change, expected effect, and non-effect. Accepted changes must add or update a regression test before the comparison script is rerun.

## Official baseline sources

- [Join flow](https://docs.wooclap.com/en/articles/674864-how-to-participate-in-an-event)
- [Identity](https://docs.wooclap.com/en/articles/674920-can-i-identify-the-participants)
- [Word Cloud](https://docs.wooclap.com/en/articles/2824395-word-cloud)
- [Brainstorming](https://docs.wooclap.com/en/articles/3696263-brainstorming)
- [MCQ](https://docs.wooclap.com/en/articles/8513348-mcq)
- [Poll](https://docs.wooclap.com/en/articles/8333007-poll)
- [Results export](https://docs.wooclap.com/en/articles/674961-how-to-download-or-export-event-results)
- [Reset prior results](https://docs.wooclap.com/en/articles/674933-how-to-delete-results-from-a-previous-session)

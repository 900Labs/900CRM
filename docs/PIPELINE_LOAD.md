# Large Pipeline checks

Use the same [501-deal CSV](../scripts/generate-pipeline-fixture.mjs) and
the same build for each machine. Use an empty, disposable OS account.
Import writes to the account's CRM database. Keep real records out of this test.

## Desktop test

Create the file once from the repository root with a supported [Node.js version](../README.md#prerequisites).
The command works in a POSIX shell and in Windows Command Prompt.

```sh
node scripts/generate-pipeline-fixture.mjs > pipeline-501.csv
```

1. In Settings, open Data and import the file as Deals CSV. Map `title`,
   `value`, `currency` and `stage`. Expect 501 created and zero errors.
2. Quit the app, start it again and open Pipeline. Time the first open from
   the navigation action until the Lead count, total and first usable card
   are all present. Record startup separately. Repeat twice, keeping the
   first result separate from the warm runs.
3. Scroll the **Lead column** from top to bottom and back. On small screens
   scroll the page down to the board first. Watch for blank areas, overlapping
   cards, jumps and pauses. Check that long titles have enough room. With
   focus in the column, use End and Home to reach the last and first cards.
4. At the bottom, enter each search below. Check the Lead count and total.
   Click the single matching card and open its full deal. Clear the search
   and confirm the complete total returns.

| Deal search | Lead count | USD total |
|---|---:|---:|
| Empty | 501 | 125,751 |
| `Pipeline QA 00` | 100 | 5,050 |
| `Pipeline QA 0000` | 1 | 1 |

Use a 4 GB Linux desktop and a 4 GB Windows 10 machine with mechanical
storage for the [roadmap exit check](PRODUCT_ROADMAP.md#slice-1-compat-and-load-p0).
Record the exact OS, WebView version, CPU, RAM, drive type, screen size,
package hash, app version and source revision. Note peak memory for the app
and its WebView processes, first and repeated load times, scroll duration,
longest visible pause, filter results and whether the last card opens.
Attach a screen recording of the synthetic workspace if a stall needs review.
Do not count container, SSD or browser timings as physical HDD results.

## Repeatable source checks

The [low-resource suite](LOW_RESOURCE.md) runs these board scenarios in the
production frontend at 4× and 6× CPU slowdown. It also checks Day and
Contacts and compares timing and heap medians against a compatible earlier
report.

Run these at the repository root after installing the development dependencies.

```sh
cargo test --locked -p crm-core --test paged_workspace pipeline_board_fixture -- --nocapture
PIPELINE_BENCH=1 npx playwright test e2e/pipeline-load.smoke.spec.ts --workers=1
```

The Rust fixture reads 501 deals, 1,504 related activities and 1,003 active
links alongside 12,000 unrelated activities. It checks deduplication and
separate EUR and USD totals. The printed timings exclude data creation,
desktop messaging and rendering.

Chromium uses simulated desktop calls and 501 or 601 cards in a single
column. Each `PIPELINE_METRICS` record includes time from navigation to the
first card and totals, time to filter to one result, mounted card counts and
30 scroll steps. Each step waits for two animation callbacks. The reported
95th percentile includes that wait. It measures a step, not a single frame.
Use the same browser, build mode, viewport and machine load when comparing runs.
The assertions check behavior without imposing a machine-specific time limit.

The [development profiles](LOW_RESOURCE.md#reading-a-report) measure a rapid
search from the first and last keystrokes as well as retained JavaScript
memory on the compiled board. Both timers wait for a single Lead, USD 1
and the matching card in the list viewport. Check both times because
the final key can be fast even when earlier keystrokes stall.
Compare the same fixture at the same slowdown. Confirm a typed query, a
pasted replacement and clearing the input all return the expected totals.

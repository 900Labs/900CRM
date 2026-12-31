# Performance on older computers

The [support floor](PRODUCT_ROADMAP.md) is a 4 GB desktop with mechanical
storage. Keep ordinary work responsive as the database grows. Use synthetic
records and a disposable profile for every test.

## Everyday checks

From the repository root, install the [development prerequisites](../CONTRIBUTING.md)
and run the following commands. The browser check needs port 17328 free.

```sh
npm ci
npx playwright install chromium
npm run test:low-resource
npm run test
python3 -B scripts/low-resource/test_linux_vm_probe.py
python3 -B scripts/low-resource/test_linux_vm_report.py
cargo test --locked -p crm-core --lib contact_insights -- --nocapture
cargo test --locked -p crm-core --lib duplicate_lookup_avoids_quadratic_work -- --nocapture
cargo test --locked -p crm-core --test contact_duplicates_load -- --nocapture
cargo test --locked -p crm-core --test activity_history -- --nocapture
cargo test --locked -p crm-core --test paged_workspace pipeline_board_fixture -- --nocapture
```

[CI](../.github/workflows/ci.yml) and [local preflight](../scripts/run-release-preflight.mjs)
run the same browser checks after building the frontend and include the
database tests through the Rust workspace suite. A local run against an
already built production frontend can use `npm run test:low-resource:built`.
Rebuild after editing the app. Avoid running two builds or previews in the
same checkout at once.

### What fails the checks

- **Contacts and Leads.** The list requests insights for the visible contacts.
  Opening a 50-row Contacts page takes one insights call with either zero
  or 10,000 unrelated activities. The [browser fixture](../e2e/contact-load.smoke.spec.ts)
  checks the requested IDs again after paging and filtering. It checks direct
  and linked follow-ups, overdue status and deals with no next action.
  Contacts waits 50 ms after individual keystrokes and sends clears and
  pasted queries immediately. It prioritizes current rows over duplicate
  checks, makes stale rows inert and discards obsolete responses. The table
  keeps its border without a blurred shadow. The [browser regression
  test](../e2e/contacts-sort.smoke.spec.ts) checks the computed shadow in
  both lists before, during and after a search. It pauses the debounce,
  checks the old rows are inert and opens the fresh result with Enter.
  Recheck installed WebKitGTK typing after table style or loading changes.
- **Large histories.** The [SQLite tests](../crates/crm-core/src/storage/contact_insights/tests.rs)
  check 10,000 contacts, 4,001 deals and 50,620 activities. They compare query
  work before and after adding unrelated records. A separate dense case
  walks 24,000 related rows. Each call examines up to 500 activity or link rows
  for at most 100 contacts. A page may be empty and still have a continuation.
  A busy contact can require several calls. The client keeps the best
  candidates for each contact and stops paging when the view changes.
- **Duplicate review.** The native tests bound SQLite work for 10,000 distinct
  contacts and check the first and last pages of 124,750 matches. The UI
  loads 50 options per page. Confirm the selected pair before merging.
- **Dashboard.** A synthetic workload of 10,000 activities, 601 deals and
  601 leads checks that pending work is indexed in one pass instead of
  scanning the entire history for each deal and lead.
- **Day.** The [startup check](../e2e/day-load.smoke.spec.ts) opens 10,007
  activities with 601 deals, two contacts and one organization. It requires
  one compact schedule and separate batches for details, links and labels
  for the visible tasks. Paging changes the IDs without reading the schedule
  again. Reading a full activity page, loading record catalogs or fetching
  individual records during startup fails the check.
  The [component tests](../apps/desktop/src/lib/components/ActivityDay.test.ts)
  cover late, missing and moved tasks. The schedule still scales with activity
  count. Opening **Log to** loads the contacts, organizations and deals.
  The test checks keyboard focus, the last deal and a linked SMS entry.
  The [SQLite fixture](../crates/crm-core/tests/activity_history.rs) uses
  10,007 tasks sharing a date with 1 KiB of notes each. It requires Day to
  transfer less than one fifth of the serialized full rows and verifies that
  replacing off-screen notes leaves the schedule unchanged.
- **Pipeline.** The [501- and 601-deal checks](PIPELINE_LOAD.md) verify
  totals, filtering, card overlap, access to the first and last deals and
  fewer than 60 mounted cards. The board still loads all deal pages.
  [Virtual list tests](../apps/desktop/src/lib/components/VirtualList.test.ts)
  check how multiple size notifications are applied in a frame and that
  leaving the view cancels queued measurements.
- **Measurement coverage.** Missing samples, skipped profiles or invalid
  metrics fail the full performance run. Use the ordinary Playwright config
  for focused smoke tests.

### Reading a report

The production preview runs one Chromium worker at 4× and 6× CPU slowdown.
Each profile repeats five scenarios three times for 30 samples. Day measures
from a fresh document to an enabled task action and its linked contact label.
Contacts timing starts on navigation and ends after rows and follow-up text
appear. The three recorded insight calls cover initial load, the next page
and the first filter. Clearing the search restores the 50-row page before
the test types `Test001` one character at a time.
Pipeline opens through a fresh document and waits for totals and the first
card. Each of the 30 scroll steps waits for two animation callbacks.

Read the median times in milliseconds. All three filter measurements use
the 300 ms target. The Day startup target is 5 seconds and the other
opening times use 1 second.

- **Bulk filter** includes inserting a complete query in one operation.
- **Whole query** starts before sending the first key. It includes automated
  key delivery and any waits between keys. Contacts requires one usable row
  with the expected name, health and follow-up. Pipeline requires the Lead
  count of one, the USD 1 total and the `Opportunity 0000` card intersecting
  the list viewport.
- **Last key** starts just before the final key of that same rapid query.
  Both clocks stop together. A sample with a shorter whole-query time than
  its last-key time fails validation.

The browser checks the page on animation frames. A separate installed
display test samples the screen. Older baselines still support comparisons
for unchanged measurements. Pipeline reports without `wholeQueryMs` stopped
the last-key timer at the total, so that comparison starts fresh.

After timing, Chromium collects garbage and reports the retained JavaScript
heap in decimal MB. This includes the simulated database and test bridge.
It excludes the native app, other WebView memory and transient allocation
peaks. Compare it only within the same fixture and browser. Use installed
process measurements for the desktop memory goal.

The [reporter](../scripts/low-resource/reporter.mjs) writes samples, medians
and warnings to `dist/low-resource/results.json`. Locally it compares with
the preceding report at that path. Set `LOW_RESOURCE_BASELINE` to a saved
JSON file to keep a fixed comparison. CI looks for the last successful
push to main, adds a job summary and retains the new report as the
`low-resource` artifact for 30 days. The first run or a change to the OS
family, architecture, browser version or measurement format can start a new
baseline.

Timing warnings are advisory. Review any increase of at least 25% and 50 ms
together, or 25% and 10 ms for a scroll step. Review retained heap growth
of at least 25% and 1 MB together. The startup, workspace and filter goals
below also trigger warnings independently. Confirm warnings by repeating both
builds on the same host with the same data and no competing work. Check the
raw samples and longest pauses before accepting a new baseline. A busy runner
can affect every result. Browser CPU slowdown leaves native code, memory
and disk unrestricted. The test bridge simulates desktop commands.

## Desktop targets

| What to measure | Engineering goal |
| --- | --- |
| Cold launch until the first usable screen | Under 5 seconds |
| Opening a workspace with usable content | Under 1 second |
| Searching or filtering until results appear | Under 300 ms |
| App and WebView combined during ordinary work | Under 500 MB |
| Hangs, crashes, lost edits or damaged records | Zero |

Record the exact build, OS, WebView, data volume, memory accounting and disk
conditions. Measure first use and warm repetitions separately. Check search,
scrolling, import and rollback, backup and canceled restore, then reopen and
check the original records. Follow [device acceptance](ACCEPTANCE.md) and
the [Pipeline checklist](PIPELINE_LOAD.md) for physical Windows 10, Ubuntu
22.04 and Debian 12 results. Keep emulated runs separate from device results.

## Installed Linux candidate

For each candidate, repeat the [desktop trial](../scripts/low-resource/linux-vm.sh)
using a trusted 0.10.0 amd64 Debian package from the build under test. Run
the previous package against the same guest assets for comparison. Use
the same probe and restore setting, with a different output directory
for every run. When measurements disagree, repeat both packages in reverse
order without running builds alongside them. This is a separate check from
the browser profiles in CI.

CI checks the guest scripts, [sampler](../scripts/low-resource/test_linux_vm_probe.py)
and [report reader](../scripts/low-resource/test_linux_vm_report.py)
without running the desktop. An incomplete report, a failed database audit
or a guest that fails to power off cleanly fails the installed check. The
[report reader](../scripts/low-resource/linux_vm_report.py) also flags
missed timing and combined memory goals for review. It checks accessibility
observations and requires app and WebKit memory readings for each step
from the populated Day screen through cancellation. The first window can
appear before WebKit starts.

The host needs Bash, Python 3, QEMU for x86-64, Docker and a local Debian
12 slim image for each of the host and amd64 architectures. On an amd64
host the same image serves both purposes. If the images have different tags,
set `CRM_VM_EXT4_IMAGE` to the host image and pass the amd64 tag as the
first argument below. The [guest builder](../scripts/low-resource/linux-vm-root.sh)
downloads packages from Debian. Allow several GB of temporary space.

```sh
mkdir -p dist/low-resource
bash scripts/low-resource/linux-vm-root.sh debian:12-slim dist/low-resource/guest
bash scripts/low-resource/linux-vm.sh dist/low-resource/guest /path/to/candidate.deb dist/low-resource/run-1
```

Use fresh directory names for each invocation. Rebuild the guest if
[its startup script](../scripts/low-resource/linux-vm-init.sh) changes.
Set `QEMU_SYSTEM_X86_64` and `QEMU_BIOS_DIR` for installations outside the
usual search paths. The guest runs offline with two emulated CPUs, 4,096 MiB
of RAM, no swap, software rendering and limits of 12 MiB/s and 100 operations
per second on each virtual disk. It installs the package, initializes a
disposable database and drops the guest's filesystem caches before launch.

The [desktop probe](../scripts/low-resource/linux-vm-probe.py) uses 51
contacts, 601 deals and 10,007 activities. It observes the populated Day
screen separately from the first window, then checks Contacts, Pipeline,
search, cancellation of a native folder picker, exit and database integrity.
After filtering Contacts, the probe finds the current table on each
attempt. It requires exactly one fixture row with the expected health
and follow-up, and rejects incomplete traversals. A single visible
match with details still loading cannot pass.
For native rows, read the name button and the Health and Next follow-up
cells at the same row index. Verify that the row still belongs to that
contact. For older packages that expose a single button for the entire
row, check the combined label inside the Contacts table. Use the same
probe for both packages and record which markup each used. The observation
time can change when a screen reader needs more table queries.

Set `CRM_VM_TEST_RESTORE=1` for the additional backup and restore cancellation
exercise. It makes a change after the backup and checks that cancellation
preserves the newer data. Review the process exit status and
`serial.log` before using `metrics.json`. A failed run can leave partial
measurements and a screenshot. Save the package SHA-256 and guest versions
with the report.

For [screen reader checks](ACCEPTANCE.md#screen-reader-checks-after-the-timed-build),
test with Orca separately from the timed workflow. Check what it generates
on focus and after Tab reentry. A correct status in the accessibility tree
does not guarantee an announcement. Record the reader version, whether
audio was available and any pause between focus and typing.

### Reading native memory

Wait for Openbox to advertise its window manager and client list before
starting the launch timer. Record this desktop setup time separately. A
missing window manager is a setup failure. Keep the 150-second application
deadline and preserve failed samples. Never force a window to appear during
a scored run. See the [cold starts](ACCEPTANCE.md#cold-starts-on-december-31)
and [earlier timeouts](ACCEPTANCE.md#installed-startup-and-memory).

The guest checks that no earlier 900CRM or WebKit process is still active
before launch. It records the launched app's process ID and rejects a
second app. A complete reading requires positive PSS from that app,
the WebKit renderer and the network helper. The probe includes all
`WebKit*` processes on the isolated desktop, including extra helpers.
Keep other apps out of the guest because the probe uses process names
for helpers and does not check their parentage.

The sampler reads Linux `smaps_rollup`, waits 250 ms between reads and
wakes on phase changes. Short spikes can still go unobserved. The guest
runner passes `--require-attribution` to the reader. Each complete peak
and timed checkpoint in version 1 includes a `memory_processes` list
with IDs, names, roles and PSS. To review an older report directly, omit
the flag. The reader labels reports without that evidence as legacy.

- Use `peak_combined_pss_kib` for the 500 MB warning. Proportional set
  size (PSS) apportions shared pages. Adding resident sizes (RSS) can
  count them twice. Convert KiB to decimal MB by multiplying by 0.001024.
- `memory_overall_peak` identifies the largest complete reading and its
  phase. `memory_phases` records sample counts and the main process and
  helper contributions at each phase's combined peak. Their individual
  maxima may occur at different times. A phase names the action underway
  when the sample was taken. It cannot identify what allocated those bytes.
- Compare `pss_anon`, `pss_file` and `pss_shmem` fields for anonymous,
  file-backed and shared memory. An unavailable breakdown is null.
  If a partial reading exceeds the complete peak, report both numbers
  and leave the larger peak unattributed. The warning shows both values
  when the higher, incomplete reading crosses the budget.
- `memory_at_checkpoints` captures fresh readings after each timed step.
  Window mapping is an intermediate time within launch. The first
  populated screen gets the startup memory checkpoint. The shutdown
  phase includes a sample immediately before closing the window.

Use the same probe revision for both packages. Older reports without
phase counts need a new run for this comparison. CPU emulation, software
rendering and accessibility queries all add time. Reserve physical device
conclusions for hardware.

The guest records accessibility attempts, nodes visited and time spent
observing startup and Contacts in `accessibility_observations`. It verifies
the follow-up and expected health on the same row, then checks the filtered
table for a single fixture contact. The observation time can overlap app
work. Do not subtract it to estimate pure app latency.

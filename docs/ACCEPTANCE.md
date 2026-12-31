# Desktop acceptance before release

The December 14 kit predates these changes. Use a fresh 0.10.0 build
throughout a run. Record the candidate revision, any local changes,
package hashes, OS and WebView versions, hardware and results. Use disposable
OS accounts and synthetic records. Keep backups of both workspaces before
testing restore or merge.

## Unsigned 0.10.0 candidate

Features remain frozen. Use only the four files below from
[unsigned packaging](https://github.com/900Labs/900CRM/actions/runs/52995628599)
at [`abea3d36`](https://github.com/900Labs/900CRM/commit/abea3d3602a3dcb2f8f67cf59a865af6ac077f72).
Earlier December 29, 30 and 31 builds have the same version and filenames.
Compare SHA-256 before installation. Keep upgrade fixtures separate.

**Hold for release.** Complete the [device, account and language checks](#still-needed).
Confirm [screen reader output by package](#screen-reader-checks-on-december-31),
performance on a 4 GB computer with
a mechanical disk and original installer upgrades on Windows 10.
The test packages have no verified publisher signature. The signed updater
is disabled. No release draft was requested.

### Verified installer hashes

| Package | SHA-256 |
|---|---|
| `900CRM_0.10.0_amd64.AppImage` | `272e90c2264af99262ab748e23793376b981b833a55fdb3c64c68ca9eccaff32` |
| `900CRM_0.10.0_amd64.deb` | `dda637b5f7dbcbdbacf980db20b8afa73d8f7493ef401c427e23d2daa170b42b` |
| `900CRM_0.10.0_x64-setup.exe` | `f3116e2279cfe6ac1f3cb116e6f8be555bc1c552d232e4cae679d17d57ddca75` |
| `900CRM_0.10.0_x64_en-US.msi` | `b0958b471fd8d032f8d7b3e05efdbce069643a0f3341fb254279e617096eb0f8` |

Both platform archives passed digest, package, metadata, checksum and
software bill of materials checks against the same source revision.

### Installed checks on December 31

[All 26 Windows jobs](https://github.com/900Labs/900CRM/actions/runs/52995657351)
passed. The 24 installer scenarios ran on Windows Server 2025 build 26100
with WebView2 158.0.4370.61.
All 24 receipts matched their installer hashes and source revision.
Each format passed fresh use, protection, encryption, contacts, drafts,
board, transfer, exchange, rollback, backup, printing and upgrade.
Uninstall preserved the test workspace. Sixteen English and Arabic PDFs
passed content and margin checks on all 64 pages with background graphics
both on and off.

Both installers included the dependency notices and the 900 Labs metadata.
The extracted x64 executables differed only in their installer markers.
The old and new MSIs share the per-machine scope and upgrade code with different product codes.
The [MSI](https://github.com/900Labs/900CRM/actions/runs/52995657351/job/164099066272)
and [EXE](https://github.com/900Labs/900CRM/actions/runs/52995657351/job/164099066435)
upgrades used installers rebuilt from the 0.9.0 tag and a synthetic
schema 10 workspace created by the original core. The exact draft files
still need separate device tests.

The [Windows MSI](https://github.com/900Labs/900CRM/actions/runs/52995657351/job/164099066396)
and [EXE](https://github.com/900Labs/900CRM/actions/runs/52995657351/job/164099066639)
passed the single-task deletion exercise. On installed Debian 12, Escape
restored focus without changing any record. Confirming deleted February 29
only. January 31 and March 31 retained their IDs, times and contact and
deal links after restart. SQLite integrity and foreign-key checks passed.

[Hosted Linux](https://github.com/900Labs/900CRM/actions/runs/52995628599/job/164092355894)
launched the installed Debian package and extracted AppImage on Ubuntu
22.04 and Debian 12. The executable required glibc 2.34.

Two offline virtual desktops also exercised direct FUSE launches on
Ubuntu 22.04 and Debian 12. Eight candidate starts and two starts of the
internal December 14 baseline mounted without elevated privileges,
closed and unmounted cleanly. The same task survived replacement and
removal on each system. That baseline already used schema 18. Two of
the eight candidate launches, one per system, migrated a schema 10 sample to 18.
The contact, deal and activity retained their links after removal.

On Ubuntu 24.04 the original 0.9.0 Linux packages stopped during
notification initialization before creating a workspace. The installed
Debian package and extracted AppImage both migrated a separately prepared
schema 10 workspace to 18. Records, links, search and French preferences
survived relaunch. Removal retained the workspace.

### Offline desktop workflows on December 31

On emulated Ubuntu 22.04 and Debian 12, eight English and Arabic PDFs
passed all 32 pages of checks for line order, totals, terms, white margins
and exclusion of private deal text.

On both systems the installed Debian package upgraded an encrypted
workspace from the internal December 14 build. The app lock and database
encryption survived a GNOME Keyring restart. Each wrong credential failed
independently. The retry delay persisted across restarts. Disabling app
lock left the database encrypted. Cancelling an import rollback preserved
the deals and confirming removed them. When a database reader blocked
restore, both imported deals remained intact after the failed restore and shutdown.

Both installations sent one timed reminder to a local desktop notification
recorder. Neither sent a duplicate on the next poll. The Ubuntu test closed
normally. On Debian, Alt+F4 timed out after 45 seconds and the test runner
stopped the process. This test ran without the HTML example below.
A fresh Debian installation delivered one reminder, closed normally and
passed database integrity and foreign-key checks.
Verify visible notifications and immediate shutdown on physical desktops.

On Debian 12 the app closed normally in 12 ordinary trials, three after
printing and one after a restore. Two separate sidebar checks returned
the correct roles but timed out on Alt+F4. A diagnostic reproduced the
timeout after opening and closing a second window with an HTML example.
The app still answered accessibility queries and closed normally through
the window manager in 43 ms. With only the app open, Alt+F4 closed it in
68 ms. Both databases passed integrity and foreign-key checks. The shortcut
failure remains unexplained. Repeat these checks on a physical desktop.

On Debian, local TLS services received one confirmed SMTP submission
and two distinct CalDAV events. IMAP preserved read flags. Cancellation,
a duplicate event, an explicit retry and credential checks after restart
passed. The installed app also exported a Pocket page and synthetic
snapshot. Chromium and WebKit at 375 px generated returns without network
requests. The actual Chromium download imported once, replay added
nothing and the stored call retained its contact link after restart. The
original task stayed open. Real providers and phone file pickers remain unverified.

### Screen reader checks on December 31

**Contacts and Leads.** The installed Debian package exposed all nine
Contacts columns and eight Leads columns to AT-SPI on Ubuntu 22.04 and
24.04. Each test read individual cells, reversed the two contacts by name,
opened the right record with Enter, Space and a click in another cell, and
closed normally. Orca generated the name and button role on focus. On
Ubuntu 22.04 the first speech check timed out reading the live log. A
repeat verified each utterance within its original focus window after the
log flushed. Debian 12 also returned the correct name, health and next
follow-up in one row before and after filtering.

**Sidebar roles remain open.** The package format matters. Both packages
exposed the migrated contact through the table API on Ubuntu 24.04, but
only the Debian package reported the expected link and row roles there.

| Desktop and package | WebKitGTK loaded | Accessibility result |
|---|---|---|
| Ubuntu 22.04, installed Debian package | System 2.50.4 | Sidebar links appeared as forms and headings as document frames. Orca announced the names without “link”. |
| Ubuntu 24.04, installed Debian package | System 2.52.6 | Links and headings had the correct roles. Orca announced all three links. |
| Ubuntu 24.04, extracted AppImage | Bundled 2.50.4 | The probe read cells by coordinate. Sidebar links appeared as forms and a row as an input method window. Orca speech still needs testing. |

Standalone HTML links showed the same mismatch on Ubuntu 22.04.
The [WebKit correction](https://github.com/WebKit/WebKit/commit/a128ac0fce23e464d9238d06c363df624350835b)
restores a missing role value. The AppImage also supplies accessibility
libraries, so a system update alone cannot establish that the bundle
works. Retest both formats with a corrected runtime on physical desktops.

The installed Debian package passed the broader Contacts, Pipeline,
restore cancellation and focus checks on both Ubuntu releases. Separate
virtual audio captures on Ubuntu 22.04 and Debian 12 contained non-silent
samples. The Ubuntu debug log included invalid text bytes, so the complete
utterance count is uncertain. Check intelligibility on physical speakers.

### Cold starts on December 31

A [diagnostic run](#installed-startup-and-memory) showed a window manager
readiness gap. The other timeouts lacked pre-launch readiness data.
The probe now waits for Openbox to report its window manager and
client list before launching the app.
Desktop setup took 8.72 and 8.75 seconds. The 150-second application
deadline stayed in place. Neither run needed manual intervention.

Two fresh offline Debian 12 guests used two virtual CPUs, 4 GiB RAM,
100 IOPS and 12 MiB/s per disk. Both opened the same test data with
51 contacts, 601 deals and 10,007 activities. Both passed backup, restore
cancellation, database integrity and shutdown checks.

| Measurement | First boot | Second boot | Engineering target |
|---|---:|---:|---:|
| Window visible | 7.38 s | 7.42 s | Record separately |
| Day usable | 25.40 s | 26.46 s | Under 5 s |
| Open Contacts | 3.05 s | 3.59 s | Under 1 s |
| Filter Contacts | 2.02 s | 2.37 s | Under 0.30 s |
| Open Pipeline | 3.54 s | 4.22 s | Under 1 s |
| Filter Pipeline | 3.69 s | 4.06 s | Under 0.30 s |
| Peak combined app and WebKit PSS | 343.2 MB | 342.6 MB | Under 500 MB |

Five timings missed their targets in each run. These measurements include
CPU emulation and accessibility queries. The probe now reads individual
cells on the same row. Repeat the timings on physical machines
using the [low-resource procedure](LOW_RESOURCE.md#desktop-targets).

### Source review on 2026-12-31

All five [main CI jobs](https://github.com/900Labs/900CRM/actions/runs/52995600108)
passed. Local verification covered 20 preflight stages, 467 frontend tests,
35 Linux probe and report tests, and 230 compiled Chromium and WebKit
cases. At 4× and 6× CPU slowdown all 30 cases passed. Comparing the 58
medians with the source tree used for `cbab2170` produced no warnings.

Both production and full npm audits returned zero findings with [SvelteKit 3.1.1](https://github.com/advisories/GHSA-3r8g-jcqq-3p5j).
The Vite plugin keeps imports used only in Svelte templates. The static
adapter writes the single desktop entry point. Test a clean production
build in both browser engines and open Day in the installed app before
accepting a new package. A successful compilation alone missed a blank
screen with an earlier plugin.

The Rust and JavaScript [Tauri](https://github.com/advisories/GHSA-7gmj-67g7-phm9)
versions now match at 2.11.1. The workspace uses
[serde_with 3.21.0](https://github.com/advisories/GHSA-7gcf-g7xr-8hxj)
and no longer resolves rand 0.7.3 or the yanked field-offset version.
RustSec reported no vulnerability entries on either lockfile. The updater
audit was clean. The workspace still has seven unmaintained crates and two
soundness warnings. GTK 3 pins [glib 0.18](https://rustsec.org/advisories/RUSTSEC-2024-0429.html)
and the locked desktop runtime requires
[tao 0.35](https://rustsec.org/advisories/RUSTSEC-2026-0717.html).
The first warning concerns a string iterator and the second concerns opening
an X11 display. The remaining GitHub alert concerns
glib. [Dependabot](https://github.com/900Labs/900CRM/actions/runs/52983301006)
could resolve only 0.18.5 with the current GTK dependencies.
Recheck both warnings and the locked versions before distribution.

## Superseded first December 31 build

The [earlier packages](https://github.com/900Labs/900CRM/actions/runs/52983317195)
at `cbab2170` passed [Windows acceptance](https://github.com/900Labs/900CRM/actions/runs/52983354727).
The same build exposed Contacts rows as buttons. On Ubuntu 24.04, table
queries returned only the header. On Ubuntu 22.04, the first data row
returned no cells by coordinate. Tab could still reach and open a contact.
A standalone table reproduced the problem. [PR #197](https://github.com/900Labs/900CRM/pull/197)
keeps the native row and places the button in the name cell.

## Superseded December 30 build

The following measurements and hashes belong to [`eb284877`](https://github.com/900Labs/900CRM/commit/eb28487782a5a8c4ef6d2d9443447a36fb7b2913)
from [packaging](https://github.com/900Labs/900CRM/actions/runs/52652796060)
and [Windows acceptance](https://github.com/900Labs/900CRM/actions/runs/52652823785).
This build predates individual activity deletion and the dependency updates.
Keep its results for comparison only.

### Historical installer hashes from December 30

| Package | SHA-256 |
|---|---|
| `900CRM_0.10.0_amd64.AppImage` | `614199837f424b21677cdcdac105fe5257392801e50caf4f4730b23f8a98e73a` |
| `900CRM_0.10.0_amd64.deb` | `99b902b99d256899b05cece1648b3839d53c700622bab69239073531ebe2272d` |
| `900CRM_0.10.0_x64-setup.exe` | `04f8feadab301d070e44676a6f1dde214212ef8e82ff76b536cd31b6b63cccca` |
| `900CRM_0.10.0_x64_en-US.msi` | `9f91adebdf59d599e2849aaaa1a665cc1bbc46ef3f10dcb5a3f6fd6d4fbbfa8d` |

### Windows package checks

The [Windows build](https://github.com/900Labs/900CRM/actions/runs/52652796060/job/162946191443)
produced both unsigned installers. The extracted x64 apps contain 0.10.0,
900 Labs metadata and both dependency notices. Only their Tauri installer
markers differ. Neither file provides a verified Windows publisher.

The draft and replacement MSI files have matching upgrade codes, different
product codes and per-machine scope. Both look for WebView2 and can download
a bootstrapper when it is missing. Preinstall WebView2 for offline tests.
An installer metadata comparison cannot establish that the draft starts or
that the device upgrade works.

All 26 jobs in [Windows acceptance](https://github.com/900Labs/900CRM/actions/runs/52652823785)
passed. All 24 installer receipts matched the packaging revision, test
revision, run and package hashes. Windows Server 2025 build 26100 with
WebView2 158.0.4370.61 passed fresh use, combined protection, encryption,
contacts, drafts, board, transfer, exchange, rollback, backup, print and
upgrade in both formats. Each uninstall preserved the workspace.

Both [MSI](https://github.com/900Labs/900CRM/actions/runs/52652823785/job/162952084033)
and [EXE](https://github.com/900Labs/900CRM/actions/runs/52652823785/job/162952083998)
upgrade jobs used installers rebuilt from the 0.9.0 tag and a synthetic
schema 10 workspace created by the original core. Neither exercised the
original draft bytes. Keep exact draft installation and Windows 10 open.

The [MSI print job](https://github.com/900Labs/900CRM/actions/runs/52652823785/job/162952083957)
and [EXE print job](https://github.com/900Labs/900CRM/actions/runs/52652823785/job/162952084085)
produced 16 PDFs. White margins, English and Arabic text, 100 ordered
lines, tax, totals, terms and exclusion of private deal text passed across
64 pages with background graphics both on and off.

### Linux package checks

The [Linux job](https://github.com/900Labs/900CRM/actions/runs/52652796060/job/162946191366)
built both x64 files on Ubuntu 22.04. Both GitHub archives, package
digests, build metadata and the software inventory passed verification.
The inventory includes zbus 6.10.0. Both formats launched on Ubuntu
22.04.5 and Debian 12 with a clean schema 18 database and an integrity
result of `ok`. The binaries need glibc 2.34. The test systems supplied
2.35 and 2.36. The hosted AppImage test uses extracted `AppRun`.

**Direct AppImage launch.** Offline Ubuntu 22.04.5 and Debian 12 amd64
guests mounted the AppImage through FUSE as an ordinary user. All eight
launches across the two guests closed and unmounted cleanly. Each guest
ran the candidate twice, created a task with the December 14 internal
0.9.0 build and reopened it in the candidate. The same task ID survived
file removal. Integrity and foreign keys passed. Both builds used schema
18 in this test. The internal build differs from the original draft.

**Original Linux draft.** On Ubuntu 24.04.5 with glibc 2.39 both original
0.9.0 desktops exited with code 134 during notification plugin setup
before opening a window. This happened with both empty and existing
profiles. The [fix](https://github.com/900Labs/900CRM/commit/c85c1f0)
came after the draft. The original Linux packages are also incompatible
with the older glibc versions on the two target distributions.

On that same offline Ubuntu 24.04 desktop, upgrading the actual draft
Debian package through `dpkg` and replacing the original AppImage with
the new one both worked. This AppImage check used extracted `AppRun`.
The new app passed an empty start and migrated a separately prepared
schema 10 backup to schema 18. The linked call, IDs, dates, preferences,
French UI and search results survived relaunch. Removal preserved the
workspace and both database checks passed. The broken draft could not
create that workspace through its own UI.

### Installed workflow checks

The following checks used the installed x64 Debian package in offline
Linux desktops under translation. They used synthetic records.

**Keyboard and board.** Ubuntu 22.04.5 and Debian 12 passed keyboard
navigation in all seven workspaces at 800 px in Arabic dark mode. Escape
returned focus during merge, Cancel kept the original, and choosing the
incoming record applied the change. Both systems preserved the saved
view and returned focus after Escape and Cancel in the deletion dialog.
Native CSV import, reopen, filtering and reset showed 501, 100 and one
deal with totals of $125,751, $5,050 and $1. Home, End, drawer focus
and the app's Back control worked. Alt+Left produced no visible history
change. Native Back and Forward remain open.

**Printing.** Cancel and Print to File worked for short and 100-line
quotes in English and Arabic on both desktops. All eight PDFs passed
text, ordering, tax, totals, terms, privacy and white margin checks on
32 pages. The Arabic total put USD after the amount on Ubuntu and
before it on Debian. Check the paper output separately.

**Screen reader.** Orca generated the cancellation message and warning
on both systems. Debian included “link” for Contacts, Pipeline and
Settings. Ubuntu generated the names without the
roles. Its accessibility client read role 87 (form) while WebKit
reported a localized link. A standalone WebKit page reproduced the
discrepancy. Speech Dispatcher and eSpeak NG generated non-silent audio
in a virtual sink on each desktop. Intelligibility and speaker playback
still need a listener.

The Debian role reader twice stopped on an empty accessibility node.
After the reader skipped empty nodes, Debian returned 88 (link) on all
three items. One wrapper timed out after collecting these values. The
repeat verified the main window had regained focus before Alt+F4 and
exited normally. Ubuntu still reported 87 with the same role assertions.

**Ubuntu follow-up on December 31.** WebKitGTK 2.50.4 on Ubuntu 22.04
returned the same incorrect role on standalone HTML links on x64 and ARM64.
[WebKit corrected the role numbers](https://github.com/WebKit/WebKit/commit/a128ac0fce23e464d9238d06c363df624350835b).
The same desktop package on Ubuntu 24.04 with WebKitGTK 2.52.6 reported
role 88 and Orca generated all three link announcements. The broader
Contacts check and normal close timed out on that system. This result
only covers the focused link check. Use Debian 12 for screen reader
testing while Ubuntu 22.04 awaits a corrected system package.

**Rollback and shutdown.** On each distribution, two separate imports
created two deals worth $40. Cancelling preserved the deals. Confirming
row rollback cleared the imported items from Pipeline, Day and pending
review. Confirming pre-import restore in the other test left zero active
deals. On Debian, all six ordinary closes, three closes immediately after
PDF creation and one immediately after successful restore exited normally
with clean database checks. Repeat these on hardware because an earlier
build sometimes crashed on exit.

**Protection and notifications.** Both distributions upgraded the
December 14 internal Debian package in place. The encrypted workspace and
app lock survived the upgrade and a GNOME Keyring restart. Each wrong
credential was rejected independently. The correct pair reopened the
same contact and updated the old verifier. Eight wrong codes reached
the retry limit, which persisted after restart. Disabling app lock removed
the keyring item and left encryption in place.

Each desktop received one D-Bus notification for a task due in five
minutes. There was no repeat in 66 seconds and no notification for the
completed, all-day, overdue or out-of-window controls. A listener captured
the calls. Visible reminders need a desktop check.

With an external SQLite reader active, restore reported a locked database
on each system. After the reader disconnected, both apps closed normally
and kept the two deals worth $40. All 22 launches across the two protection
and recovery suites exited cleanly.

**Mail and calendar.** The installed Debian app used isolated test
servers and a temporary certificate authority. IMAP rejected a certificate
name mismatch, then fetched five headers over TLS 1.3 without changing
read flags. Reviewing and cancelling an email opened no SMTP connection.
Confirming sent one message to the local sink. CalDAV created a timed
and a date-only event, handled an occupied path and a temporary error,
and kept the original event intact on explicit retry (201, 412, 503,
201). Cancel made no request. The test found no test credentials after
restart in the checked profile files or native logs. Live services remain
untested.

**Pocket.** The installed Debian app exported the HTML page and reviewed
JSON through native file dialogs. Both files ran at 375 px in offline
Chromium and WebKit with HTTP and HTTPS blocked. Neither requested a
remote resource. The Chromium download matched byte for byte before
import, after import and after replay. The app rejected the wrong
workspace and stale reviews. Cancel wrote nothing. Import and replay
left one completed call with the correct contact, active link and notes.
The original follow-up remained open. These are desktop browser checks.

**Monthly tasks.** The Debian 12 desktop saved three tasks with contact and deal links,
scheduled at 09:30 Europe/Stockholm on January 31, February 29 and
March 31, 2028. The UTC times were 08:30, 08:30 and 07:30. Restart
preserved all three. Completing February and restarting again left the
other two pending. The database passed integrity and foreign-key checks.
The December 30 desktop could not delete one occurrence. The updated
[browser tests](../e2e/recurrence.smoke.spec.ts) use the Day and List controls
with simulated storage. They check cancellation, recovery from a failed
delete and persistence of both adjacent tasks after a reload. See the
[installed checks](#installed-checks-on-december-31) for the replacement build.

### Installed startup and memory

Two starts with the workday sample expanded by the
[guest probe](../scripts/low-resource/linux-vm-probe.py) failed to display
a window within 150 seconds in a disk-limited Debian 12 guest. The December
29 build also failed. A diagnostic repeat found the app and both WebKit
processes still running after schema 18 initialization. The session bus
responded and Openbox reported no managed window. Partial startup samples
were excluded from peak memory comparisons.

The same package completed the workload when the guest initialized a
fresh profile before loading 51 contacts, 601 deals and 10,007 activities.
Both methods used two virtual CPUs, 4 GiB RAM and disk limits of 12 MiB/s
and 100 IOPS. The window appeared at 14.805 s and Day was usable at
34.581 s. Contacts took 2.913 s to open and 2.594 s to filter. Pipeline
took 5.726 s and 4.686 s. All five timing warnings stand. The app and
WebKit peaked together at 332.8 MB proportional set size (PSS).

A separate experiment initialized a blank profile first, then loaded
the exact workday file used in the failed starts, applied the same
seeding step and dropped guest caches. The window appeared in 13.972 s.
Day was usable at 39.528 s. The workload finished at 349.9 MB peak PSS
and also missed all five timing goals. Cancelling restore preserved the
edit, database integrity passed and the app closed normally.
Record first launch and later launches separately. The test data alone
do not explain the difference.

The same workday file and probe completed on translated Debian with two
CPUs, a 4 GiB memory cap and no disk throttle. Day was usable at 4.410 s.
Combined peak PSS was 564.4 MB. All three completed runs preserved the edit
after cancelling restore, passed database checks and exited normally.
The environments differ in emulation, storage and system setup. Timings
include accessibility queries and concurrent host load. These trials cannot
isolate a cause or establish physical HDD performance.

**Cold launch follow-up on December 31.** After a timeout, the X server
reported a 1280 × 800 application window that the window manager had never
displayed. Manually displaying it revealed the populated Day screen. That
run still failed. In a separate cold run with the same package and data,
the guest needed another 8.374 seconds to prepare Openbox. Starting the app
after the desktop was ready displayed its window in 7.319 seconds and usable
Day content in 27.755 seconds without intervention. This isolates a race in
the test setup. It leaves the physical startup target open.

### Source checks on 2026-12-30

All 20 local checks passed, including 465 frontend tests, 430 Rust tests,
30 low-resource browser cases, 104 other browser cases and the updater
scenario. ESLint and Svelte diagnostics reported zero warnings. A second
run against the compiled UI passed 208 Chromium and WebKit cases. These
browser suites simulate desktop commands. All 29 Linux probe and result
validation tests passed. The local Chromium print driver passed text,
totals and margin checks on eight PDFs covering 32 pages. The Arabic
heading required the same extraction adjustment and visual check as on
December 29.

The [Ubuntu preflight](https://github.com/900Labs/900CRM/actions/runs/52652796060/job/162941898877)
passed 430 Rust tests and the [Windows Rust 1.89 job](https://github.com/900Labs/900CRM/actions/runs/52652823785/job/162941990139)
passed 426. Both ignored 16 documentation examples.

### Low-resource browser comparison

The first comparison with December 29 flagged 20 of the timing checks
during concurrent test setup. A repeat flagged 11. Two fresh, paired runs
then compared `eb284877` with `bdc7e6b3` in both orders. All 120 cases
passed. Each pair compared 58 medians. At 4× CPU slowdown, full Pipeline
queries for 501 and 601 deals rose from 107 to 168 ms and 83 to 140 ms in
the first pair. The reverse order flagged neither. At 6× the replacement
took 206–220 ms for these queries across both runs. Host load varied
substantially. The browser code, dependencies and fixtures were unchanged.
Use the paired results for comparison and keep the physical timing check open.

### Dependency review on 2026-12-30

The updated Linux tree resolves zbus 6.10.0 through both the notification
and keyring paths. Both locked Rust audits passed. The workspace still
reports nine unmaintained crates, three soundness warnings and one yanked
version. The updater lockfile had no warnings. The production npm audit
was clean and the full npm audit reported one high and two low entries.

The [high SvelteKit advisory](https://github.com/advisories/GHSA-3r8g-jcqq-3p5j)
concerns server-side remote form processing. This build uses static files
and has no remote form handlers. Two other version matches deserve a
separate check before distribution. The app uses a bundled UI, with no
external WebView or app-defined URI handler found in the
[desktop setup](../apps/desktop/src-tauri/src) for the
[Tauri origin advisory](https://github.com/advisories/GHSA-7gmj-67g7-phm9).
The [serde_with advisory](https://github.com/advisories/GHSA-7gcf-g7xr-8hxj)
concerns `KeyValueMap`. The app and its direct consumer `tauri-utils` 2.8.3
had no uses of that adapter in the reviewed sources. These are source
observations. Recheck the locked versions and integration paths before shipping.

## Superseded December 29 build

The previous source was [`bdc7e6b3`](https://github.com/900Labs/900CRM/commit/bdc7e6b32057d79711ca51053befaf5ba2f8d624)
for Windows and Linux. Use schema 18 and the default build with the updater off.
The [packaging run](https://github.com/900Labs/900CRM/actions/runs/52519774165)
and [Windows acceptance run](https://github.com/900Labs/900CRM/actions/runs/52519789361)
use the same revision. The first attempt at `ae24feff` stopped during
Rust linting before any installers were built.

### Historical installer hashes from December 29

These files passed the original packaging checks. Keep these hashes for historical comparison only.

| Package | SHA-256 |
|---|---|
| `900CRM_0.10.0_amd64.AppImage` | `66a08ca2166f97e1f011f6abb160799296d2bbfd4b5eaab5793d8ccc195fcf58` |
| `900CRM_0.10.0_amd64.deb` | `75b210b477115b73a702ed0f23ec76e222701d5fdeed8923c18dff099a70b79f` |
| `900CRM_0.10.0_x64-setup.exe` | `94f9ee453e5b1979d780c597d4e7af7f7a68d16606e7f8d3676e208df89869fb` |
| `900CRM_0.10.0_x64_en-US.msi` | `1f16c1698a0fdcbe3180da8534e1745e72b6732a35f9c11375e19a9e37221dec` |

Both Windows installers contain version 0.10.0 of the x64 application,
900 Labs metadata and the SQLCipher and OpenSSL notices. The extracted
application binaries differed only in their Tauri installer type markers.
There is no Authenticode signature or verified publisher.

### Hosted checks for this revision

The [Ubuntu preflight](https://github.com/900Labs/900CRM/actions/runs/52519774165/job/162485980970)
matched the local test counts. The [Windows Rust 1.89 job](https://github.com/900Labs/900CRM/actions/runs/52519789361/job/162486038897)
passed the locked workspace check, strict Clippy and 426 tests, with 16 examples ignored.

All 24 installed scenarios passed on Windows Server 2025 Datacenter,
build 26100, with WebView2 158.0.4370.61. Each receipt matched the
installer SHA-256, source commit, test commit and workflow run. Both
formats passed fresh use, upgrades, encryption, combined protection,
board, contacts, drafts, data transfers, backup, rollback and printing.

The two upgrade jobs rebuilt the tagged 0.9.0 installers and used
synthetic schema 10 data from the original core. The 0.10.0 app retained
the French setting, linked records, scheduled call and search results.
Keep upgrades from the exact historical draft installers open, along
with physical Windows 10 and offline first launch.

The [MSI print job](https://github.com/900Labs/900CRM/actions/runs/52519789361/job/162500002518)
and [EXE print job](https://github.com/900Labs/900CRM/actions/runs/52519789361/job/162500002745)
each produced eight WebView2 PDFs. Independent checks of all 64 pages
confirmed white margins in English light mode and Arabic dark mode, with
background graphics enabled and disabled. All short and 100-line quotes
retained ordered lines, 8.25% tax, exact totals and terms. Private deal
titles and notes were absent. This resolves the dark margins seen on
December 21. Check the native dialog and paper output separately.

The [Linux job](https://github.com/900Labs/900CRM/actions/runs/52519774165/job/162491244001)
built the amd64 packages on Ubuntu 22.04. Each launched on Ubuntu 22.04.5
and Debian 12 with an empty schema 18 database that passed the integrity check.
The executables required glibc 2.34. The runners used 2.35 and 2.36.
The AppImage ran through extracted `AppRun` under Xvfb. Normal FUSE launch
and physical desktop behavior remain separate checks.

### Installed Linux checks

The verified amd64 Debian package ran in clean network-disabled Debian 12
and Ubuntu 22.04 desktops under Xvfb on an ARM64 host. Both passed
keyboard activation for Contacts, Pipeline and Settings, filtering in
both workspaces and focus recovery after cancelling a restore. The
application exited normally and the databases passed integrity checks.
Emulation timings do not establish physical machine performance.

On Debian all six normal closes, three closes immediately after saving
a complete PDF and one close immediately after a confirmed restore
returned zero. Cancelling preserved the two synthetic deals worth USD 40.
Confirmation restored the expected empty deal list. The earlier shutdown
failure did not recur. Keep the physical Debian repeat open.

**Ubuntu accessibility issue.** On Ubuntu 22.04, WebKitGTK 2.50.4 exposed
role 87 with the localized name “link” for all three sidebar anchors.
The accessibility client interpreted the role as “form”. The same test
failed on plain and explicitly marked links outside 900CRM. Orca 42.0
generated the names without the link role. Debian 12 with WebKitGTK 2.50.6
exposed role 88 and Orca 43.1 included the link role. Both generated the
restore cancellation and warning on return and on keyboard reentry.
The checks captured generated speech text. Verify audible output on a
physical desktop before clearing this issue.

### Source verification on 2026-12-29

All 20 local preflight steps passed. The run covered 465 frontend tests,
430 Rust tests, 104 browser cases and a separate updater case. Rust skipped
16 documentation examples. A second suite passed 208 compiled cases across
Chromium and WebKit. Both suites simulate desktop commands. All 29 Linux
probe and report tests passed. Strict Clippy passed on Rust 1.101.0 after
the activity link parser adopted `FromStr` and retained `TryFrom` compatibility.

ESLint and Svelte diagnostics reported zero warnings. Rollup removed eight
misplaced optimization comments emitted during compilation of Activities.
The production build completed. The local print driver produced eight
synthetic PDFs. Text and margin checks passed across 32 pages. The local
Arabic check allowed a specific letter-order difference in extracted text
after a visual check of the rendered total.

The production npm audit was clean. The full audit fell from 33 affected
packages to three, with no critical findings. The high SvelteKit advisory
concerns remote form processing. The app builds static assets with
[`adapter-static`](../apps/desktop/vite.config.ts) and has no remote
function handlers. Two low findings remain on cookie and the adapter chain.
Review these again before distribution. The new [dependency gate](../.github/actions/audit-dependencies/action.yml)
keeps production checks and adds critical development findings.

RustSec completed for both lockfiles. The workspace scan listed nine
unmaintained crates, three soundness warnings and one yanked version.
Review the GTK iterator (`RUSTSEC-2024-0429`), random number logging
(`RUSTSEC-2026-0097`) and X11 startup (`RUSTSEC-2026-0717`) warnings
before distribution. The Linux dependency tree brings in `rand 0.7.3`
through code generation, `glib` and `field-offset` through GTK, and
`tao` through the desktop runtime. The X11 advisory concerns opening a
display. It does not explain the earlier shutdown failure on its own.

### Pipeline filtering

The board reuses a column only when every matched deal is the same object
in the same position. Replacing a record or changing its position invalidates
the result. The regression test also swaps equal-sized result sets.
Measure the complete search and the last key separately under the
[low-resource protocol](LOW_RESOURCE.md).

Four 30-case browser runs compared the previous build `5688d16d` with
the candidate, then repeated the comparison in reverse order. At 6× CPU
slowdown the median time for the complete query was as follows.

| Synthetic deals | Previous first | Candidate second | Candidate first | Previous second |
|---|---:|---:|---:|---:|
| 501 | 184.3 ms | 106.0 ms | 124.1 ms | 179.1 ms |
| 601 | 192.4 ms | 121.1 ms | 118.6 ms | 215.8 ms |

Both pairs passed all 60 cases. In the first pair one of 58 comparisons
triggered a warning. A 4× Contacts search without unrelated activities
took 170.9 ms versus 103.3 ms. In reverse order it took 94.4 ms versus
96.6 ms and none of the 58 comparisons warned.

Under higher host load the candidate preflight measured 240.4 and 251.9 ms.
Five timing warnings against the quieter baseline affected Day, Contacts and
Pipeline scrolling. The intermediate `ae24feff` build reached 334.1 ms for
501 deals on a busy host. Keep the 300 ms target on physical hardware.

Keep the [physical checks](#still-needed) and
[Slice 8 checks](#checks-before-release) open. Older results below refer
only to the revisions named in each section.

## Repeat the source checks

From the repository root with the [desktop prerequisites](../CONTRIBUTING.md)
installed, free ports 1420, 1421 and 17328. Run each command after the previous one
succeeds.

```sh
npm ci
cargo fetch --locked
cargo fetch --locked --manifest-path scripts/updater-verify/Cargo.toml
npx playwright install chromium webkit
npm run release:preflight:local
npx playwright test -c playwright.acceptance.config.ts
```

Preflight checks release metadata with disposable fixtures, lint, dictionary
keys and placeholders, frontend types, unit tests, the production build and
locked Rust checks. It runs the [low-resource suite](LOW_RESOURCE.md) on
port 17328. Review timing and retained heap warnings against the previous
baseline before accepting a candidate. It starts fresh development servers on port 1420 for
the default app and the opt-in updater. The last command starts the compiled
preview on port 1421 and runs Chromium and WebKit. Keep the default build
in place during that run. Both suites simulate desktop commands.

## Slice 8 checks

The 2026-12-27 source run at `a00f109c` passed all 20 preflight steps,
464 frontend tests and 429 Rust tests. Rust skipped 16 documentation
examples. The default development suite passed 104 browser cases and the
separate updater case. All 208 compiled cases passed across Chromium and
WebKit. The ten desktop dictionaries matched on 1,234 keys and placeholders.

Both browsers opened the standalone Pocket file at 375 pixels, loaded a
synthetic JSON file and downloaded a visit with its original workspace ID.
Chromium ran offline. WebKit's offline emulation also blocked local navigation,
so that run blocked HTTP and HTTPS and checked for outgoing requests instead.
Neither browser requested a remote resource.

In a disposable Debian ARM64 session, the previous Linux keyring library
stored a synthetic verifier in GNOME Keyring. The current library read and
replaced it. Fresh processes read and deleted the replacement, then verified
its absence. This exercised the desktop keychain adapter separately from the
packaged app. The Rust dependency audit passed after moving both Linux
integration paths to zbus 6.9.0. It still reported 13 advisory warnings.

### Performance comparison

All 30 low-resource cases passed their functional assertions in preflight.
The first comparison with an earlier run raised 28 timing warnings on a
busy host. A fresh build of `84d3b635` and a repeat of `a00f109c` ran
separately on the same host. Each passed all 30 cases. The repeat had
four warnings across 58 medians. Two concerned Pipeline search and two
concerned scrolling with 601 deals at 6× CPU slowdown.

The table shows median milliseconds for the whole rapid search, including
the result entering the visible list. Each cell represents three trials.

| Pipeline at 6× | Previous build first | Slice 8 second | Slice 8 first | Previous build second |
|---|---:|---:|---:|---:|
| 501 deals | 322.4 | 345.4 | 335.8 | 272.0 |
| 601 deals | 300.6 | 339.0 | 367.7 | 381.6 |

All 12 reverse-order cases passed their functional assertions. The 601-deal
scroll difference did not repeat. The 95th percentile step took 42.8 ms on
Slice 8 and 42.3 ms on the previous build. Pipeline search missed
the 300 ms target on that revision. The previous build also missed it in three of four
comparisons. Recheck on an idle host and on the target hardware. In the
full repeat at 6×, Day opened in 483.6 ms and the complete Contacts query
with 10,000 unrelated activities took 201.9 ms. These are throttled browser
measurements with synthetic data.

### Checks before release

Keep automated low-resource checks in every development pass. Complete the
physical Windows and Linux checks [listed below](#still-needed) before release.
Use [the workflow guide](SLICE_8.md) and a disposable workspace.

| Check | Expected result |
|---|---|
| Browse Contacts and Leads | Use two leads with different organizations. Read each name and organization using a screen reader’s table commands, reverse the sort and check again. Tab to each name once. Open a record using Enter, Space and a click in another cell in separate trials. |
| Repeat a monthly task | Start on January 31, 2028 at 09:30. Check February 29 and March 31 at the same local time. Complete February and reopen the other two. Check links and reminders. In List, [delete February only](SLICE_8.md#schedule-several-follow-ups). Cancel once, verify all three remain, then confirm. Restart and check the January and March dates, links and pending status. |
| IMAP and SMTP | With an authorized test mailbox, fetch headers without changing read status. Cancel an outgoing review, then send one confirmed message to another controlled address. Verify receipt once and check that credentials are absent after restart. |
| CalDAV | Use a disposable HTTPS collection. Publish a date and a timed activity, confirm local rendering and verify repeat publication leaves the first copy intact. Try cancelling before publication. |
| Pocket | Transfer synthetic contacts with the native pickers to a phone. Open the saved page offline, record a call, return the file and cancel once. Import twice and confirm one completed call. Try another workspace and a stale preview. |
| Linux keyring and notifications | Unlock an existing protected workspace after the upgrade, change the code, restart and unlock again. Check delivery of a timed desktop reminder with notifications enabled. |

Browser tests use synthetic data and a desktop bridge fixture. Protocol tests
use simulated exchanges. Neither proves interoperability with live providers
or the file picker, local browser and download behavior on a specific phone.

## Prepare a device run

1. Use a spare computer without an existing installation. Remove the test
   installation before changing formats. Some installers affect every user.
   Use one result sheet per OS and package. On Windows test the MSI and
   NSIS installers separately with WebView2 already present. If Windows
   blocks a file, record the prompt and stop. On each Linux distribution, test the Debian
   package and the unextracted AppImage
   separately. Record a blocked launch and the exact message.
2. Record both installer hashes. For an upgrade, remove the fresh test
   installation, start with 0.9.0 in another disposable account and move
   forward to 0.10.0 in the same format. Use the original draft on Windows.
   If the old app cannot start, record the failure. Test installation over
   the old package and migration from a prepared backup separately. The
   original Linux executables cannot start on the target distributions.
   Use a compatible 0.9.0 development build
   for a separate Linux upgrade and identify it by hash. Test schema 10
   backups separately. Never reopen an upgraded workspace in an older build.
3. Start with an empty test account. Complete the board exercise before a
   restore, which replaces that workspace. Keep source backups on separate
   storage. Use a second test computer for the USB return trip.
4. Save the outcome of each check as passed, failed, blocked or open. For
   failures, record the step and the observed result. Leave out passwords,
   personal contact details and screenshots of real workspaces.

## Check the installed candidate

Run on Windows 10 with WebView2, Ubuntu 22.04 and Debian 12. Test the MSI,
NSIS, Debian package and AppImage, including a normal AppImage launch with
FUSE. Record fresh install, upgrade, relaunch and uninstall separately.
Follow [Release Readiness](RELEASE.md) for the package and signature checks.

| Exercise | Expected result |
|---|---|
| Open an older workspace | Create a contact, deal and linked timed call in a disposable v0.9.0 workspace. Change the language and back up. Upgrade a copy from schema 10 to 18. Check IDs, dates, links, search and language after reopening. |
| Work through a busy day | Run the [501-deal exercise](PIPELINE_LOAD.md) on 4 GB machines with mechanical storage. Check USD 125,751, filtering, keyboard access to the last card, Back and Forward. Record cold and warm timings. |
| Keep work in progress | Open a deal from search and change its stage while editing the amount. Save, reopen and check both. In Day, start rescheduling a task, page away and press a number key. Return to the draft and complete a different task. The date survives until saved or canceled. |
| Print a quote | Preview English and Arabic [quotes](SELLER_WORKFLOWS.md#prepare-a-quote). Check the system print dialog, cancellation, paper and PDF output. For a long quote check every row, tax, final total and terms. Exclude private deal details. |
| Lock and recover | Exercise [app lock and encryption](WORKSPACE_PROTECTION.md) separately and together with the native credential store. Check wrong credentials, lock, quit, reopen and unlock. Cancel a restore, then [restore](BACKUP_RESTORE.md) an old backup and a separately encrypted one. The old example switches the UI to French. Use **Paramètres → Données → Sauvegarde et restauration** to return to the separately encrypted English example. Keep the destination protection and original files intact. |
| Import and undo | Import two deals worth USD 40. Try rollback and restoring the pre-import backup on separate imports. Wait with each dialog open, cancel and check both deals remain. Confirm only on a second attempt. Check lists, Pipeline totals, upcoming work and pending reviews. After a successful write with a refresh error, reload the workspace and confirm the result before attempting another write. |
| Transfer by USB | Follow the [merge guide](FOLDER_MERGE.md) on two devices. Cancel once, resolve a conflict and apply. Check the linked call, quote and a locally removed tag. Repeat preview with no new changes. Edit on the receiver and select the new file it exports for the trip back. |
| Check language and layout | At 800 pixels wide, use the keyboard in dark mode to review an Arabic quote and merge conflicts. Use Enter to request deletion of a saved view named “Clinic deals 50%”. Check the exact name and verify Escape and Cancel keep the view and return focus to Delete view. Have native speakers review the [offline sheets](LOCALIZATION.md) and retest corrected strings in context. |

## Final low-resource review on 2026-12-27

The [development checks](LOW_RESOURCE.md) changed at `06cc6538`. The app
and dependency files match `fd8e5f9f`. Keep physical acceptance open.
The installed runs agreed on the results of searches and recovery but
differed on speed and memory.

### Browser coverage and repeatability

All 20 local preflight steps passed, including 440 frontend tests, 391
Rust tests with 16 ignored, 97 Chromium workflows and the opt-in updater
case. The compiled build passed 97 cases in Chromium and 97 in WebKit.
Restoring the old shadow in a separate test copy made both the Contacts
and Leads checks fail in Chromium.

Two [browser sweeps](LOW_RESOURCE.md#reading-a-report) passed 30 cases
each with no warnings between them across 58 comparable medians. At 6×
CPU slowdown, the full Contacts query with 10,000 unrelated activities
took 184.8 and 188.1 ms. The full Pipeline query with 601 deals took
242.3 and 251 ms. Measuring only the final key gave 49.3 and 39.4 ms
for those same Pipeline searches.

Against a saved `fd8e5f9f` baseline, the longest scroll step on the
501-deal board at 6× rose from 36.9 ms to 49.9 and 48.4 ms. The repeat
also flagged the Contacts query at 4× with no unrelated activities.
Running the original tests again on the same host with identical compiled
files reproduced both warnings and added one for opening 601 deals.
All 30 control cases passed. Neither current run raised a warning across
the 50 measurements comparable with that fresh control. The older
Pipeline last-key timer ended at the summary, so it was excluded.

### Installed Debian desktops

The [amd64 installer](#installed-comparison-without-timing-code) ran under
x86 translation on an ARM64 Mac. A diagnostic ARM64 build from the same
657 source files ran without x86 translation. Its SHA-256 was
`abc95d5c090b0d6abe0671c92dcd567b19845c8fe533234997c3b402829a9888`.
This comparison adds no release architecture.

Both offline Debian 12 containers used WebKitGTK 2.50.6, software rendering,
a two-CPU quota, 4 GiB RAM, no swap and unthrottled storage. Each started
with 51 contacts, 601 deals and 10,007 activities. After a warm-up on each
architecture, six runs used fresh workspaces and warm filesystem caches.
The order was x86, ARM, ARM, x86, x86, ARM.

| Median of three runs | ARM64 | Translated x86-64 | Goal |
|---|---:|---:|---:|
| Launch to populated Day | 1.055 s | 3.982 s | < 5 s |
| Open Contacts | 105 ms | 442 ms | < 1 s |
| Filter Contacts | 183 ms | 232 ms | < 300 ms |
| Open Pipeline | 151 ms | 356 ms | < 1 s |
| Filter Pipeline | 152 ms | 333 ms | < 300 ms |
| Sampled peak app and WebKit PSS | 313.2 MB | 564.8 MB | < 500 MB |

These are [display times](#display-timing-without-concurrent-accessibility-queries).
The probe sampled a band of the main content, waiting 25 ms between reads.
The longest gap was 58 ms. It recorded the first sample that matched the
final band and stayed matched. The probe checked the result through
accessibility afterward. Opening Pipeline includes finding its link via
accessibility and clicking it. Each search includes the whole input.
The probe allowed three seconds to observe each workspace opening before
checking it and starting the search.

All six runs found the expected contact, health and follow-up, along with
`Pipeline QA 0001` and the USD 1 Lead total. Each dismissed the folder
picker, created and validated a backup and preserved a newer edit when
restore was canceled. Record counts, SQLite integrity and clean exit
passed each time.

All six sampled peaks fell in the shutdown phase, which starts just
before closing the window. Taking the WebKit contribution at each run's
combined peak gave separate medians of 198.3 MB on ARM64 and 382.2 MB
on translated x86-64. Two separate snapshots after recovery verified
that both helpers had the launched app as parent. The probe classified
3.9 MB and 194.9 MB respectively as executable mappings without a regular
file path, after separating named translator and shared mappings.
CPU architecture, binaries and translation differed together. The
measurements cannot assign the difference to translation alone or
predict a physical x86 desktop's peak.

Three more translated runs removed the extra observation windows when
opening Contacts and Pipeline. Pipeline filtering took 306, 356 and
331 ms. Its median still exceeded 300 ms, compared with
[282 ms in the earlier run](#installed-comparison-without-timing-code)
of the same installer. Contacts took 260, 255 and 307 ms. The third run
also took 5.397 s to display Day. All three passed recovery and exit.
Retain the Pipeline warning and check the same input on physical x86
hardware before drawing conclusions about the desktop target.

### Disk-limited guest recheck

The same amd64 installer ran in a [fresh offline guest](LOW_RESOURCE.md#installed-linux-candidate)
with 4 GiB RAM, two emulated CPUs and each disk capped at 100 IOPS and
12 MiB/s. The app, renderer and network helper contributed 117.7, 182.1
and 37.7 MB at the same peak of 337.5 MB. The probe recorded 386 complete
samples out of 444, all eight checkpoints and all 13 phases. The live edit
survived restore cancellation. The app exited and the guest powered off.

All five timing warnings remained. The populated Day screen took 33.268 s,
opening and filtering Contacts took 2.902 and 1.841 s, and opening and
filtering Pipeline took 4.226 and 4.882 s. These intervals include
accessibility observations. Other diagnostic work overlapped on the host.
Use the [separate screen measurements](#screen-response-under-disk-limits)
when assessing the effect of those observations.

## Contacts search on 2026-12-27

The [previous display test](#visible-results-on-an-installed-desktop)
recorded 606 ms for a full Contacts search. WebKitGTK spent enough time
repainting the result card between characters for the 50 ms timer to
expire on partial input. In `fd8e5f9f`, the shared Contacts and Leads card
keeps its rounded border and drops the blurred shadow. The debounce,
inert rows, request cancellation, SQLite queries and schema 18 are unchanged.

### Isolating the delay

The test workspace had 51 contacts, 601 deals and 10,007 activities.
On an arm64 Mac, 300 warm queries through the Rust core took a median 0.275 ms
per list and insight pair for `Aardvark`, with a 0.307 ms 95th percentile.
That check excludes desktop messaging and painting.

A separate instrumented Debian build recorded key delivery, list requests,
native commands and display updates. It restored the full 50-row page
between searches. The same process alternated styles while a build ran on
the host. Each column below is the median of three trials.

| From the start of automated typing | Original card | Without shadow |
|---|---:|---:|
| Second input event | 307 ms | 53 ms |
| Eighth input event | 401 ms | 70 ms |
| Final list request sent | 460 ms | 121 ms |
| Final row with health and follow-up in the page | 518 ms | 154 ms |
| Stable result on the display | 629 ms | 179 ms |

The original card triggered three list requests in every trial. Without
the shadow it triggered one. The total time inside the list and insight
commands, including lock acquisition, was 1.99 ms and 0.74 ms respectively
at the median. Two additional trials retained the shadow with zero blur
and took 192 and 179 ms to reach the stable display.

### Browser and keyboard checks

All 20 preflight steps and 190 compiled Chromium and WebKit cases passed.
The [low-resource suite](LOW_RESOURCE.md#reading-a-report) now measures a
rapid Contacts query from both the first and last key. Both clocks wait
for one current, usable row with the expected name, health and follow-up.

Preflight reported seven Day and Pipeline timing warnings during the
native build. After packaging and guest testing stopped, the previous
app at `3935952e` and clean `fd8e5f9f` each passed 30 production cases.
Only the four measurement and reporting files were updated in the
previous checkout. No warnings recurred across 54 matched comparisons.
At 6× CPU slowdown with 10,000 unrelated activities, Chromium took
192.6 and 195.1 ms for the full query and 81.2 and 80.1 ms for the
last key. Chromium did not reproduce the WebKitGTK delay.

WebKit comparisons of Contacts and Leads in English light mode at 1280 × 800
and Arabic dark mode at 800 × 800 preserved the border, corner radius,
table dimensions and visible keyboard outline. Enter opened the expected
contact in all eight before and after cases.

### Installed comparison without timing code

The unsigned 0.10.0 amd64 Debian package from `fd8e5f9f` had SHA-256
`677edd6d2ad3334bab68f02710a7add8355760cce3ecf7f76045f42ca7dd02e4`.
All 657 archived source files matched before and after packaging. The
finished executable excluded the diagnostic command. The control was the
[previous installer](#screen-reader-checks-after-the-timed-build) from
`7fc74f80`. Both ran on the same offline Debian 12 desktop under amd64
translation on an arm64 Mac with two CPUs, 4 GiB RAM, no additional swap,
warm caches and unthrottled storage. Compilation stopped before the trials.

The [display probe](#display-timing-without-concurrent-accessibility-queries)
sampled the main content about every 25 to 30 ms. It timed the first
stable match to the final view from the start of automated typing.
AT-SPI then checked the single expected contact, **On Track** status
and follow-up. The trial order was control, candidate, candidate,
control, control, candidate, each with a fresh workspace.

| Median of three trials per package | `7fc74f80` | `fd8e5f9f` | Goal |
|---|---:|---:|---:|
| Launch to populated Day | 3.967 s | 3.880 s | < 5 s |
| Contacts, full query from 50 visible rows | 577 ms | 234 ms | < 300 ms |
| Pipeline, full query to the USD 1 total | 287 ms | 282 ms | < 300 ms |

Contacts took 577, 573 and 580 ms on the control and 234, 235 and 234 ms
on the candidate. The median fell by 59%. The small Pipeline difference
is within one sampling interval. Combined app and WebKit peak PSS remained
above the 500 MB goal at 573.4 to 578.4 MB on the candidate.

Every nonempty prefix of `Aardvark` can return the same contact in that
fixture. Six additional trials used two contacts sharing `Aardvar`. Each
waited for both matches before typing `k`. The control took 290, 267 and
276 ms to display the single match. The candidate took 134, 144 and 133 ms.
The median fell from 276 to 134 ms. The corresponding Pipeline check
reduced nine deals to one in 52 ms at the median on both builds.

All 12 trials verified the expected contact and follow-up, the filtered
deal total, folder dialog cancellation and a completed backup. Canceling
restore preserved the edit made after backup. SQLite integrity, record
counts and clean exit passed each time.

### Contacts in the disk-limited guest

Both installers ran in sequence from the same fresh [Debian 12 guest
image](LOW_RESOURCE.md#installed-linux-candidate) with WebKitGTK 2.50.6.
QEMU 10.0.2 emulated two CPUs and 4 GiB RAM with no network. Each disk
was limited to 100 IOPS and 12 MiB/s. The guest used the same fixture
and tested restore cancellation. There was one run per package.

| Guest observation | `7fc74f80` | `fd8e5f9f` | Goal |
|---|---:|---:|---:|
| Populated Day | 32.423 s | 33.503 s | < 5 s |
| Contacts ready | 10.576 s | 2.495 s | < 1 s |
| Contacts filtered | 9.706 s | 1.704 s | < 0.3 s |
| Pipeline ready | 3.830 s | 3.416 s | < 1 s |
| Pipeline filtered | 4.688 s | 3.926 s | < 0.3 s |
| Combined peak PSS | 353.0 MB | 344.5 MB | < 500 MB |

Both runs missed all five timing goals. The control needed five
accessibility checks totaling 8.631 s during Contacts filtering.
The candidate found the correct result on its first check, which took
1.652 s. Opening Contacts also took a single check of 2.432 s on the
candidate. Those checks overlap application work. Subtracting them
would give a misleading estimate of visible response.

Both runs preserved the edit after canceling restore, passed database
checks and exited cleanly. Peak memory occurred on return to Contacts.
All eight checkpoints and all samples outside startup and shutdown were
complete. Physical performance remains unverified.

### Screen response under disk limits

A separate copy of the guest exposed the virtual screen in memory.
The diagnostic sampled every eighth scan line in the main content area
roughly every 40 ms and waited until sampling ended before querying
the accessibility tree. Each search started on the full page. All three
candidate searches displayed the verified result within the 10-second
window, at 1.186, 1.281 and 1.235 s. The median of **1.235 s** still
missed the 300 ms goal. Opening Contacts took 2.079 s.

The previous installer took 11.663 s to display Contacts. Two of its
three searches had no matching sample within 10 seconds. The third
took 9.185 s. The incomplete series has no measured median.

Repeating only the previous installer with a 25-second window captured
all three searches at 9.343, 13.470 and 13.517 s. This supports the
direction of the change under emulation. The two series used different
observation windows and repeated searches within each session. They
cannot establish a speedup on a physical 4 GB computer.

## Responsiveness and accessibility on 2026-12-27

The timing comparison used an unsigned 0.10.0 amd64 Debian package from
`8b785c55`. The [final build](#screen-reader-checks-after-the-timed-build)
adds the screen reader fix. The timed package had SHA-256
`609f0260ae7dbb2953fa117c4ce68088da7ee487e25a1f00c2d8d0a2d38635be`.
The build checked 657 input files before and after packaging. The previous
installer came from `35644e56`. Both used schema 18.

All 20 local preflight steps passed, including 440 frontend tests, 391 Rust
tests with 16 ignored, 95 development workflows and an updater check.
The compiled Chromium and WebKit suites passed 190 workflows. These
included opening collapsed sidebar links with Enter, opening a filtered
row with Space and returning keyboard focus after canceling a restore.

### Browser comparison

The [performance suite](LOW_RESOURCE.md) ran on fresh production builds
with Chromium 149.0.7827.55 on the same arm64 Mac. The earlier frontend
at `566ff7b5` used the updated synthetic data and test bridge with
assertions for its original catalog requests and selector. Only three
test files differed from that checkout. Each build passed 30 cases.
All 50 paired comparisons stayed below the warning thresholds.

| Median at 6× CPU slowdown | Earlier | Candidate |
|---|---:|---:|
| Day with 10,007 activities | 380 ms | 338 ms |
| Open Contacts with 10,000 unrelated activities | 177 ms | 157 ms |
| Contacts from last key to result | 131 ms | 79 ms |
| Open Pipeline with 601 deals | 307 ms | 294 ms |
| Pipeline from last key to result | 28 ms | 49 ms |
| Retained JavaScript heap on that board | 7.00 MB | 5.71 MB |

Pipeline took longer after the final key despite keeping less heap.
These measurements include the simulated desktop bridge. They cannot
establish installed performance.

### Disk-limited installed comparison

Both packages used the same `8005b6b0` probe in fresh Debian 12 guests
with WebKitGTK 2.50.6 under QEMU 10.0.2 software emulation. Each had
two virtual CPUs, 4 GiB RAM, 100 IOPS and 12 MiB/s per disk, no swap
and no network. The guest dropped filesystem caches after seeding
51 contacts, 601 deals and 10,007 activities.

The first attempt at `35644e56` initialized its database but showed no
window within 150 seconds while the host was also building and testing.
The table covers the completed retry and one candidate run. Both
verified the selected contact's health and linked follow-up, the Lead
total of USD 182,300 and the single USD 1 result. Both created and
validated a backup, preserved a later edit on cancellation, checked
SQLite integrity and exited cleanly.

| Installed check | Earlier | Candidate | Goal |
|---|---:|---:|---:|
| Launch to populated Day | 36.582 s | 33.717 s | < 5 s |
| Open Contacts | 11.555 s | 10.571 s | < 1 s |
| Filter Contacts | 41.566 s | 9.850 s | < 300 ms |
| Open Pipeline | 4.360 s | 6.559 s | < 1 s |
| Filter Pipeline | 4.710 s | 5.271 s | < 300 ms |
| Peak combined PSS | 355.6 MB | 360.1 MB | < 500 MB |

Both peaks matched the highest complete samples. The earlier run had
563 complete samples out of 620 and the candidate had 476 out of 534. The
remaining samples were during startup or shutdown. Every checkpoint
was complete. Both peaks occurred on return to Contacts. The candidate
peak included 117.9 MB for the app and 242.2 MB for WebKit at the same instant.
All five timing warnings remain. Accessibility queries overlapped 34.950 s
and 8.788 s of the respective Contacts filter intervals. Those durations
cannot be subtracted to estimate visible response. Host load varied and
each package has only one completed run in this comparison.

### Visible results on an installed desktop

On the translated Debian desktop with warm caches, six trials used
the [same screen sampling method](#display-timing-without-concurrent-accessibility-queries)
as the preceding package comparison. The order was earlier, candidate,
candidate, earlier, earlier, candidate. Times include launching the app
or entering the entire query. Each endpoint was the first stable display
sample matching the final view. The diagnostic checked the actual data
through AT-SPI after the sampling window.

| Median of three trials per package | Earlier | Candidate | Goal |
|---|---:|---:|---:|
| Populated Day | 4.005 s | 3.931 s | < 5 s |
| Contacts with one match and linked follow-up | 541 ms | 606 ms | < 300 ms |
| Pipeline showing the USD 1 total | 310 ms | 280 ms | < 300 ms |

All three candidate Contacts trials were slower than the earlier range
of 520 to 546 ms. They took 594, 620 and 606 ms. Pipeline's median
met the target, with one trial at 310 ms. Screen samples were roughly
25 ms apart, so small changes need confirmation.

Three additional candidate trials waited for a partial search to settle
before sending the last character. A second synthetic contact shared
the prefix. Contacts narrowed two people to one in 277, 290 and 308 ms.
Pipeline narrowed nine deals worth USD 45 to one worth USD 1 in 52, 51
and 54 ms. These trials start with fewer rows. The
[Contacts investigation](#contacts-search-on-2026-12-27) separated input
delivery, database calls and display updates for the full query.

### Keyboard and accessibility on Linux

Two offline amd64 desktops ran under translation on an arm64 Mac with
two CPUs, 4 GiB RAM, no additional swap and unthrottled storage. An
AT-SPI diagnostic required actual anchors with the correct computed role
and name under **Main navigation**. It set focus on Pipeline, Settings
and Contacts, verified focus, sent Enter and checked each destination.
It also opened **Restore Backup** with Enter. After Cancel, both systems
returned focus to the enabled trigger, exposed **Restore cancelled** in
a polite, atomic status region and kept the newer edit.

| Installed runtime | Link reported by pyatspi | Combined peak PSS |
|---|---|---:|
| Debian 12, WebKitGTK 2.50.6 | 88, link | 582.3 MB |
| Ubuntu 22.04, WebKitGTK 2.50.4 | 87, form | 554.1 MB |

A separate Debian run passed the standard link-role check at 583.9 MB.
These translated processes still exceeded 500 MB. Keep their readings
separate from the guest measurements.

On Ubuntu a standalone WebKit page reproduced the role mismatch on
both ordinary links and links with an explicit role. The accessibility
bus returned numeric role 87 and localized role **link**. The Python
client expected 88 for **link** and treated 87 as **form**. The app
keeps ordinary anchor elements with working destinations.

### Screen reader checks after the timed build

Orca 42 on Ubuntu and Orca 43.1 on Debian ran with disposable workspaces.
The tests inspected generated speech text. The initial Ubuntu attempts
stalled in the speech service. One emitted an unattributed invalid pointer
message despite a clean app exit and an intact database. Subsequent
diagnostics ran without working audio output. These results leave actual
playback and physical keyboard testing open.

Sending a search immediately after requesting focus caused Orca to use
some letters as navigation commands. Both desktops completed the exercise
after a two-second pause for the entry field and 85 ms between characters.
Debian generated the names and link roles. Ubuntu generated the names
alone and called the navigation landmark an article.

The timed build exposed a live status, but neither reader generated
**Restore cancelled**. At `9fa8308a` the returning button's description
included the outcome and the destructive-action warning. The accessibility
API exposed both messages, but both readers still generated the previous
warning alone, even after moving away and back with Tab.

At `7fc74f80` Settings replaces the button when the cancellation notice
changes. Both readers generated the cancellation and the warning once
on return and once on deliberate Tab reentry. Both found the button
enabled, filtered the records correctly, kept the live edit after Cancel
and exited with an intact database. The Ubuntu link-role issue remains
open. For a physical retest, use Tab to enter the sidebar, check that
Orca announces each name as a link and press Enter. Wait for the search
field announcement and type a filter. In Settings, cancel a validated
restore twice. Check the spoken outcome, warning and keyboard focus
after each cancellation.

The final unsigned 0.10.0 amd64 Debian package from `7fc74f80` had SHA-256
`42cf27af7f112937ac6a9d9733894e425404c12c857724b2335e56c66c860588`.
Across the 657 build inputs, only Settings and its browser test changed
from the timed build. The 20-step preflight and 190 compiled cases
passed again. A fresh disk-limited run of the final installer passed
backup, cancellation, integrity and shutdown checks. Its highest complete
reading was 361.6 MB on returning to Contacts, including 122.0 MB for the
app and 239.6 MB for WebKit. All eight checkpoints were complete.

All five timing warnings remained. The final guest took 33.289 s to
populate Day, 12.425 s to open Contacts, 9.193 s to filter Contacts,
5.658 s to open Pipeline and 4.163 s to filter Pipeline. Accessibility
queries overlapped 8.381 s of the Contacts filter. Neither the guest nor
the translated desktops establish performance on physical hardware.
Windows was outside this Linux verification pass.

The intermediate `9fa8308a` preflight flagged a 348.5 ms opening for
501 deals and a 51.7 ms longest scroll step for 601 deals at 6× while
packaging was running. Neither warning recurred in final preflight.
After shutdown, fresh runs of `8b785c55` and `7fc74f80` passed 30
browser cases each with no warnings across 50 comparisons. The final
6× medians were 325 ms for Day and 78 ms and 39 ms after the final
key in Contacts and Pipeline respectively.

## Native Linux memory profiling on 2026-12-27

The [phase sampler](LOW_RESOURCE.md#reading-native-memory) at `304142f8`
measures the main process and WebKit helpers during the same reading.
The [application change](../apps/desktop/src-tauri/src/main.rs) at
`35644e56` sets a fixed 256 KiB mapping threshold in the main GNU Linux
process before launching Tauri. It preserves explicit allocator settings.
The frontend, database schema and Windows build behavior are unchanged.

The 20-step local preflight passed at `35644e56` with 432 frontend and
389 Rust tests, 16 ignored Rust cases, 94 development workflows and an
updater check. The compiled Chromium and WebKit suites passed 188 workflows.
After tightening the Contacts check, all eleven probe tests and eleven
report tests passed on both macOS and Debian 13.

The 30 browser performance checks passed in preflight with six timing
warnings against the saved `ff432c13` report. A repeat with the guest
stopped produced 17 timing warnings against that same report. Neither
run raised a retained heap warning. The browser code and fixtures were
unchanged between these revisions.

Fresh production builds of `ff432c13` and `35644e56` then ran back to back
on the same Mac with Chromium 149.0.7827.55. All 30 cases passed per
build with no warnings across 50 paired comparisons. At 6× slowdown,
the revised Day rendered in 458 ms. The time from the final keystroke
to the filtered result was 146 ms for Contacts with 10,000 unrelated
activities and 37 ms for Pipeline with 601 deals. These browser tests
simulate desktop commands and cannot measure the Linux allocator change.

### Allocation experiment

Before changing the binary, the same unsigned `9324e90f` installer ran
on a disposable amd64 Debian 12 desktop with two CPUs and 4 GiB of RAM.
At the combined startup peak the main process accounted for 289.1 and
285.4 MB with the original settings. Setting `MALLOC_MMAP_THRESHOLD_=262144`
for the launch gave 158.5 and 155.2 MB in opposite-order comparisons.
Limiting glibc to two allocation arenas alone gave 286.1 MB.

The launch experiment could also change helper processes through their
environment. The application change calls `mallopt` directly and leaves
the helper environment alone. Process translation on the arm64 host
affects container memory. Keep those readings separate from the
full-system guest.

### Installed desktops in translated containers

The following comparisons ran in separate offline amd64 containers on an
arm64 host. Each container had two CPUs, a 4 GiB limit and no additional
swap allowance. The disk was not throttled. Each package ran with a
fresh synthetic workspace. The figures show combined peak PSS and the
contribution of each process group at the same reading, in decimal MB.

| Runtime | Package | Main | WebKit | Combined | Phase at peak |
|---|---|---:|---:|---:|---|
| Debian 12, WebKitGTK 2.50.6 | `9324e90f` | 308.1 | 394.8 | 702.9 | Validate backup |
| Debian 12, WebKitGTK 2.50.6 | `35644e56` | 184.6 | 400.9 | 585.5 | Return to Contacts |
| Ubuntu 22.04, WebKitGTK 2.50.4 | `9324e90f` | 305.1 | 371.8 | 676.9 | Create backup |
| Ubuntu 22.04, WebKitGTK 2.50.4 | `35644e56` | 175.8 | 373.9 | 549.8 | Validate backup |

Both revised peaks exceeded 500 MB. The largest change was in the main
process. On Ubuntu, explicitly setting `MALLOC_ARENA_MAX=2` increased
the revised main process reading at the startup phase peak from 149.1 to
272.4 MB, consistent with the program honoring an external setting.

Ubuntu reported sidebar links as forms. The initial test could see the
Pipeline label but could not activate it by role. A second attempt missed
the visible cancellation message. For both Ubuntu packages a separate
diagnostic selected exact labels under Main navigation and read the
accessibility Text interface for unnamed items. The same record, total,
confirmation, cancellation, exit and database checks passed on both
systems. This does not resolve the Ubuntu accessibility role difference.

In a separate Debian exercise the main process went from 287.9 MB to
297.3 MB after one folder dialog cancellation and 301.1 MB after five on
the original build. The revised readings were 159.6, 171.4 and 175.5 MB.
Both finished the backup and canceled restore exercise. The lower
footprint leaves some growth across repeated opens. Five cycles cannot
establish whether that growth continues.

### Display timing without concurrent accessibility queries

On the translated Debian desktop, three runs per package sampled the
visible content separately from the accessibility checks. These are
medians from unthrottled storage with warm caches.

| Action | `9324e90f` | `35644e56` | Goal |
|---|---:|---:|---:|
| Launch to populated Day | 4.290 s | 4.354 s | < 5 s |
| Enter the Contacts query and display one match | 609 ms | 590 ms | < 300 ms |
| Enter the Pipeline query and display the USD 1 total | 358 ms | 383 ms | < 300 ms |

The diagnostic sampled every fourth scan line of the main content area
on the virtual display about every 25 ms. Timing began before launching
the app or typing the entire query with zero key delay. The endpoint was
the first stable sample matching the final view. After the sampling window
(11 seconds for launch and 3 seconds per filter), AT-SPI verified the
populated Day, selected contact or filtered deal and total.

Both filter medians exceeded the goal. The small differences between
packages do not establish a speed change. These measurements include
input delivery and screen updates. They cannot be subtracted from the
emulated guest timings or compared directly to browser last-key timings.

### Disk-limited Debian guest

The [installed test](LOW_RESOURCE.md#installed-linux-candidate) ran on
Debian 12 amd64 with WebKitGTK 2.50.6 under QEMU 10.0.2 software emulation.
It used two virtual CPUs, 4,096 MiB of RAM, no swap, no network and
12 MiB/s and 100 IOPS per disk. Each run installed an unsigned 0.10.0
package on a fresh copy of the same guest, seeded 51 contacts, 601 deals
and 10,007 activities, and dropped the guest filesystem caches.

| Application | SHA-256 of the .deb |
|---|---|
| `9324e90f` | `6789a1e72ecea690bd58d39650e9ad8674b429aae0a62860b1366b07e9266e00` |
| `35644e56` | `963d2452f0c8bddd8a920df3f6bf2ab18cfed0a9bdce2206e0ac40e9096bbe20` |

Both packages used the same memory sampler and `CRM_VM_TEST_RESTORE=1`.
The original ran during compilation and browser checks, and the revised
build ran during other desktop tests. The repeat reversed the order
without concurrent project builds or desktop tests. Other host activity
varied throughout.

The first attempt at the repeat timed out while filtering Contacts.
The screen showed one matching contact with Health and Next Follow-up
still loading. The probe recorded 59 attempts and 14 accessibility
nodes, using a table reference obtained before filtering. The incomplete
run is excluded from all peak comparisons. The cause of the pending
fields is unresolved.

For the second comparison, both packages used the stricter Contacts
check at `8005b6b0`. Each attempt located the current table and required
the sole match to show On Track and the expected follow-up. The 80-second timeout
and 300 ms target stayed unchanged. Compare timings within each pair
only. Repeated accessibility queries can overlap application work.

| Measurement | First original | First revised | Repeat original | Repeat revised |
|---|---:|---:|---:|---:|
| Startup peak, MB | 447.6 | 321.4 | 445.0 | 300.9 |
| Contacts filter peak, MB | 489.6 | 328.2 | 521.2 | 314.9 |
| Pipeline filter peak, MB | 503.7 | 343.4 | 509.8 | 329.6 |
| Folder picker peak, MB | 505.4 | 338.8 | 507.1 | 330.4 |
| Backup validation peak, MB | 512.6 | 350.1 | 516.6 | 344.8 |
| Cancel restore peak, MB | 511.1 | 350.2 | 516.4 | 343.7 |
| **Combined peak on return to Contacts, MB** | **522.8** | **361.5** | **528.6** | **355.4** |
| Main app at combined peak, MB | 287.4 | 123.3 | 275.5 | 121.4 |
| WebKit at combined peak, MB | 235.4 | 238.2 | 253.1 | 234.0 |
| Main app anonymous memory at peak, MB | 224.0 | 58.4 | 212.0 | 56.8 |
| Samples | 710 | 786 | 715 | 749 |
| Populated Day, s | 38.27 | 38.93 | 37.03 | 63.44 |
| Contacts ready, s | 13.07 | 12.30 | 12.43 | 23.62 |
| Contacts filter, s | 52.19 | 44.63 | 43.14 | 63.78 |
| AT-SPI calls during Contacts filtering, s | 44.66 | 39.79 | 36.28 | 53.40 |
| Pipeline ready, s | 8.42 | 6.79 | 7.46 | 8.19 |
| Pipeline filter, s | 9.17 | 5.67 | 5.62 | 6.06 |

Combined peak PSS fell by 30.9% and 32.8%. The largest reduction came
from anonymous memory in the main process. The original crossed 500 MB
during filtering in both runs, before opening the folder picker. Both
revised runs stayed below 500 MB across all sampled phases. Some reads
were incomplete during startup and shutdown. In all four runs the highest
total came from a complete sample. Every timed checkpoint had complete
process readings.

All four completed runs verified the Lead total of USD 182,300, the
filtered USD 1 deal, backup creation and validation, and preservation
of a newer contact edit after canceling restore. The database integrity
check, app exit and guest shutdown passed. All five timing warnings
remained. The guest results do not establish physical device performance.

## Startup, filtering and memory follow-up on 2026-12-27

The application at `9324e90f` keeps schema 18. The 20-step local preflight
at `ff432c13` passed 432 frontend tests and 388 Rust tests, with 16 Rust
cases ignored. All 94 development workflows, the opt-in updater check
and 188 compiled Chromium and WebKit workflows passed. The performance
report included 30 samples and no warnings.

The Contacts fixture waits for Reports to finish reading
its own history before counting requests. It passed ten consecutive tests
on the development server. A WebKit resize notification appeared once in
12 ordering tests before virtual list measurements moved to the next
animation frame. The final packaged frontend passed 20 consecutive repeats,
including keyboard access, next-activity ordering and focus restoration.

### Browser comparison

The saved frontend from `7194432e` and the frontend packaged for
`9324e90f` each completed 30 [browser samples](LOW_RESOURCE.md) with
Chromium 149.0.7827.55 on macOS arm64. Both used the same local static
server, CPU profiles and simulated desktop commands. Values below are
medians of three trials per build at 6× slowdown. Times are milliseconds.

| Fixture | Open before / after | Whole query before / after | Last key before / after | Retained JS, MB before / after |
|---|---:|---:|---:|---:|
| Day with 10,007 activities | 478 / 403 | n/a | n/a | 7.34 / 6.95 |
| Contacts with 10,000 unrelated activities | 200 / 173 | 230 / 32 | 194 / 134 | 6.48 / 6.41 |
| Pipeline with 501 deals | 378 / 316 | 55 / 48 | 38 / 53 | 6.83 / 6.72 |
| Pipeline with 601 deals | 402 / 344 | 51 / 49 | 38 / 59 | 7.11 / 7.00 |

Pipeline took longer to settle after the last key on both fixtures.
All 50 paired median comparisons stayed within the advisory bounds.
Background workloads varied. Treat small differences cautiously.

Day replaced 51 full activity reads with one compact schedule and one
visible detail batch. It still reads one batch of relationship links.
In a separate file-backed SQLite test with a 1 KiB note on each of 10,007
tasks, the schedule and three visible tasks serialized to 1,344,780 bytes.
The same full activity rows serialized to 12,808,961 bytes. These counts
exclude the desktop message envelope and measure payload size only.

### Installed follow-up on Debian 12

The unsigned amd64 package for `9324e90f` had SHA-256
`6789a1e72ecea690bd58d39650e9ad8674b429aae0a62860b1366b07e9266e00`.
The Ubuntu 22.04 build check resolved all 132 library entries. The highest
required glibc version was 2.34.

The [offline guest](LOW_RESOURCE.md#installed-linux-candidate) ran both
packages with the same updated accessibility probe, restore enabled and
fresh copies of the same disk image. It used Debian 12, WebKitGTK 2.50.6,
QEMU 10.0.2 on arm64, two emulated CPUs, 4,096 MiB of RAM, no swap,
software rendering and 12 MiB/s and 100 IOPS per disk. Each run opened
51 contacts, 601 deals and 10,007 activities after a guest cache drop.

Host load varied during the first pair. A build ran alongside the older
package. The repeat reversed the order without a concurrent build.
The table shows wall time in seconds and combined app and WebKit
proportional set size (PSS) in decimal MB. The older build was
`7194432e` and the revised build was `9324e90f`.

| Measurement | Older | Revised | Older repeat | Revised repeat |
|---|---:|---:|---:|---:|
| Window visible, s | 15.26 | 14.18 | 14.62 | 14.83 |
| Day populated, s | 45.22 | 34.89 | 38.01 | 36.07 |
| Contacts ready, s | 12.06 | 10.24 | 10.91 | 9.93 |
| Contacts filtered, s | 52.79 | 38.44 | 41.21 | 38.82 |
| Accessibility calls during that filter, s | 45.37 | 33.35 | 36.38 | 33.99 |
| Pipeline ready, s | 19.10 | 3.90 | 4.17 | 4.37 |
| Pipeline filtered, s | 6.64 | 4.63 | 4.86 | 4.90 |
| Day PSS, MB | 434.2 | 442.5 | 481.9 | 399.0 |
| Contacts filtered PSS, MB | 446.7 | 474.0 | 508.9 | 460.5 |
| Pipeline filtered PSS, MB | 473.5 | 493.4 | 516.7 | 481.7 |
| After canceling restore, MB | 473.0 | 534.3 | 549.8 | 500.8 |
| Peak combined PSS, MB | 494.2 | 553.5 | 569.6 | 542.3 |
| Memory samples | 729 | 578 | 609 | 592 |

Day opened sooner and Contacts filtered sooner in both pairs. Pipeline
timings were close on the repeat. Peak memory moved in opposite directions
across the pairs. These results do not establish a consistent reduction
in installed memory.

All four recovery exercises passed. Each run checked
the expected customer and follow-up, the USD 182,300 Lead total and the
filtered USD 1 deal. Escape closed the folder picker. After backup, a
test edit changed the live contact. Canceling a validated restore preserved
the edit in Contacts and SQLite. Database counts, integrity, the application
exit code and guest shutdown all passed.

The revised app and WebKit helpers used 509.8 and 502.6 MB combined
with the folder picker open, before backup. After canceling restore the
main process used 319.6 and 296.0 MB, and the WebKit helpers used 214.8
and 204.8 MB. These readings cannot attribute the peak to a particular
operation. The smaller retained JavaScript heap in Chromium measures only
one part of memory in a different runtime.

The [time and memory goals](LOW_RESOURCE.md#desktop-targets) remain open.
Accessibility calls overlap application work. Subtracting their duration
would give a misleading estimate of response time. Emulated CPU, disk
limits and software rendering also affect the observations. These runs
do not establish performance on physical Windows or Linux hardware.

## Low-resource verification on 2026-12-27

The application at `7194432e` passed the 20-step local preflight with
422 frontend tests, 386 Rust tests and 16 ignored Rust examples. All
180 compiled Chromium and WebKit scenarios passed. The [performance
suite](LOW_RESOURCE.md) collected all 24 samples on macOS arm64 with
Chromium 149.0.7827.55 and simulated desktop commands.

| 6× CPU slowdown, three-run medians | Open | Filter |
|---|---:|---:|
| Contacts with 10,000 unrelated activities | 273 ms | 229 ms |
| Pipeline with 501 deals | 458 ms | 69 ms |
| Pipeline with 601 deals | 457 ms | 71 ms |

With 50 visible contacts, the largest replay went from 102 activity and
link requests to one insights request. Day went from 51 link requests to
one for 10,007 activities. Day still read all 51 activity pages. In the
file-backed SQLite test, adding 50,000 unrelated activities left the
measured statement work unchanged. A contact with 24,000 related rows
needed 49 bounded calls, including a final empty response.

Preflight warned about a slower longest scroll step on the 601-deal
board at 6×. Running both builds sequentially gave median longest steps
of 46.6 ms at `b356aaee` and 50.3 ms at `7194432e` across three trials
each. The difference fell below the repeat-warning threshold.

### Installed Debian package with constrained resources

The unsigned amd64 package for `7194432e` had SHA-256
`3fc1033c4371ee98e68c970c7f68c07546b372c2467a4aad470bbf542ae43ebc`.
The [offline guest](LOW_RESOURCE.md#installed-linux-candidate) ran Debian
12 with WebKitGTK 2.50.6 in QEMU 10.0.2 on an arm64 Mac. It used two
emulated CPUs, 4,096 MiB of RAM, no swap, software rendering and a limit
of 12 MiB/s and 100 operations per second per disk. The launch measurement
starts after setup and a guest filesystem cache drop.

Day displayed the expected follow-up. Contacts search returned the one
matching customer. Pipeline showed USD 182,300 across 601 deals and
filtered to the expected USD 1 deal. Escape closed the native folder
picker and Contacts reopened. The app exited with code zero, all record
counts and the Lead total matched and SQLite passed its integrity check.

| One run with accessibility automation | Observed |
|---|---:|
| Window visible / Day populated | 13.94 s / 46.23 s |
| Contacts ready / filtered | 17.41 s / 51.89 s |
| Pipeline ready / filtered | 9.06 s / 5.35 s |
| Peak combined app and WebKit PSS, 568 samples | 523.4 MB |

These observations exceed the time and memory goals. They include CPU
translation and the time to read the accessibility tree. The older build
failed to show a window on one attempt and launched on retry.

Two additional runs with the same guest and probe stopped at the same
point. The accessibility driver could not locate the **Validate Backup**
button after backup creation and source selection. These single partial
observations provide a comparison up to that point.

| Guest observation | Earlier `7cf44378` | Revised `7194432e` |
|---|---:|---:|
| Day populated | 58.71 s | 42.08 s |
| Contacts ready / filtered | 23.14 s / 32.14 s | 14.05 s / 48.18 s |
| Pipeline ready / filtered | 18.01 s / 5.46 s | 20.34 s / 6.42 s |
| Peak combined PSS | 611.8 MB | 531.8 MB |

Day and Contacts opened sooner in this pair. Contacts filtering and both
Pipeline measurements took longer. The revised guest sampled 473 MB on
Day, 511 MB on Pipeline and 520 MB with the folder picker open. Repeat
the measurements on physical hardware before making a speed claim.

With the guest profile permissions corrected and retries limited to
accessibility lookups, the revised package completed the extended run.
It created and validated a backup. A contact name changed after backup
creation survived **Cancel** in the restore dialog. Contacts and the
reopened database both showed the newer name. SQLite integrity, record
counts, app exit and guest shutdown passed.

This extended run reached Day in 42.17 seconds. Combined PSS was 458 MB
at Day, 507 MB after filtering Pipeline and 550 MB after canceling restore.
The peak was **569.2 MB** across 653 samples. Startup, filtering and memory
remain open for further work. Keep these observations separate from the
physical Windows and Linux checks below.

## Source verification on 2026-12-21

The clean 0.10.0 checkout at `7cf44378` passed the 19-step preflight and all
174 compiled Chromium and WebKit cases. A disk-backed core check preserved
two distinct bookmarks for the same PDF through a merge, restart, contact
restore and second restart. Search found the restored contact. The core also
transferred data in both directions and restored separately encrypted backups
between macOS and Debian 12 ARM64 using a shared folder.

Rust 1.89 passed the workspace checks on macOS and the
core suite passed on Ubuntu 22.04 ARM64. A disposable database from the
0.9.0 tag upgraded from schema 10 to 18. An encrypted restore of its backup
preserved the source files. A separate schema 18 development workspace
opened with its existing encryption key after the database driver upgrade.

The source suites use simulated desktop commands for browser tests. Native
package coverage is listed separately below.

## Additional checks for 0.10.0

- In separate test workspaces, import the three contacts and the three
  organizations in the supplied CSV samples. Export each list to a new
  CSV and compare the three email addresses with its original.
- Merge two contacts with different titles for the same bookmarked PDF.
  Confirm both titles remain, cancel opening once, then approve and check the
  file. The separate archived-contact restore and search test uses the core
  API. There is no restore action for an individual contact in the desktop UI.
- Test the [app lock upgrade](WORKSPACE_PROTECTION.md) on a disposable late 0.9.0 development workspace that supports app lock. The schema 10 draft predates this feature. Check the retry delay across restart.
- Try a local import, then a network path on Windows. The network selection should stop without importing records. Check a machine with local app data before testing redirected profiles.

## Hosted Windows acceptance

The [unsigned Windows build](https://github.com/900Labs/900CRM/actions/runs/50823510758)
used `904d56f1`, version 0.10.0 and schema 18. Signing and release creation
were off. Both GitHub archive hashes, the release metadata, the dependency
inventory and the installer hashes checked out. Both packages contain the
x64 app with the SQLCipher and OpenSSL notices. Only the two bytes of the
Tauri installer marker differ between the extracted application binaries.

| Windows installer | SHA-256 |
|---|---|
| `900CRM_0.10.0_x64_en-US.msi` | `a49eafc703c0c84df6283c0475aed02092d802d5030085aae09e1f5f93cd47fb` |
| `900CRM_0.10.0_x64-setup.exe` | `a6da93d769f9097d7dd476aabf548823b0d1b63387953220ec169c2bf819e97e` |

The [Windows Rust 1.89 job](https://github.com/900Labs/900CRM/actions/runs/50826934847/job/156863882232)
passed workspace checks, Clippy with warnings denied and 375 tests with
16 ignored. The [release preflight](https://github.com/900Labs/900CRM/actions/runs/50823510758/job/156851953786)
passed 19 release checks, 413 frontend tests, 87 browser tests, one updater
test and 378 Linux Rust tests with 16 ignored.

### Installed Windows results

The [22 desktop jobs](https://github.com/900Labs/900CRM/actions/runs/50831779309)
and [two upgrade jobs](https://github.com/900Labs/900CRM/actions/runs/50829871741)
passed on Windows Server 2025 Datacenter, build 26100, runner image
`20261213.340.1`, with WebView2 `158.0.4370.61`. Each of the 24 receipts
matched the installer hash above. The test scripts ran at `104805fa` and
`0bb88008` respectively. The workflow verified that no application or
dependency files changed since the packaging revision.

| Checks on each installer | Observed result |
|---|---|
| Installation and removal | Silent installation registered 900CRM 0.10.0 and 900 Labs. Authenticode reported unsigned. The installed app saved a Day task and found it after restarting. Uninstall removed the app and preserved the workspace. |
| Sales and drafts | A new contact appeared in search. The test linked a deal, saved and reopened a quote, checked the board and opened Reports by keyboard. An unsaved amount survived changing stage. Paging, a shortcut and completing another task left a reschedule draft intact. |
| Large board | The 501-deal exercise checked totals, filtering, keyboard access, Back and Forward and an 800-pixel Arabic dark-mode layout. Physical disk performance remains open. |
| Protection and recovery | App lock used Windows Credential Manager. App lock and encryption each survived restart, alone and together. Wrong credentials left records locked. The test rejected a wrong backup passphrase, canceled a restore, then restored the encrypted snapshot and checked that its source stayed unchanged. |
| Import and transfer | Native pickers handled three contacts and three organizations, with all six email addresses checked after CSV export. Separate two-deal imports exercised Cancel and approval for row rollback and pre-import restore. A shared folder carried tasks between two isolated workspaces in both directions. The test also rejected an ungranted path and a UNC bookmark. |
| Quotes | Text extraction checked eight synthetic WebView2 PDFs in English and Arabic. Short quotes fit one page. All 100 lines appeared in order on seven pages with USD 136.04 tax, USD 1,785.04 total, terms and no private deal title. See the margin issue below. |

**Dark margins on the December 21 build.** The Arabic dark-mode PDFs had dark page margins with
background graphics enabled. A separate local Chromium test reproduced
this in English and Arabic. Use light mode for printing on this build.
Setting a light color scheme in the print-only style kept the margins
white in a local test copy. The 48 comparison PDFs retained identical
text and page counts for each quote. The proposed change is outside the
tested installers. Recheck it in WebView2 with background graphics on.

**Upgrade coverage.** Both successful jobs installed a rebuilt 0.9.0
package and placed a synthetic workspace made by the unmodified
`0378b0b5` core in the empty profile. Each 0.10.0 installer upgraded the
same format in place. The app opened in French and migrated schema 10 to
18. It kept the contact, deal and call IDs, links and exact scheduled time.
French search returned all three records. The test restored English before
restarting to verify the new task.

The [first upgrade attempt](https://github.com/900Labs/900CRM/actions/runs/50826934847)
used 0.9.0 installers rebuilt from `0378b0b5`. The read-only runner could
not download the draft assets. Both older installations registered, then
their apps exited with code 3221226505 before WebView2 was ready. Neither
job reached 0.10.0. The successful migration jobs tested the package
replacement and data independently of that older UI. Keep startup and
upgrade from the original draft installers on the [device checklist](#still-needed).

The hosted runners stayed online. Test interactive setup prompts, offline
launch, redirected profiles, an actual network import selection, an older
backup restore, the native print dialog and paper output on target devices.
The shared-folder test used two profiles on one machine. Repeat it with
a physical USB drive, separate machines and conflicting edits.

## Unsigned packages on 2026-12-21

These earlier local 0.10.0 builds use commit `7cf44378`, schema 18 and the
default configuration with manual updates off. Use SHA-256 to distinguish
them from other local builds. None has a verified publisher.

| File | SHA-256 |
|---|---|
| `900CRM_0.10.0_x64-setup.exe` | `9ee2405aca5d6eae1e672034a0fbf6da4611f27e6434eab6616247e3ac185825` |
| `900CRM_0.10.0_amd64.deb` | `204b9a8ae2c87dd39805acbd77b9b2a7ae634b0cad9652bdf48f2ba6d564adea` |
| `900CRM_0.10.0_amd64.AppImage` | `29d81e7e3f3c30a74323e92e40a8d4b360fc17f0f36283679a07b5be9bed0a0d` |

**Earlier Windows cross-build.** This NSIS setup was built on macOS with Rust 1.92.0
and LLVM-MinGW. The Windows test targets compiled. Two extractions
verified the AMD64 application and libraries, version resources, notices,
installer plugins and uninstaller. Vendored OpenSSL metadata retains
temporary build directory names. The executable check found no home
directory markers. The cross-build had no MSI. Use the
[current candidate](#unsigned-0100-candidate) for device testing.
The setup filename is the same across builds, so verify the hash first.

**Linux upgrade baseline.** The executables from the original draft’s
Debian package and AppImage both failed to load with glibc 2.35 on
Ubuntu 22.04 and 2.36 on Debian 12. Both require glibc 2.39. The separate
internal 0.9.0 packages allowed installed upgrades on these systems.

**Linux packaging.** The x86-64 build ran in an Ubuntu 22.04 container
under emulation on an ARM Mac. The Debian executable needs glibc 2.34.
The packaging tool flagged mode `0770` on `AppRun.wrapped`. The candidate
above was repacked with that generated launcher set to `0775`. The extracted
program’s code section matches the Debian executable. Both files passed
the Linux release artifact check. Verify the launcher permissions on
future builds before copying the package to another account.
The AppImage tools also reported missing AppStream metadata and failed
to locate copyright files for several system libraries. Review the
bundled notices before any public distribution.

### Linux desktop results for 0.10.0

The following checks ran offline on emulated x86-64 desktops with Xvfb.
They used synthetic records. Timings do not establish physical performance.

| Exercise | Result |
|---|---|
| Startup and removal | All ten runtime checks passed. The two Debian package installs resolved their dependencies before the desktop test tools were installed. On Ubuntu 22.04 and Debian 12, the installed app and the extracted AppImage opened Day, initialized schema 18, preserved the same task after relaunch and left the workspace readable after removal. |
| AppImage | Both extracted upgrades from the December 14 build preserved the task and displayed the new version. In separate offline virtual machines an ordinary user mounted the unchanged AppImage through FUSE on both systems. Both showed Day with an intact empty database. Separate FUSE tests closed the app normally, reopened a visible window, closed again and checked database integrity after each exit. |
| Ordinary shutdown | Six sessions on each distribution closed normally with the installed package. The database passed integrity and foreign key checks after each exit and retained all six activities. |
| Sample CSV files | Both systems imported and exported the contact and organization files through the native picker. All original fields matched, accounting for spreadsheet protection on phone numbers. |
| Bookmarks and drafts | On Debian, both titles for one PDF survived contact merge. Cancel left the viewer closed and OK opened the synthetic PDF in Xpdf. A changed amount and stage survived reopening. The Day reschedule draft survived paging, a shortcut and completion of another task. |
| Protected upgrade | Ubuntu and Debian upgraded encrypted December 14 installations in place. Secret Service retained the old verifier after an incorrect code and upgraded it to Argon2id after the correct one. Both retained the delay across restart. The first Debian attempt at expiry was inconclusive. A separate trial waited 33 seconds after an early refusal and successfully unlocked, clearing the retry record. |
| Protected recovery | Both systems rejected a wrong app code and a wrong workspace passphrase independently. The backup required its own passphrase. Cancel kept both contacts and the live database intact. Restoring the encrypted, workday and schema 10 backups preserved the destination credentials and source files. French search found the contact, deal and linked call after relaunch. The Debian result used the higher memory limit described below. |
| Migration and search | Both installed packages reached schema 18 from a schema 10 workspace directly and through an internal schema 16 build. The in-place upgrade retained the French language, IDs, linked call, timestamp and search results on reopening. |
| Large board | On each system the native CSV import created 501 deals. Filters showed 501, 100 and one deal with USD 125,751, 5,050 and 1 respectively. End, Home, drawer focus and in-app Back worked. Forward remains unconfirmed. |
| Imports | While rollback and restore prompts were pending and after Cancel, both imported deals and their USD 40 total remained. Explicit confirmation on separate imports cleared the deals. After focus returned to Close, Escape after rollback and Return after restore dismissed the wizard. Pipeline, Day and Pending Actions were clear in the same sessions. |
| Keyboard | At 800 pixels, Escape and Cancel retained the saved view and restored focus. In dark Arabic mode the native folder picker used a mouse. Keyboard conflict review supported cancellation, explicit selection and a repeat preview with no new changes on both systems. |
| Printing | Both systems canceled printing and produced English and Arabic PDFs with USD 17.85. Each seven-page quote had 100 rows in order, tax USD 136.04, total USD 1,785.04 and the expected terms. Private deal names were absent. All three immediate post-PDF exits and one immediate post-restore exit on Debian returned zero. |
| Folder transfer | Ubuntu sent 24 records over a shared folder. Debian added an activity and returned the data. The populated quote, activities and links matched at each destination. Repeat previews found zero new rows and zero conflicts, with 24 unchanged records on Debian and 25 on Ubuntu. A physical USB transfer remains open. |
| Local tag removal | After removing a tag in Debian, applying a fresh Ubuntu export added one activity and skipped the removed association. Both databases passed integrity and foreign key checks. The Debian session logged GTK and ATK critical messages during accessibility automation. Check keyboard navigation and the file picker on a physical desktop. |

## Evidence status on 2026-12-14

The local source pass exercised migration and encrypted restore using data
created by the v0.9.0 core. A desktop test shell verified local persistence,
recovery and transfer. Browser tests covered the compiled interface and
generated sample PDFs. Debian ARM64 ran the core tests.

Two independent copies of the Rust core on macOS and Debian 12 ARM64
exchanged synthetic records in both directions through a shared folder.
The test exercised canceled previews, a conflicting edit, a linked call, a quote,
a removed tag and a repeat import. Each side restored the other’s encrypted
backup, reopened with its own workspace key and left the source backup
unchanged. This covers the storage operations. Repeat with a physical USB
drive and native file pickers on the target devices.

### Test packages

These hashes identify the historical tests only. Do not use this kit to accept
0.10.0. Discard any earlier copies of the kit. The first packages could restore a workspace or undo an import
while still waiting for an answer. The desktop dialog returned its answer
asynchronously. The app now waits for explicit confirmation and leaves the
data alone on cancellation or dialog failure. Prompts containing a record
name show it literally, including percentage signs.

These are local unsigned builds from the working tree over `c8f3a3a5`.
The commit alone cannot reproduce those changes. Identify each file by its
SHA-256. The older draft also says 0.9.0 and uses a different database schema.

| File | SHA-256 |
|---|---|
| `900CRM_0.9.0_amd64.deb` | `cedba588b49d04c26ebdad96d090e32888139c91bcfb47a3f33209c954618fd1` |
| `900CRM_0.9.0_amd64.AppImage` | `a7afee54f5c09e0149ede40773e0c069d2c266052148790cc3bc4b7bdce2d0f4` |
| `900CRM_0.9.0_x64-setup.exe` | `16228983c1b2fcddc8978544255e6218e8641d1388a309160dbeb9ce25b004cd` |

**Windows.** The x64 app and NSIS installer were cross-built using LLVM
MinGW. The test build disabled automatic exports for the auxiliary DLL and
added the WebView2 loader, LLVM runtime and notices to the bundle. Archive
extraction, payload hashes and imported library checks passed. The compiler
reported host-specific encoding and file attribute warnings. Windows
execution remains untested. Use Windows 10 x64 with WebView2 Evergreen
already installed for offline tests. If the system blocks the unsigned file,
record the message and stop. A native MSVC build, MSI and verified publisher
are separate release requirements.

**Linux.** The default x86-64 build ran offline under emulation. The Debian
package resolved its declared libraries on both distributions before adding
desktop test tools. The smoke script checked startup, rendering and an empty
schema 18 database for both formats on Ubuntu 22.04 and Debian 12. On this
ARM host the static AppImage needed QEMU for extraction.

| Packaged Linux exercise | Observed result |
|---|---|
| Fresh use and removal | All four combinations opened Day offline. A task created through the UI retained its ID after quitting and reopening. Removing the application files preserved the workspace. The AppImage runs here used extracted `AppRun`. |
| Direct AppImage launch | Separate offline x86-64 virtual machines mounted the unchanged AppImage with FUSE as an ordinary user. Both displayed Day and initialized schema 18. Both systems used Xvfb with software rendering. |
| Database continuity | On both installed Debian packages, direct migration from schema 10 and migration via an earlier schema 16 build reached schema 18. The French setting, device and record IDs, linked call, due time and search results survived. Replacing 0.9.0 with 0.9.0 does not test a change of package version. |
| Large board | Both installed Debian packages showed the expected 501, 100 and one-deal totals. Keyboard navigation reached the last card and returned to the first. The filtered deal opened. The test used seeded profiles and did not measure physical disk performance. |
| Import and rollback | On each system two separate CSV imports used the native file chooser. Both deals and their USD 40 total remained while the dialog was open and after Cancel. Only an affirmative answer to **Rollback imported rows** or **Restore pre-import backup** returned the active list to zero. |
| PDF printing | Both systems canceled the native print dialog and then used Print to File. The English and Arabic quotes showed USD 17.85. Each long quote kept all 100 lines in order across seven pages with USD 136.04 tax, USD 1,785.04 total and terms. Private deal names were absent. |
| Drafts | Debian 12 preserved a changed amount through a stage change and relaunch. The Day reschedule draft survived paging, a numeric shortcut and completion of another task. |
| Workspace protection | Ubuntu used a temporary Secret Service keyring. App lock created and removed its entry, survived restart and rejected a wrong code. Workspace encryption rejected a wrong passphrase. Together they rejected either wrong input independently and required both correct values. Cancel left the live records and encrypted source unchanged. A separately encrypted backup and a schema 10 backup each reopened with the original destination protections. |
| Folder transfer | Ubuntu exported a 24-row test package after consent. Debian canceled without importing, then applied the package and found no changes on repeat. A new process verified the 100-line quote, contact tag and both links to the timed call. The folder was shared storage. |
| Keyboard | At 800 × 720 on Debian, Escape and Cancel preserved “Clinic deals 50%” and returned focus to Delete view. Explicit confirmation caused one deletion and one audit event. |

## Debian 12 observations to reproduce

In two 0.10.0 recovery trials with a 900 MiB container limit, a folder
picker stalled in one and the window went blank after Cancel in the other.
With a 1600 MiB limit, recovery passed and the whole container peaked at
about 1045 MiB with no recorded out-of-memory events. The earlier trials
lacked memory counters, so the cause remains unknown. On the 4 GB device,
open the backup folder picker, cancel a restore and check that both the
window and the original records remain available.

### Earlier builds

One Debian run saved a valid English PDF and then exited with signal 11
during shutdown. Three identical repetitions on another emulated desktop
closed normally. A second abnormal exit followed a failed restore while a
test reader was accessing the database. The failure left both deals intact.
An isolated SQLite check reproduced the lock with an external reader.
Repeating the restore with the reader closed succeeded on both systems.

On December 21, the compatible 0.9.0 packages also showed an intermittent
shutdown failure after ordinary use on Debian. One occurred after opening
a migrated deal and another after working in Contacts. The next launch
and close of the migrated deal succeeded. Six other ordinary launches
on a separate example profile also closed cleanly. Include an ordinary
launch and close in the hardware check.

The first Debian transfer session initialized the database but showed no
window within 100 seconds. Relaunching the same profile worked in under
eight seconds and the transfer passed. The cause of the delay and of the
two abnormal exits is unresolved. On a physical Debian desktop, time the
first launch, then save an English PDF and quit immediately three times.
Also quit after restoring the pre-import backup. Record any crash or hang
even if the file or the data looks correct.

## Still needed

Use one sheet for each computer and package. A trusted tester can run
these checks on a spare machine. Record the OS, WebView version, hardware,
package hash and any error. Keep unavailable checks open. Use synthetic
records only. Stop if the operating system blocks an unsigned installer.

1. **Windows 10 x64.** Start on a spare computer with WebView2 installed.
   Check both installers, fresh use, Credential Manager, app lock, encryption,
   restore, local and network-path imports, PDF handling and removal.
   Test the draft-to-current upgrade in a clean account. Use the late
   development build for the separate app lock upgrade. Record offline
   first launch, startup time and responsiveness on the 4 GB HDD target.
   Record any block or early exit without bypassing Windows protections.
2. **Ubuntu 22.04 and Debian 12.** Check both formats on physical machines.
   Open the AppImage normally through FUSE. Exercise the desktop keyring,
   restore and installed upgrades. Repeat the Debian startup, canceled
   restore, print and close checks above. Time cold and warm runs with 501 deals on a
   4 GB machine with a mechanical disk. Check Back and Forward. Record
   the first launch before restoring the workday sample. Restart with
   the populated sample and time the first visible window. Keep failed
   attempts alongside later successes. These steps check ordinary use.
   The [lab exercise](#cold-starts-on-december-31) adds more rows.
   Check sidebar link, heading and table row roles in Orca for each package.
   Check that a timed reminder appears on screen.
   Listen for the cancellation and warning after a restore is cancelled.
   Try Alt+F4 immediately afterward. Repeat with another window opened
   and closed first. Record whether the app still responds if the shortcut fails.
3. **Two computers and a printer.** Transfer the synthetic workspace in both
   directions on real USB storage. Check conflicts and tag removal. Print
   the English and Arabic quotes on paper. Use an 800-pixel-wide dark window
   for Arabic keyboard checks.
4. **Language reviewers.** Have native speakers review all ten languages.
   Save each review separately and retest proposed changes in the app.
5. **Account and phone checks.** Exercise [email, calendar and Pocket](#checks-before-release)
   with controlled accounts, synthetic data and a physical phone.

Repeat applicable checks after any package change, including signing.

Record the results against the actual candidate before release.
The [release checklist](ROADMAP.md) covers publisher validation and signing.

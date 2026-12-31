# Product Roadmap

Feature development is frozen after Slice 8 for the [unsigned 0.10.0 Windows and Linux candidate](ACCEPTANCE.md#unsigned-0100-candidate).
The remaining work covers defects, verification and release documentation.
Companion to the release/signing checklist in [ROADMAP.md](ROADMAP.md). This file does not replace that checklist.

[PR #181](https://github.com/900Labs/900CRM/pull/181) added the Ubuntu 22.04 build container,
bounded lists, keyboard navigation, quick activity logs and optional due times.
The criteria below include implementation and testing on the target machines.
[Release Readiness](RELEASE.md) distinguishes new source builds from the older draft packages.

---

## Stabilization 1

The source now includes [import and undo changes](IMPORT_EXPORT.md),
[backup recovery](BACKUP_RESTORE.md) and [migration safeguards](DATA_MODEL.md).
Before release, check upgrade and restore on the target systems and inspect the
desktop in light, dark and Arabic layouts. Browser smoke tests use simulated IPC.

## Stabilization 2

The source now loads successive deal and activity pages. Saved views retain
owner filters and all desktop activity types. Dashboard and Reports use local
calendar days. Timed reminders cover the whole reminder window. The
[browser checks](../e2e/stabilization.smoke.spec.ts) exercise deal 501,
a daylight saving change, quick-add reset and backup recovery messages.

[Schema 16](DATA_MODEL.md) removes legacy mail passwords from local settings
and history. The [file workflow](IMPORT_EXPORT.md) uses native selections and
protects spreadsheet text. [Release checks](RELEASE.md) cover version agreement
and the flat package names used for downloads.

Native dialogs, notifications, upgrades and installers still need checks on
the target systems. Pipeline, Dashboard and Reports still collect full lists
for some calculations. Contacts and Leads now scope follow-ups to visible rows.

## 1. Position

900CRM is a local-first desktop CRM for shops, clinics, schools, and field sellers who cannot assume internet, a server, or a SaaS seat. The architecture is the right bet: Tauri, local SQLite, no account, no telemetry, Apache-2.0. Version `0.10.0` is available for source evaluation. It is not yet a CRM people use every day. Stay offline-first. Do not chase Twenty’s cloud stack or SuiteCRM’s module zoo. Apache-2.0 is a trust advantage. Keep it. The [release checklist](ROADMAP.md) covers Windows and Linux for 1.0. Apple Developer ID and notarization belong to the later macOS release. This roadmap is everything else: better daily work, faster lists, a lower machine floor, and an honest communication surface.

---

## 2. Support floor

Hard constraint. If a change needs more than this, it does not ship as the default path.

| Platform | Floor | Notes |
|---|---|---|
| Windows | Windows 10 1803, 4 GB RAM, HDD, WebView2 Evergreen | Do not promise Windows 7. |
| macOS | macOS 11, Intel and ARM | macOS 10.15 only if someone tests it and files evidence. |
| Linux | Runtime: Ubuntu 22.04 and Debian 12. ABI: glibc 2.35, webkit2gtk-4.1, 4 GB RAM, HDD | Link against an Ubuntu 22.04 userspace. Debian 12 is glibc 2.36: supported runtime, not the build image. The older draft packages require glibc 2.39. Do not raise the runtime floor because hosted `ubuntu-22.04` runners are retiring. |
| Form factor | Native desktop (Tauri) | No Internet Explorer. No PWA as the main app. |

Stay on Tauri. Do not move the shell to Electron. No WebGPU. No heavy chart kits. `prefers-reduced-motion` already exists. Keep it.

---

## 3. Now / Next / Later

### Now (P0)

Must land before anyone calls this 1.0 as a CRM people use. Signing is the external packaging gate. The rest is product and compat.

| Item | Workstream | Why | Done means |
|---|---|---|---|
| Signed downloadable installers | Release | Source-only is not a product for the target user. | Windows and Linux installers exist on a GitHub Release. macOS follows later on its own [signing track](ROADMAP.md). |
| Linux build floor | Compat | The draft needs glibc 2.39. New builds use the Ubuntu 22.04 container. | Release Linux binaries are linked against Ubuntu 22.04 / glibc 2.35 / webkit2gtk-4.1, even if the GitHub job runs on a newer hosted runner. A `.deb` and AppImage install and launch on Ubuntu 22.04 and Debian 12. Do not raise the runtime floor when hosted `ubuntu-22.04` goes away. |
| Command palette and keyboard | Keyboard | Daily CRM work is keyboard-first in Pipedrive-class tools. No new backend is required. | `Cmd/Ctrl+K` opens a palette for routes and record search. `/` focuses search. `1`–`7` switch the main nav. `?` opens a shortcut sheet. |
| Bounded pipeline load | Pipeline | The board virtualizes cards and requests all pages of deals. Measure time and memory on older hardware. | Pipeline uses a windowed IPC path. Cards virtualize. Opening the board with a large local dataset stays usable on the support floor. |
| Honest communication UX | Communication | Keep local activity history separate from sending a message. | A TCP test checks reachability. IMAP reads headers on request. SMTP requires review and confirmation. |
| Due times on activities | Communication | The editor now stores dates and optional times. Check timed entries across local midnight and in calendar views. | An activity can store and show a due time. Reminders and Today/Overdue buckets honor that time. Week and month grids show it. |

### Next (P1)

After P0, this is what makes a seller stay.

| Item | Workstream | Why | Done means |
|---|---|---|---|
| Stage history and real conversion | Reports | Current stage counts cannot tell us how a deal reached a stage. | Reports separate recorded direct moves from current distribution and omit rates with no observations. |
| Activities Day | Communication | Field days need a single place for due work and recent activity. | Day opens on launch and Pipeline offers next activity ordering. |
| Five local follow-up rules | Automation | Sellers need to choose which follow-ups deserve attention. | Rules suggest tasks for inactive or won deals, possible import duplicates, leads and closing dates. Each task requires confirmation. |
| Offline quotes PDF | Quotes | Small businesses close with a paper or PDF quote. They do not need ERP. | A deal can hold line items, tax, and a printable local PDF. Stop before invoices, stock, or accounting. |
| WhatsApp contact field | Communication | Contacts have an unused `whatsapp` column. Local WhatsApp activity logs already exist. | Contact records show and save the existing WhatsApp column. Channel polish stays on that field. Logging stays the P0 activity type. No cloud API. No session takeover. |
| Lock and encrypted backup | Privacy | A plain local file can expose the whole workspace. | Optional SQLCipher protects the database. A separate OS-keychain app lock controls desktop access. Backups inherit workspace protection or use their own passphrase. |
| Native-speaker translation | i18n | Ten locales have key parity. Non-English strings are machine-assisted. Look/RTL is layout; this item is native-speaker review. | Native speakers review the shipped locales. |
| USB / folder merge sync | Sync | Changelog foundations exist. `trigger_sync` still reports `not_implemented`. A sync server is the wrong first transport. | Two copies of the DB can merge via a USB drive or shared folder. Conflicts are visible and resolvable. No hosted sync service. |

### Later (P2)

See [Slice 8](#slice-8-repeating-work-communication-and-pocket) for source status and the remaining acceptance checks.

| Item | Workstream | Why | Done means |
|---|---|---|---|
| Recurrence, CalDAV, real IMAP/SMTP | Communication | Keep local logging independent from optional provider actions. | Users can create finite repeats, publish one CalDAV event, read IMAP headers and send one reviewed message. |
| Multi-user | Sync | One machine, one seller is the 1.0 shape. Owner filter already exists. | PIN or local lock plus the existing owner filter. Shared cloud accounts stay out. |
| Plugins, custom objects, webhooks | Extensibility | Custom fields already exist. Custom objects are a platform, not a CRM. | Plugins and webhooks only if a real user need cannot be met in-app. Custom objects stay later or never. |
| Mobile companion subset | Mobile | The desktop app is the product. A phone companion is a subset, not a rewrite. | Carry selected contacts and open work offline. Return completed interactions for review in the source workspace. |
| Signed user-initiated updater | Release | The signed updater channel is owned by [ROADMAP.md](ROADMAP.md). This file does not invent that work. | [ROADMAP.md](ROADMAP.md) owns secrets, the signed channel, and user-initiated Check for updates. Silent auto-update can stay later. |
| MCP writes stay draft-gated | Extensibility | Optional local stdio MCP can draft an activity. Direct writes are a trust break. | Reads stay reviewed. Writes stay pending-action drafts. No network MCP server. |

---

## 4. Look and performance workstream

User ask: better looking, faster, more optimized, usable on older machines. This lane runs in parallel with P0. It does not wait for quotes or CalDAV.

### Look (Visual)

- Finish RTL on primary routes (nav, lists, pipeline, activities, record pages). Look/RTL is layout. P1 i18n is native-speaker review.
- Tighten density, spacing, and type on list pages (Contacts, Organizations, Activities). No new UI kit.
- Replace the provisional icon with official 900 Labs branding (issue #140).
- Keep the teal, system-font language. No heavy UI kit.
- Replace provisional icons in the shell.
- Dark theme contrast pass on cards, badges, and muted text.
- Check the skip link and the `?` shortcut sheet on each platform.
- Split monolithic route files over time (`Pipeline.svelte`, `Activities`, Settings). Do this while touching those files. Do not open a rewrite sprint for its own sake.

### Fast (Performance)

- Pipeline virtualizes cards and pages through `list_deals_windowed` in batches of up to 500.
- Activities uses 200 records per request by default and continues past the first page.
- Test filtering and access beyond each first page, and measure large lists on the target hardware.
- Check whether Contacts and Activities need the same rendering approach as Pipeline.
- Stay on Tauri. Do not adopt Electron.
- No WebGPU. No heavy chart libraries. Reports stay simple tables and light SVG.
- Keep `prefers-reduced-motion`.

### Older systems

Treat the support-floor table as a test matrix, not a slogan. A P0 that only feels fast on 16 GB SSD is not done.

---

## 5. Explicit non-goals

Do not build these. Do not sneak them in under a nearby ticket.

- Custom objects / entity manager
- Cloud AI, enrichment, or always-on assistants
- VoIP, dialers, shared inbox, mass mail
- Cases, customer portal, knowledge base
- ERP, inventory, invoicing, accounting
- LinkedIn capture
- Realtime multiplayer / collaborative presence
- AGPL relicense
- Twenty-style cloud stack
- SuiteCRM module zoo
- Visual BPM / workflow canvas
- Twilio or Meta WhatsApp product
- Sync server as the first sync
- PWA as the main app
- Windows 7, Ubuntu 20.04, Internet Explorer

AI ceiling, if anything ships: local, user-triggered, review-before-write only. MCP stays on that rule.

---

## 6. Suggested sequence

No staffed calendar. These are maintainer-sized slices. One person can run a slice. Two lanes can overlap when they do not touch the same files.

### Slice 1. Compat and load (P0)

**Workstreams:** Compat, Pipeline, Performance.

The board now measures card heights and groups related activities once per
load. The [large Pipeline checks](PIPELINE_LOAD.md) cover the page boundary,
filtered totals and access to the first and last cards. The manual
[Linux workflow](RELEASE.md) exercises the installed Debian package and
the extracted AppImage on both distributions.

The [current builds](ACCEPTANCE.md#test-packages) opened Day in all four
emulated Linux cases. The unextracted AppImage also mounted through FUSE
in separate Ubuntu and Debian guests.
The installed app on each distribution displayed 501 deals worth USD 125,751,
100 filtered deals worth USD 5,050 and the oldest deal worth USD 1.
**The exit check remains open** for physical desktops, including normal
AppImage mounting and performance on mechanical storage.

1. Build new Linux candidates in the Ubuntu 22.04 container.
2. Prove a `.deb` and AppImage install and launch on Ubuntu 22.04 and Debian 12.
3. Repeat the 501-deal filtering and totals checks on target machines and measure first load.
4. Measure scrolling in virtualized kanban columns on an HDD machine.

**Exit:** a clinic Linux box and a Windows 10 HDD box can open a large pipeline without a stall.

### Slice 2. Hands on the keyboard (P0)

**Workstream:** Keyboard, plus a thin Visual pass.

**Verified in the desktop frontend.** All seven workspaces were reachable
by keyboard in Chromium and WebKit. The [keyboard tests](../e2e/keyboard.smoke.spec.ts)
use simulated desktop calls. They check focus, routes, record selection,
text entry and whether an open form stays in place. See the
[keyboard guide](../README.md#search-and-keyboard-shortcuts) for the key map.

Repeat these checks on packaged desktops to confirm that the operating
system and WebView deliver the same keystrokes.

1. Open a workspace, press `Tab` then `Enter` and confirm focus skips the sidebar without changing pages.
2. Use `1` through `7` to visit every workspace. Press `/` and type a number. The page should stay put.
3. Press `Escape`, then `?`. Tab should stay in the shortcut sheet. Open the palette with `Ctrl+K` or `Cmd+K` and choose a page with the arrow keys and `Enter`.
4. Find a test contact by name in both searches and open it with the keyboard. Dismiss a dialog and confirm focus returns to its opener.

**Exit:** a seller can move between Dashboard, Leads, Contacts, Organizations, Pipeline, Activities, and Reports without the mouse.

### Slice 3. Honest day (P0)

**Workstream:** Communication.

1. Check visits, WhatsApp and SMS alongside tasks, calls and meetings.
2. Check native timed reminders across midnight and verify date-only entries stay on their local day.
3. Verify that quick logs from a record and from Activities appear in the intended history.
4. Keep the email settings clear about the limits of the TCP connection test.

**Exit:** a field user can log a 3pm visit and a WhatsApp ping, then see both on the timeline. Nobody is told they have mail.

**Source verification, 2026-12-14.** The [history workflow](../e2e/activity-history.smoke.spec.ts) completes a 3 pm visit and logs a WhatsApp exchange on the same contact. It checks both entries after reopening the record. The [day and settings checks](../e2e/honest-day.smoke.spec.ts) cover midnight and the TCP test with simulated desktop calls.

The [database tests](../crates/crm-core/tests/activity_history.rs) verify that a failed save leaves no partial log. A macOS run used a test clock, real desktop commands and SQLite to check [timed reminders](../crates/crm-core/tests/activity_reminders.rs) across midnight. It captured notifications in memory. Visible system banners still need a device check.

### Slice 4. Look while P0 closes (parallel)

**Workstream:** Visual, i18n.

1. Official icon (#140).
2. Dark contrast pass. Replace leftover provisional icons.
3. RTL finish on the routes Slice 2 and Slice 3 already touch.
4. Split a route file only when that slice already has it open.

**Exit:** Arabic primary routes are usable. The window looks like a shipped 900 Labs app, still teal and system fonts.

**Source verification, 2026-12-14.** The [visual workflows](../e2e/visuals.smoke.spec.ts) cover the shared icon, theme contrast and all seven Arabic workspaces at the minimum desktop size of 800 × 520. Chromium and WebKit checks include keyboard navigation between stages and calendar views, plus focus after closing a follow-up editor.

A hidden macOS Tauri window loaded the bundled icon and exercised Arabic navigation with a synthetic SQLite workspace. Native-speaker review of the translations remains open under [#138](https://github.com/900Labs/900CRM/issues/138). Installer checks belong to Slice 5.

### Slice 5. Call it 1.0 only after this gate

**Workstream:** Release.

1. Signed Windows and Linux installers, per [ROADMAP.md](ROADMAP.md).
2. User-initiated updater secrets stay on that same release track.
3. Do not call the product 1.0 until Slices 1–3 plus this gate are true. The `v1.0.0` tag still follows [ROADMAP.md](ROADMAP.md).

**Exit:** a non-technical user can install from a GitHub Release on the support floor.

**Source progress, 2026-12-14.** Windows and Linux are the two 1.0 platforms.
The [manual workflow](../.github/workflows/release.yml) can request Windows
publisher signing, detached signatures for all four installers and a verified
update feed. Signed builds offer separate check, download and install steps
in Settings. A local rehearsal verified all 15 assets with a temporary key,
two Linux packages and two Windows test files. The [release gate](SIGNED_RELEASES.md)
remains open until production signatures, native installations, recovery and
a published upgrade are verified.

### Slice 6. Seller depth (P1)

**Workstreams:** Reports, Communication, Automation.

1. Record direct stage changes and report observed conversion rates.
2. Open Activities on Day and offer Pipeline ordering by next activity.
3. Save five optional rules and require confirmation for every suggested task.

**Source progress, 2026-12-14.** [Daily work in 900CRM](SELLER_WORKFLOWS.md)
covers the Day view, ordering and task review. [Schema 17](DATA_MODEL.md#deal-stage-history)
records current stages on upgrade and future moves as they happen. Reports
and CSV distinguish an unobserved rate from zero conversions. Native testing
on the Windows and Linux support floor remains open.

### Slice 7. Close the loop, still local (P1)

**Workstreams:** Quotes, Privacy, Sync, i18n.

1. Offline quote PDF: line items, tax, print. Stop.
2. Optional SQLCipher (encryption at rest) and optional keychain lock. A keychain lock is not a substitute for encryption at rest. Encrypted backup.
3. USB / folder merge. No sync server.
4. Native-speaker review of the ten locales.

**Exit:** a user can quote, lock the file, and carry a merge folder on a USB stick.

**Source progress, 2026-12-14.** [Deal quotes](SELLER_WORKFLOWS.md#prepare-a-quote)
support line items, tax and local printing. Schema 18 stores one editable
quote per deal. [Workspace encryption and app lock](WORKSPACE_PROTECTION.md)
are independent choices. [Backup restore](BACKUP_RESTORE.md) preserves the
destination's protection. [Manual merge](FOLDER_MERGE.md) compares supported
records in a readable transfer file, asks about every conflict and keeps
each device's deletions local.

The [review sheet](LOCALIZATION.md) checks all ten dictionaries. Native-speaker
review remains open. Before closing this slice, verify system print and PDF
output, app lock and recovery, and a physical USB round trip on Windows and
Linux. The earlier release gate still applies.

### Stabilization 3

Source 0.10.0 keeps schema 18. Contact merges preserve bookmark identities.
Contact edits update the affected search entry. Monthly dashboard totals follow
the local calendar. The desktop checks document selections, limits repeated app
code attempts and clears reminder history when the workspace changes.
Review the [upgrade notes](WORKSPACE_PROTECTION.md) and repeat [acceptance](ACCEPTANCE.md)
on newly built packages before advancing.

### Consolidated acceptance before Slice 8

**Platform progress, 2026-12-21.** Both unsigned 0.10.0
[Windows installers](ACCEPTANCE.md#hosted-windows-acceptance) ran on
Windows Server 2025. The installed app exercised the 501-deal board,
keyboard navigation, workspace protection and recovery. The
[Linux runtime matrix](ACCEPTANCE.md#unsigned-packages-on-2026-12-21)
passed under emulation, including task persistence, removal and
both extracted AppImage version changes. Two offline guests launched
the unchanged AppImage through FUSE. Before release, verify Windows 10,
the original draft upgrade, the
[Debian startup and exit checks](ACCEPTANCE.md#debian-12-observations-to-reproduce)
and [physical device and language review](ACCEPTANCE.md#still-needed).

### Low-resource sprint before Slice 8

The [performance checks](LOW_RESOURCE.md) run in development and release
preflight. Contacts and Leads fetch health and follow-up data for visible
rows. Duplicate review keeps 50 matches on screen at a time. Day reads one
schedule, then requests details, links and labels for up to 15 visible
tasks. Opening **Log to** loads the full choices on demand. List and
Calendar release their full activity data on exit. Dashboard groups
activities once before checking deals and leads for pending work.

Keep the large SQLite fixtures and the 4× and 6× browser profiles in CI.
Review startup, retained JavaScript memory and both typed and whole-query
filter warnings against the preceding build. Repeat the installed
Linux check under constrained memory and disk access for candidate builds.

The [native Linux comparison](ACCEPTANCE.md#native-linux-memory-profiling-on-2026-12-27)
traced the main app and WebKit through navigation, folder selection and
backup recovery. The revised 0.10.0 package peaked at 361.5 and 355.4 MB
in two completed 4 GB Debian guest runs. Both preserved the edit made
after backup when restore was canceled. An additional attempt timed out
with contact details still loading. Translated Debian and Ubuntu desktops
still exceeded 500 MB.

The [responsiveness and accessibility pass](ACCEPTANCE.md#responsiveness-and-accessibility-on-2026-12-27)
verified complete contact details, keyboard navigation and return focus
after canceling a restore. On the translated Debian desktop the warm
medians were 3.931 s for Day and 280 ms for Pipeline search. Contacts
took 606 ms for the full query, up from 541 ms.

The [Contacts investigation](ACCEPTANCE.md#contacts-search-on-2026-12-27)
traced delays between keystrokes to the table card's blurred shadow.
Removing it reduced the full-query median from 577 to 234 ms across
matched trials of the previous and current Debian installers. The
regular browser suite now times the whole query and its last key.

The [final low-resource review](ACCEPTANCE.md#final-low-resource-review-on-2026-12-27)
added checks for the Contacts and Leads table style, a visible result
after rapid Pipeline typing, and the app and both required WebKit processes
at each memory checkpoint. On Debian the median peak was 313.2 MB on ARM64
and 564.8 MB under x86 translation. Pipeline search took 152 and 333 ms
respectively after letting the board settle.

The [disk-limited guest](ACCEPTANCE.md#disk-limited-guest-recheck)
peaked at 337.5 MB and missed all five timing goals. Even with
[accessibility checks delayed](ACCEPTANCE.md#screen-response-under-disk-limits),
the guest took 1.235 s to show a filtered contact at the median.
Keep the 300 ms goal and record physical device results separately.
The Linux readers generated the restore cancellation on `7fc74f80`.
Verify audible output and entry focus on a physical desktop. Ubuntu
22.04 still omitted the link roles in the generated sidebar speech.
[Physical Windows and Linux checks](PIPELINE_LOAD.md) and
[native speaker review](LOCALIZATION.md) remain open.

### Slice 8. Repeating work, communication and Pocket

**Source scope, 2026-12-27.** [The workflow guide](SLICE_8.md) covers
daily, weekly and monthly schedules, one-way CalDAV publication, recent IMAP
headers, a reviewed SMTP message and a small offline phone companion.
Pocket returns completed interactions to the original workspace for review.

The existing local lock and owner filter cover a shared device. Owner labels
do not restrict access to individual rows. The [signed updater](ROADMAP.md)
remains user-initiated and requires a configured signed release. MCP activity
writes still require approval of a pending draft. Plugins and webhooks need
a specific unmet use case.

**Release checks.** Physical device acceptance moves to the
[release checklist](ROADMAP.md#blockers-for-10). Keep running the automated
[low-resource checks](LOW_RESOURCE.md) during development. Recheck [Pipeline search](ACCEPTANCE.md#unsigned-0100-candidate),
provider compatibility and the [phone round trip](ACCEPTANCE.md#slice-8-checks)
on the release candidate.

---

## How to use this file

- [ROADMAP.md](ROADMAP.md) is the release and signing checklist. The signed updater channel lives there, not as a product-later invention. Silent auto-update can stay later.
- [PRODUCT_REVIEW_AND_BENCHMARK.md](PRODUCT_REVIEW_AND_BENCHMARK.md) is the gap analysis this plan executes.
- If a proposal is not in Now or Next and is listed under non-goals, reject it.
- If a proposal needs cloud, a server, or a machine above the support floor, reject it.

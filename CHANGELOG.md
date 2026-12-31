# Changelog

All notable changes to 900CRM are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [Unreleased]

### Stabilization for the unsigned 0.10.0 candidate

- Contacts and Leads keep native table rows and cells for screen readers. Tab to a name and use Enter or Space to open the record, or click the row.
- In Activities, use Day or List to delete one scheduled task. The confirmation shows its subject and due date. Other occurrences keep their dates and links.
- Pipeline reuses the visible columns while successive search terms match the same deals in the same order. Changes to a deal or its position still update the board and forecast.
- Quote printing uses a light page surface even when the app is in dark mode and the printer includes background graphics. The screen keeps its original theme.
- Updated Tauri, SvelteKit and their build dependencies. CI and packaging now use Node.js 22. The Linux test checks that the desktop is ready before timing application startup.
- Updated the build and test dependencies and added a critical advisory check for development tools to CI and packaging. Activity links now use the standard Rust string parser and still accept the same three record types.
- The [December 31 acceptance record](docs/ACCEPTANCE.md#unsigned-0100-candidate) identifies the replacement Windows and Linux test packages by SHA-256. The database remains at schema 18.

### Added on 2026-12-27

- [Schedule repeating work](docs/SLICE_8.md) as independent daily, weekly or monthly activities. Publish one dated activity to a CalDAV calendar after review.
- Read up to five recent Inbox headers over IMAP or confirm one plain-text SMTP email. Each operation asks for credentials.
- Take selected contacts and open work to an offline phone with 900CRM Pocket. Review returning calls, visits and messages before adding them to history.

### Changed on 2026-12-27

- Updated Linux notifications and Secret Service to use zbus 6.9.0, addressing [RUSTSEC-2026-0724](https://rustsec.org/advisories/RUSTSEC-2026-0724).

- Contacts and Leads skip a blurred table shadow that slowed typing on Linux. The [installed Contacts test](docs/ACCEPTANCE.md#contacts-search-on-2026-12-27) took 234 ms at the median, down from 577 ms on the same translated Debian desktop.
- Day opens without loading every record in the **Log to** menu. Open the menu to link a visit or message, or log it directly in Activities.
- Contacts prioritizes the current page's follow-ups and prevents opening stale rows while a search updates. Press Enter or Space to open a result. Pipeline does less work when refreshing the board.
- Canceling a keyboard-initiated restore returns focus to **Restore Backup**. The button describes the cancellation and keeps the warning about replacing data.
- The GNU Linux desktop uses a fixed threshold for large allocations to reduce memory retained after navigation. Existing allocator settings take precedence.
- Installed Linux tests check the launched app, WebKit renderer and network helper together during navigation, folder selection and backup recovery. The browser checks now time the entire Pipeline search through the matching card.
- Contacts and Leads load follow-ups for the current page. Searches update sooner and obsolete requests stop paging.
- Day opens with a compact schedule and loads details and links for visible tasks. Leaving List or Calendar releases the full activity list.
- Contacts and Pipeline combine rapid filter edits. Reports, Settings, Audit Log and Pending Actions load on demand.
- Duplicate review opens 50 matches at a time and keeps your place after a merge. Dashboard groups activity lookups by contact and deal.
- Added [low-resource checks](docs/LOW_RESOURCE.md) for startup, typing, filtering and retained JavaScript memory to CI and local release preflight. The database remains at schema 18.

### Changed on 2026-12-21

- Set the source version to 0.10.0 and the workspace minimum to Rust 1.89. The database remains at schema 18.
- Preserve active bookmarks during contact merges, update contact search incrementally and report failed queries. The dashboard counts people by local calendar month.
- Confirm local document opens, validate tag colors consistently and clear reminder history after a workspace change.
- Update the bundled database engine and improve backup validation and app lock. Read the [compatibility notes](docs/WORKSPACE_PROTECTION.md) before upgrading.
- Include new files in release checks and run dependency audits and minimum-toolchain checks in CI.

### Added on 2026-12-14

- Schema 18 adds one printable quote per deal with line items, tax and terms.
- Optional SQLCipher workspace encryption, a separate app lock and encrypted backups. Restoring a backup keeps the destination workspace's protection.
- Manual folder and USB transfers with a readable-file warning, preview and record-level conflict choices.
- An offline review sheet for all ten languages. Native-speaker review remains open.

- Activities opens on Day with overdue, current, upcoming, completed and unscheduled work. Pipeline can order deals within each stage by next activity.
- Five optional local rules suggest follow-ups. Users can review, edit and approve a single linked task at a time.
- Schema 17 records deal stage changes. Reports and CSV exports distinguish direct conversions from the current distribution. Older deals start at their stage on upgrade.
- Windows and Linux release builds can request Windows publisher signing, detached installer signatures and a verified update feed. A matching tag is required to sign. The workflow can create a new draft and leaves existing releases untouched.
- Signed builds offer **Check for updates** under Settings → Appearance → About. Download and installation are separate choices. Leaving the pane before installation discards the update.

### Fixed on 2026-12-14

- Deals opened from search now save stage moves without overwriting pending edits. Pipeline follows Back and Forward and returns focus to the card.
- Number shortcuts leave deal, quote and Day drafts in place. Rescheduling survives paging and completing another task.
- Imports, undo, restores and merges report partial refresh failures after the write succeeds. A confirmed lock clears the previous session even after a lost reply.
- Folder transfer preserves locally removed legacy tag links and avoids false conflicts from rounding unchanged deal values.

- Dashboard, Reports and follow-up rules recognize the same imported stage spellings as Pipeline. All-day tasks no longer hide earlier appointments in deal guidance.
- The sidebar, About panel and browser tab now use the same 900 Labs 9-mark as the desktop icons.
- The Dashboard pipeline total stays readable when the system switches to dark mode. Stage badges, activity text and scrollbars have stronger contrast.
- Arabic layouts keep calendar days aligned with their headings and preserve the order of mixed-language record details. Arabic-Indic digits and `؟` work as keyboard shortcuts.
- Left and Right follow the visible order of Pipeline stages and Activities tabs. Closing a follow-up editor returns focus to the button in the deal drawer. A second Escape returns to the deal card.
- Quick logs save completed visits, WhatsApp exchanges and SMS together with their record links. Activities lets you choose a destination for each entry.
- Record histories reveal the new entry even on a later page. Switching records during loading keeps the history and quick actions on the selected record.
- Week and Month show local due times and respect Due Focus. Date-only work stays due through the local day.
- Reminders skip late results, honor a shorter lead time and stop when disabled. Rescheduling to a new time allows a new reminder.
- Email settings explain exactly what the optional TCP test checks and clear old results when the connection details change.

### Fixed on 2026-12-13

- Contacts and Leads now sort the full list when you select a column heading with the mouse or keyboard. Clearing a text search restores the selected order.
- Frontend lint now fails on warnings in local checks, CI and release builds.
- The command palette and global search support arrow keys and Enter. Results from an earlier query can no longer open after the text changes.
- Workspace shortcuts respect open forms and text entry. The skip link works in WebKit, and closing an editor, the shortcut sheet or the command palette restores focus.
- Pipeline keeps cards accessible after scrolling and filtering. Columns measure wrapped cards, keep focused and dragged cards mounted, and support Home and End.
- Pipeline groups linked activities once, reuses relationship data and avoids loading custom field values on every keystroke. SQLite uses indexed lookups for related activities.
- Manual Linux packaging checks the installed Debian package and extracted AppImage in Ubuntu 22.04 and Debian 12 before uploading Linux artifacts.
- Saved views keep owner filters and all seven desktop activity types. Pipeline, Reports, Dashboard attention and record timelines include records beyond the first page.
- Activity counts use local days without double-counting overdue entries. Rescheduling retains local time. Lead-time reminders use the full timed window, and quick-add clears the previous time.
- Desktop file commands use the native selection for each operation. Restore feedback distinguishes a failed database restore from a failed screen refresh.
- CSV exports protect formula-like text. Reimporting the original file restores protected values, including phone numbers with a leading plus.
- Schema 16 removes legacy mail password values from settings and history. Earlier backup and export files may still contain them.
- Mail connection tests require explicit opt-in and supported ports. Local MCP configuration and request sizes are bounded.
- Release checks verify versions and downloaded artifacts, generate checksums for flat filenames and inspect Debian package dependencies.
- Contact exports include every active row and preserve contact type, lifecycle and owner. Contact websites use Links, and clearing optional text persists after reopening.
- Deal imports flag invalid amounts before confirmation and use the stage probability for new deals. Failed rows leave no partial writes. Undo handles repeated changes and protects later edits.
- Schema upgrades commit each step with its version and refuse newer databases. Restore checks a private copy, accepts compatible older snapshots and keeps the previous database until reopen succeeds.
- The sidebar tracks the current record after direct navigation. Shortcuts and startup settings load in the compiled desktop frontend.
- Status messages and guidance cards are easier to read in dark mode. Arabic navigation and narrow headers follow the page direction. About shows the current app version and logo.

### Changed — 2026-09-11
- App and sidebar icons use the 900 Labs 9-mark instead of the bar-chart placeholder.
- Dark theme raises muted text, icons, and health badges so cards stay readable.
- Arabic RTL now covers nav, lists, pipeline, activities, and record pages.
- Contacts, Organizations, and Activities use tighter page and table spacing.

### Added — 2026-09-10
- Open the command palette with Cmd/Ctrl+K, focus search with `/`, switch
  workspaces with `1`–`7`, and see shortcuts with `?`.
- Schedule a follow-up with an optional time. Date-only entries stay due
  through the end of the local day.
- Record a completed visit, WhatsApp exchange or SMS from Activities or a record.

### Changed — 2026-09-10
- Pipeline renders a window of cards and loads up to 500 deals. The default
  Activities list request loads 200 entries.
- New Linux builds use an Ubuntu 22.04 container. The existing draft packages
  still require glibc 2.39 or later.

### Added — 2026-08-17
- Dashboard, Pipeline, and Reports can filter the current queue by
  owner. Pipeline cards and the stale-deal list show the name when it
  is set.
- Contacts, deals, and organizations can store an optional local owner
  name. Create and edit forms include the field. Contacts and
  Organizations can filter by owner. This is a free-text name, not a
  user account or team.
- The Pipeline deal drawer uses the same Next step strip as the deal
  page, so the primary button matches overdue work, a missing
  follow-up, or a missing close date.
- Reports can download the current snapshot as an unencrypted CSV.
  The file is the numbers on the page, including the current-stage
  honesty note. It is not historical conversion.
- Pipeline columns show a drop target while a deal is dragged, skip
  same-stage drops, and confirm the new stage after a move.
- Contact, deal, and account workspaces show a Next step strip. The
  primary button matches the real next action: complete an overdue
  follow-up, convert a lead, add a follow-up, or set a deal close date.
- The Review sidebar shows how many proposed actions are waiting, so
  Pending Actions is visible only when there is something to decide.
- Activities Month shows the same follow-ups on a Monday-aligned month
  grid. Days outside the month stay visible but dimmed. A crowded day
  shows the first three cards and a leftover count.
- Activities can switch from the due-bucket list to a Monday–Sunday week
  grid. The same follow-ups appear on their due day. Drag a card to
  another day to reschedule. A day + button opens Add Activity for that
  date. There are still no times, recurrence, or external calendars.
- An empty Dashboard now asks if you already have customers. Import data
  opens the import wizard. Make a backup opens Settings → Data. Both
  stay local and unencrypted.

### Fixed — 2026-08-16
- After a restore, the app reloads the local database so restored data
  appears without a manual restart.
- Creating a lead now writes in one step so a failed create cannot leave a
  half-written person.
- Pipeline follow-up guidance loads activities for the deals on the board
  instead of stopping at the first 500 rows, and the custom-field index
  reloads after deal data changes.
- Database row errors that were previously hidden now surface instead of
  failing silently.
- Import rejects unsafe paths and symlink escapes so files stay in the
  intended location. Desktop import reads and local-file bookmarks now
  go through that same Rust path check.
- Passwords and similar secrets are no longer written into application
  logs.
- In-app update checks stay unavailable until signed public releases
  exist.
- Docs now cite schema version 13, describe the audit log as
  application-append-only (not a WORM store), and treat Arabic RTL as
  direction-enabled with layout polish still in progress.
- Contact merge has a regression test so related records stay with the
  surviving person.
- Sidebar collapse labels are translated, leftover English in Arabic,
  Bengali, French, and Hausa is reduced, and rust-cross CI now runs
  `cargo test --workspace`.

### Changed — 2026-08-16
- Settings is now three panes: Appearance, Data, and Integrations. Backup
  and email no longer sit on the same long page.

### Fixed — 2026-08-15
- Desktop launch no longer aborts when the notification plugin reads an empty
  config object.
- Saved views, contact/lead create, and notes/tags now reach the backend. Tauri
  was expecting camelCase argument names while the app sends snake_case.

### Added — 2026-08-15
- Empty Leads, Pipeline, Activities, and Reports pages now say what to do
  first: add a lead, add a deal, schedule a follow-up, or add a deal so
  reports can fill in.
- Reports can save the current focus — Pipeline, Activities, or Stale Deals —
  as a named view and reopen that view later.

### Added — 2026-08-14
- Leads is a dedicated Workspace list of people with lifecycle lead. Converted
  customers stay on Contacts. This uses the existing contact records.
- Activities can save the current type, status, due-bucket, and custom-field
  filters as a named view and reopen that view later.
- Pipeline can filter the board by attention: Needs Follow-Up, Stale, or
  Overdue. That filter can be saved with a named view.
- Reports lists stale deals: open deals that have not changed in 14 days and
  still have a next step. Each row opens the deal. This uses the same local
  rule as the pipeline Stale badge.
- Contacts list shows health and the next follow-up using the same local rules
  as Customer 360.
- Organizations list shows account health and the next follow-up using the same
  local rules as Account 360.
- Dashboard shows a daily attention queue for overdue follow-ups, open deals
  without a next step, and leads waiting to be worked. Each row opens the
  related record.
- Pipeline can save the current deal-name search and custom-field filter as a
  named view and reopen that view later.

### Added — 2026-08-13
- Organizations can save the current search and country filter as a named
  view and reopen that view later.
- Contacts can save the current list filters as a named view and reopen
  that view later.
- Contacts, organizations, and deals can store website and local-file
  bookmarks. 900CRM saves the location as text and does not copy or upload
  the file.
- Person contacts now have a lifecycle: lead or customer. Existing people stay
  customers. New people can be created as leads, filtered on the contacts list,
  and converted to customers from the contact page.
- Deals have a full workspace page at `#/deals/:id` with stage, guidance,
  people, notes, tags, and follow-ups. Search and linked-deal rows open that
  page. The pipeline board still has a quick drawer with an Open deal action.

### Changed — 2026-08-13
- Settings Sync is labeled as not available. The toggle and server URL are
  gone so the app no longer looks like it can sync.
- Organization website links open through the OS handler after an http(s)
  allow-list check.
- Minimum window size is 800×520 so common 1024×600 netbooks can open the app.
- Store and route toasts go through translation keys instead of hardcoded
  English.
- Deal search and `#/pipeline/:id` open the existing deal guidance drawer.
- Replaced the updater public key with a new keypair. No public installer
  depended on the previous key. The private key stays outside the repository.
- Set the application version to `0.9.0` across npm, Cargo, and Tauri
  manifests. This is an honest source-evaluable alpha identity; no public
  `1.0.0` installer has been published.
- First-run sample workspace now links the sample person to the sample
  organization so Account 360 people lists are not empty.
- Settings no longer collects or persists SMTP/IMAP passwords. Leftover
  password values are cleared on settings load. Email remains a TCP
  reachability probe plus local `mailto:` compose.
- Hidden the Settings update-check control until a signed public release
  exists. The updater plugin remains compiled in but is not user-initiated
  from the current UI.

### Security — 2026-08-13
- Email connection tests now reject IPv4-mapped IPv6 forms of loopback,
  private, link-local, and CGNAT addresses.
- Backup validate and restore now use the same path guard as import/export
  before the live database is closed.

### Security — 2026-08-04
- Tightened Tauri capability grants and narrowed the filesystem scope exposed to
  the WebView so IPC and disk access match only what the app actually needs.
- Added SSRF guards (private/loopback/link-local and cloud-metadata address
  blocklist) to the email connection test so the reachability probe cannot be
  used to scan internal networks.
- Added command-boundary path validation (defense-in-depth) for import, export,
  and backup paths to keep operations within the expected data directory.
- Added an import file-size cap (100 MB) and non-regular-file rejection so a
  compromised WebView cannot exhaust memory or hang the backend on huge or
  non-regular inputs.

### Fixed — 2026-08-04
- Contact merge now reassigns related records (deals, activities, notes, tags,
  custom fields, and organization links) to the surviving contact instead of
  orphaning them when the source contact is removed.
- Full-text search no longer aborts on metacharacters such as quotes and
  asterisks; special characters are sanitized before reaching the FTS index.
- Pagination offset no longer overflows on large page values.
- Activity-completion and import-audit errors are no longer silently swallowed;
  failures now surface to the caller.
- Activity completion no longer records a phantom sync/audit transition when the
  requested state already matches the current state, and now records the actual
  prior value.
- External-client permission evaluation and its audit entry now run in a single
  transaction so the audit trail cannot diverge from the decision.

### Changed — 2026-08-04
- Sync status now honestly reports `not_implemented` instead of a fake
  `success` result from `trigger_sync`; the local changelog is still written, but
  no transport runs.
- Added deal currency (ISO 4217) and expected-close date validation, and contact
  update input validation.
- Clamped global-search and upcoming-activity result limits to bounded maximums.

### Build/CI — 2026-08-04
- Added a cross-OS (Windows, macOS, Linux) Rust check matrix.
- Added Rust build caching.
- Added Dependabot configuration and dependency-hygiene cleanup.

### Fixed — 2026-08-07
- Fixed the manual release packaging workflow: the `tauri build` invocation
  was mangling flags through two layers of npm script forwarding (the same
  defect that affected CI), so it never successfully produced a bundle. It now
  invokes the Tauri CLI directly (`npx tauri build --bundles ...`) from the
  desktop workspace.
- Removed the macOS (`.dmg`) build target from the release workflow until Apple
  Developer ID signing + notarization credentials are available; unsigned and
  unnotarized macOS builds would be blocked by Gatekeeper for the non-technical
  target audience.

### Changed — 2026-08-07
- Release/readiness docs (RELEASE.md, ALPHA_READINESS.md) updated: the GitHub
  Actions billing/spending-limit blocker was resolved as of 2026-08-07 and the
  CI suite now runs green across Ubuntu, Windows, and macOS.

### Added — 2026-06-24
- Added release-readiness documentation that states the current verification-only
  CI status, manual release checklist, required future artifacts, and release
  packaging boundaries.
- Added small synthetic contact and organization CSV samples for manual import
  smoke testing.

### Changed — 2026-06-24
- Updated public release wording so README and changelog text no longer claim
  published installers, multi-OS release CI, or automated release builds exist
  today.

### Added — 2026-03-05
- Added a global modal host component that centralizes create flows for contacts, deals, and activities from any route.
- Wired root layout rendering for global modal support so dashboard, pipeline, contacts, and detail-page quick actions execute consistently.
- Added context-aware modal prefill for linked entity creation (`contactId`, `dealId`) and stage-aware deal creation.
- Added custom field foundation APIs:
  - Rust storage layer for custom field definitions and values.
  - Tauri IPC commands for listing/creating/updating/deleting definitions and setting/listing values.
  - Frontend API wrapper (`src/lib/api/customFields.ts`) for typed invoke integration.
- Added reusable dynamic custom-field renderer component for create/edit forms (`src/lib/components/CustomFieldInputs.svelte`).
- Added custom field UI integration for contact/deal/activity create flows in the global modal host.
- Added custom field UI integration for contact detail edit flow, including value loading, editing, save, and cancel reset behavior.
- Added reporting backend contracts for analytics:
  - Pipeline conversion report endpoint (`get_pipeline_conversion_report`).
  - Activity funnel report endpoint (`get_activity_funnel_report`).
  - Typed frontend API wrapper (`src/lib/api/reports.ts`).
- Added dashboard report UI integration for analytics:
  - Pipeline conversion and activity funnel cards on the dashboard.
  - Lightweight stage/type bar visualization with localized labels.
  - Graceful partial-failure fallback so core dashboard stats still load if reports are unavailable.
- Added custom-field filter UX for primary operational views:
  - Contacts list supports backend-filtered custom-field searching (pagination-safe).
  - Pipeline and Activities support lightweight custom-field filtering via local value indexes.
  - Added bulk custom-field value command for per-entity-type filter lookups.
- Added desktop reminder notifications for upcoming activities:
  - Added reminder polling service with at-most-once notifications per activity due timestamp.
  - Added settings for desktop reminders (`notifications_enabled`, `reminder_lead_minutes`).
  - Added schema migration v3 to backfill reminder setting defaults for existing installs.
- Added complete Portuguese (Brazilian) and Vietnamese locale support:
  - Added `src/lib/i18n/pt.json` and `src/lib/i18n/vi.json`.
  - Registered `pt` and `vi` in `availableLocales` and lazy locale loading.
- Added multi-currency display support across dashboard and pipeline:
  - Added grouped pipeline currency totals in dashboard stats (`pipeline_value_by_currency`).
  - Updated dashboard KPI rendering to handle mixed-currency pipelines without forcing a single-currency format.
  - Updated pipeline stage totals to show per-currency totals for mixed-currency columns.
  - Added currency normalization helpers and stricter deal-currency input normalization.
- Added optional email integration (IMAP/SMTP):
  - Added email integration settings for SMTP/IMAP endpoints and local compose workflow.
  - Added lightweight SMTP/IMAP endpoint reachability test command (`test_email_server_connection`).
  - Added schema migration v4 to seed email integration setting defaults for existing installs.
  - Added contact detail action to open local mail composer via `mailto:`.
- Added complete Hausa and Bengali locale support:
  - Added `src/lib/i18n/ha.json` and `src/lib/i18n/bn.json`.
  - Registered `ha` and `bn` in `availableLocales` and lazy locale loading.
- Added schema migration v2 analytics indexes to keep report queries efficient on constrained hardware.
- Added a lightweight open-source and low-resource guardrail checklist and wired it into the PR template/workflow.

### Fixed — 2026-03-05
- Resolved Svelte/Tauri build blockers (invalid event attributes, modal snippet typing, SVG attribute typing, and Tauri config schema compatibility).
- Unified frontend IPC wrappers with backend command contracts (snake_case argument names, response mapping, and stage/type/status normalization).
- Added missing sync IPC commands (`get_sync_status`, `trigger_sync`) and activity revert command (`mark_activity_incomplete`).
- Aligned hash-route rendering so `/contacts`, `/contacts/:id`, `/pipeline`, `/activities`, and `/settings` render correctly from the root page.
- Aligned import/export flows with implemented backend CSV commands (`import_*_csv`, `export_*_csv`) and file-path based operations.
- Removed remaining Svelte/Tauri warning classes (a11y semantics, rune reactivity refs, dark-theme selector scoping, CSS media-token syntax, and Rust unused imports).
- Verified clean warning baseline: `npm run check` now reports 0 errors and 0 warnings; `cargo check` is warning-free.
- Corrected deal modal translation key usage from `deals.dealName` to existing locale key `deals.name`.
- Fixed TypeScript nullability issues in contact-detail quick actions for add-deal/add-activity modal context opening.
- Fixed contact-detail save/cancel consistency by including custom field state in dirty/reset/save handling.

---

## [1.0.0] — Future stable target

This heading is **not** a shipped release. Current manifests use `0.10.0`.
Do not copy the bullets below into GitHub Release notes.

The eventual stable 1.0 should be a free, open-source, offline-first desktop
CRM built with Tauri v2 (Rust), Svelte 5, and SQLite. Public installers have
not been published. See [Release Readiness](docs/RELEASE.md) and
[Release Roadmap](docs/ROADMAP.md).

Implemented alpha behavior lives in `[Unreleased]` and the current app.
The following historical target list is kept for planning only. Several
items are still incomplete or were overstated:

- Pipeline stages are the built-in set; there is no rename/reorder UI.
- Deal stage-transition history is not stored.
- Contacts do not have a job-title field or file attachments.
- Search results do not yet have full keyboard list navigation.
- CSV import is generic mapped CSV, not vendor-specific Salesforce/HubSpot
  connectors.
- There is no Settings "data directory location" control.
- Bulk mark-complete for activities is not implemented.
- Installer size, RAM, and "10,000+ contacts" claims are not release
  evidence.

---

## Version History Format

This project uses [Semantic Versioning](https://semver.org/):

- **MAJOR** version (1.x.x → 2.x.x): incompatible changes such as database schema migrations that cannot be done automatically, or removal of major features
- **MINOR** version (x.1.x → x.2.x): new features added in a backwards-compatible manner
- **PATCH** version (x.x.1 → x.x.2): backwards-compatible bug fixes

Pre-release versions use a suffix: `1.1.0-alpha.1`, `1.1.0-beta.2`, `1.1.0-rc.1`.

[Unreleased]: https://github.com/900Labs/900CRM/commits/main
[1.0.0]: docs/RELEASE.md

# Alpha Release Readiness Audit

Date: 2026-06-27
Last updated: 2026-12-27
Branch: `codex/alpha-release-readiness-audit`
Baseline: canonical `main` before this branch was `c912f669baf7bfdaac9dab163a15e1e0fe08c6ab`.

This audit maps the requested Build Phases 0-7 to the current repository docs,
workflow files, and sprint ledger state. It is an evidence report only; it does
not add runtime behavior, schema, UI, MCP behavior, AI behavior, sync server
behavior, dependencies, release publishing, or package-generation changes.

## Executive Verdict

900CRM appears close to the requested alpha end state when run from source:
Phases 0-5 are materially complete for the current accepted scope, with the
caveats documented below. Phase 6, Alpha Release, still needs native
installer testing and publication. Windows and Linux packages exist in a draft.
macOS packaging is deferred. Phase 7 is complete only for the accepted local stdio MCP
scope. A separate future network MCP server package remains deferred unless it
is intentionally pulled into scope later.

The product-depth review in
[Product Review and Competitive Benchmark](PRODUCT_REVIEW_AND_BENCHMARK.md)
adds an important caveat: source readiness does not mean the app already feels
competitive in daily CRM use. Recent post-MVP work has started navigation
grouping, first-run onboarding, sample data, and contact-level Customer 360
summary. The next product phase should keep deepening customer/account
workspaces, pipeline guidance, activities/calendar workflows, reports, and
navigation structure before broad new platform work.

The remaining Phase 6 gates are signed Windows and Linux downloads,
install and recovery tests on the target systems, and a working user-initiated
upgrade from a published release. macOS delivery is a later milestone.

Local verification can increase confidence in source health, but it does not
prove installability for non-technical users. Installability needs actual
platform packages, checksums/metadata, and platform smoke evidence.

## Status Vocabulary

- `Currently accepted`: repo evidence supports the current scoped requirement;
  this does not mean every possible future enhancement is finished.
- `Materially complete`: the phase appears close enough for alpha-source use,
  with known caveats documented in current repo docs.
- `Incomplete/blocker`: required alpha proof is missing or blocked.
- `Deferred`: intentionally future work, not counted as complete.

## Phase Map

### Phase 0 - Repository Foundation, Mission, And Guardrails

Status: `Currently accepted` / materially complete.

Current evidence:

- `README.md` presents the project mission, offline-first target, supported
  development setup, release status, roadmap, and public links.
- `ARCHITECTURE.md` documents the Tauri/Svelte/Rust two-process architecture,
  data flow, offline-first principles, public baseline docs, and key design
  decisions.
- `CONTRIBUTING.md` documents development commands, CI requirements, branch and
  commit conventions, and contributor expectations.
- `docs/OPEN_SOURCE_GUARDRAIL_CHECKLIST.md` captures the recurring
  offline-first, local-first, low-resource, open-source, and workflow checks.
- `package.json` exposes root verification and release-metadata helper scripts.

Remaining caveats:

- GitHub Actions now provides fresh passing evidence (the billing/spending-limit
  blocker noted above was resolved as of 2026-08-07).
- The foundation is sufficient for source contributors, but does not satisfy
  non-technical installation or release distribution by itself.

### Phase 1 - Offline Desktop CRM Product Baseline

Status: `Currently accepted` / materially complete.

Current evidence:

- `README.md` documents Contacts, Leads, Organizations, Pipeline, Activities,
  Dashboard, Reports, Review, Search, Import/Export, Backup/Restore, Settings
  panes, i18n, and offline-first behavior as current user-facing surfaces.
- `ARCHITECTURE.md` maps the desktop shell, Tauri IPC command layer,
  `crm-core`, storage, stores, routes, and frontend API wrappers.
- `docs/DATA_MODEL.md` records schema version 18, including quotes, stage history,
  removal of legacy mail password values and the earlier `activity_due_time`
  marker. It documents date-only and timed activity storage,
  contacts (including person lifecycle and optional owner), organizations,
  deals, activities, notes, tags, custom fields, entity links, saved views,
  settings, search, reports, audit, sync metadata, proposed actions, backups,
  and migration history.
- `docs/sprint_ledger.md` records completed feature and hardening sprints for
  core CRM workflows through Sprint 092.

Remaining caveats:

- Several compatibility bridges remain intentional: legacy organization
  contacts, legacy relationship mirror fields, mirrored tag stores, and
  `content`/`body` note columns.
- This phase is assessed as source/current-scope readiness. It is not proof of
  packaged cross-platform desktop installation.

### Phase 2 - Local Data Durability, Privacy, And Accountability

Status: `Currently accepted` / materially complete.

Current evidence:

- `docs/DATA_MODEL.md` documents local SQLite as the source of truth, WAL mode,
  migration versioning, audit log rows, sync changelog rows, external-client
  readiness records, proposed actions, and backup metadata.
- `docs/BACKUP_RESTORE.md` documents local backup creation, validation,
  destructive restore confirmation, automatic pre-import backups, and
  summary-scoped import rollback boundaries.
- `docs/PRIVACY.md` documents offline-first operation, no telemetry or
  analytics, local storage, optional network touchpoints, MCP/AI non-behavior,
  and security caveats.

Remaining caveats:

- [Workspace protection](WORKSPACE_PROTECTION.md) is optional. Verify keychain access, protected backups and restore on the target systems before distribution.
- [Folder transfers](FOLDER_MERGE.md) require manual review. Automatic sync remains unavailable.
- [Email and CalDAV](SLICE_8.md) use per-request credentials. Verify the supported operations against test accounts before release.
- Pocket transfers use unencrypted files. The [acceptance plan](ACCEPTANCE.md#slice-8-checks) includes a physical phone round trip.

### Phase 3 - Import, Export, Backup, And Data Operations

Status: `Currently accepted` / materially complete.

Current evidence:

- `docs/IMPORT_EXPORT.md` documents current local CSV and JSON import/export
  for contacts, deals, activities, organizations, notes, tag definitions,
  custom field definitions, and tag links.
- `docs/IMPORT_EXPORT.md` also documents export-only audit logs, proposed
  actions, external clients, and external-client permissions.
- `docs/BACKUP_RESTORE.md` documents automatic backups before supported
  write-import flows and separate row-level rollback behavior.
- `samples/contacts.csv` and `samples/organizations.csv` provide synthetic
  manual import smoke data referenced by `docs/RELEASE.md`.

Remaining caveats:

- Audit logs, proposed actions, external clients, and external-client
  permissions are export-only diagnostics, not import/activation/replay paths.
- There is no cloud import/export service or automatic upload.
- Backups can be encrypted. Export and transfer files and backup metadata remain readable.

### Phase 4 - Verification, Public Docs, And Release Guardrails

Status: `Currently accepted` / materially complete for source verification;
Actions evidence is now available (billing blocker resolved 2026-08-07).

Current evidence:

- `.github/workflows/ci.yml` defines Ubuntu verification for PRs and `main`,
  including release-note sample generation, release-manifest sample generation,
  release guardrails, frontend checks/tests/build, browser smoke tests, Rust
  formatting, Clippy, workspace check, and workspace tests.
  CI also checks and tests Rust on Ubuntu, Windows and macOS and builds a
  debug Linux `.deb` in an Ubuntu 22.04 container.
- `docs/RELEASE.md` records the manual release checklist, release artifact
  expectations, release guardrail scan, and intentionally not implemented
  release systems.
- `scripts/verify-public-release-guardrails.mjs` is wired through
  `npm run check:release-guardrails` and is documented in
  `docs/OPEN_SOURCE_GUARDRAIL_CHECKLIST.md`.
- `docs/sprint_078_public_release_guardrail_scan_2026-06-26.md` through
  `docs/sprint_081_release_notes_generation_gate_2026-06-26.md` record the
  public-release guardrail, preflight, manifest sample, and release-note sample
  gates.

Remaining caveats:

- Fresh GitHub Actions evidence is now available (the billing/spending-limit
  blocker was resolved 2026-08-07).
- Source verification does not replace platform installer generation or manual
  cross-platform desktop smoke testing.

### Phase 5 - External Client, Proposed Action, And SDK Readiness

Status: `Currently accepted` / materially complete for the current local
readiness scope.

Current evidence:

- `docs/DATA_MODEL.md` documents external clients, active permission modes
  (`disabled`, `read_only`, `draft_only`), permission rows, permission/audit
  evidence, proposed actions, and the reviewed `create_activity_draft`
  execution path after approval.
- `docs/MCP_READINESS.md` documents the optional `crm-sdk` facade, local
  external-client permission evaluation, audit evidence, pending proposed
  actions, and the current accepted local stdio MCP boundary.
- `README.md` and `ARCHITECTURE.md` both state that MCP is optional and not
  started by the desktop app.

Remaining caveats:

- Broader write modes such as `write_with_confirmation` and `write_allowed`
  remain inactive.
- There is no built-in AI agent, model-provider integration, token/secret
  surface, network listener, or sync-server behavior in this phase.

### Phase 6 - Alpha Release

Status: `Incomplete/blocker`.

Current evidence:

- `README.md` states that pre-built release installers are not published yet.
- [Packaging run 31685003675](https://github.com/900Labs/900CRM/actions/runs/31685003675)
  produced the unsigned Windows and Linux packages for the unpublished
  `v0.9.0` draft at `0378b0b5`. The current Linux build target changed after that run.
- The manual Linux packaging job now checks installation of the Debian
  package and startup of the extracted AppImage on Ubuntu 22.04 and Debian 12.
  Normal AppImage mounting and [large-board measurements](PIPELINE_LOAD.md)
  on low-memory HDD desktops still need separate evidence.
- `docs/RELEASE.md` states that normal CI is verification-only and does not
  build or publish release installers.
- `.github/workflows/release.yml` defines a manual release packaging workflow
  with preflight, separate Windows and Linux packages, optional signing,
  checksums, a verified updater feed and explicit draft creation.
- `npm run release:preflight:local` checks the source, tests signing with
  disposable keys and exercises the updater with simulated desktop commands.
  Packaging, production signing and publication are separate steps.
- `npm run release:artifacts:verify` now gives maintainers a deterministic
  local integrity check for already downloaded manual workflow package,
  checksum, metadata, and SBOM artifacts.
- `docs/sprint_096_macos_package_smoke_evidence_2026-06-27.md` records a local
  macOS run where `npm run release:preflight:local` passed, the optimized
  macOS release binary built, `target/release/bundle/macos/900CRM.app` was
  created, and the release binary launched briefly with disposable app data.
  DMG finalization did not complete: one attempt hit the sprint cap, one retry
  failed in the generated `bundle_dmg.sh`, and a control-tower rerun stalled in
  `osascript` while customizing the temporary mounted image. No final
  `target/release/bundle/dmg/900CRM_1.0.0_aarch64.dmg` was produced.
- `npm run release:macos:dmg:headless` now provides a macOS-only maintainer
  helper that bypasses Finder/AppleScript DMG customization, creates a basic
  compressed DMG from `900CRM.app` plus an `Applications` symlink, verifies it
  with `hdiutil verify`, and prints its size and SHA-256. This is local
  unsigned, unnotarized package evidence only; it is not workflow artifact
  proof, not Windows/Linux proof, not GitHub Release proof, and not release
  completion.
- `npm run release:macos:smoke:local` now provides a repeatable local macOS
  package smoke wrapper. It runs the headless DMG helper, verifies the image,
  generates macOS-only checksums, release metadata, and SBOM output under ignored
  local artifact directories, runs the artifact verifier with `--platforms
  macos`, and mounts the DMG to confirm `900CRM.app` plus the `Applications`
  symlink are present. This remains local unsigned and unnotarized maintainer
  evidence only.
- [Signed releases](SIGNED_RELEASES.md) describes the two signing steps, the
  user-initiated updater and manual checks before distribution.

Remaining before Phase 6 can be called complete:

- Build signed Windows and Linux packages from the intended tag and retain
  the preflight, signing and verification results.
- Produce and preserve checksums, release metadata, SBOM-shaped dependency
  inventory, and release notes.
- Run the downloaded-artifact verifier against the real workflow artifacts and
  preserve the command output as release evidence.
- Smoke test the packaged desktop app on each target platform.
- Publish the reviewed draft and test the user-initiated upgrade on all four
  formats with backup and restore checks. A draft by itself leaves this open.

Local `npm`, `cargo`, browser, and `npm run release:preflight:local` checks can
be green while this phase remains incomplete. They do not prove that a
non-technical user can install and launch 900CRM from a release artifact.

### Phase 7 - Separate MCP Server Package

Status: `Currently accepted` for local stdio scope; `Deferred` for future
network MCP server/package scope.

Current evidence:

- `docs/MCP_READINESS.md` now separates the current accepted local stdio
  checklist from the deferred future MCP checklist.
- The current accepted checklist is complete for an optional local `crm-mcp`
  package with deterministic metadata probes, a disabled-by-default runtime
  guard/config/status model, a config-gated local stdio loop, SDK-routed read
  tools, and the reviewed `create_activity_draft` pending-action flow.
- `docs/MCP_READINESS.md` explicitly states that the desktop app and `crm-core`
  do not start an MCP server, bind a localhost listener, expose prompt/resource
  surfaces, or manage MCP tokens/secrets.
- `README.md` states that MCP support is optional, local stdio only for the
  accepted scope, and not a network server, token surface, AI agent, or direct
  write runtime.

Remaining/deferred if Phase 7 is interpreted as a separate future MCP server
package:

- Network listener binding and exact localhost validation at bind time.
- Explicit server process enablement UX and operational docs.
- Authentication token/client secret design, storage, rotation, revocation, and
  auditability.
- Prompt and resource surface design, implementation, and tests.
- Broader write modes or execution paths beyond the reviewed
  `create_activity_draft` flow.
- Packaging, release, and installation proof for the separate MCP package.

The current accepted Phase 7 conclusion is therefore narrow: the local stdio
MCP boundary is accepted; a future network server package is not complete.

## Primary Alpha Gap

The remaining work is to verify the exact packages intended for distribution.
Build from the intended ref, check the downloaded artifacts and test installation
and launch on each target platform. The older draft predates the Ubuntu 22.04
build environment. See [Release Readiness](RELEASE.md) for the checks and the
separate macOS signing and notarization requirements.

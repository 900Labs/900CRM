# Release Readiness

Date: 2026-06-24
Last updated 2026-12-31

This document records the current release status for 900CRM and the manual
checks required before publishing a public release. For a phase-by-phase
current-vs-remaining assessment, see
[Alpha Release Readiness Audit](ALPHA_READINESS.md).

## Current Status

Feature development is frozen for the unsigned Windows and Linux candidate
at version `0.10.0`, schema 18. Use the [candidate record](ACCEPTANCE.md#unsigned-0100-candidate)
to identify the build at `abea3d36`. Retire the earlier December 29 and
December 30 packages. The first used zbus 6.9.0 before the fix for
[RUSTSEC-2026-0740](https://github.com/RustSec/advisory-db/blob/main/crates/zbus/RUSTSEC-2026-0740.md).
The second predates the activity deletion and dependency changes.
The first December 31 build, `cbab2170`, also predates the Contacts table fix.
The filenames and app version have stayed the same. Verify the SHA-256
against the current record before installing.

The candidate is for testing only. The signed updater remains off.
The 900 Labs name in installer metadata does not establish a verified publisher.
Both [cold starts](ACCEPTANCE.md#cold-starts-on-december-31) displayed the
window, but five latency targets still need physical measurements.
[Deleting one scheduled task](ACCEPTANCE.md#installed-checks-on-december-31)
passed on installed Windows and Debian.
Before distribution, verify [screen reader output by package](ACCEPTANCE.md#screen-reader-checks-on-december-31),
complete the
[device and account checks](ACCEPTANCE.md#still-needed) and repeat the
[dependency review](ACCEPTANCE.md#source-review-on-2026-12-31).

A draft GitHub prerelease `v0.9.0` now holds unsigned Windows and Linux
packages from [run 31685003675](https://github.com/900Labs/900CRM/actions/runs/31685003675)
at `0378b0b5`. Those Linux builds require **glibc 2.39+** (Ubuntu 24.04 /
Debian 13). Even with glibc 2.39 on Ubuntu 24.04, both old binaries stop
before the first window at a notification configuration error. The
[launch correction](https://github.com/900Labs/900CRM/commit/c85c1f0)
postdates the draft. Do not distribute those files or use them to create
a test workspace.

Check which WebKitGTK version each package actually loads. On Ubuntu
24.04 the Debian package used the system library and passed the sidebar
role check. The extracted AppImage used its bundled library and reported
links as forms. Upgrading the host alone leaves this risk open.

The current workflow links new Linux builds in an `ubuntu:22.04`
container with glibc 2.35 and WebKitGTK 4.1. Verify installation and launch
on Ubuntu 22.04 and Debian 12 before claiming support for those targets.
Windows and Linux are the 1.0 targets. macOS distribution is deferred.
The [signed release procedure](SIGNED_RELEASES.md) covers profile setup, exact
artifact verification, upgrade tests and manual publication.

### Linux compatibility

The December 14 packages are historical test builds of 0.9.0. Keep them
separate from any 0.10.0 candidate. They used the default build with the
manual updater off. That Debian executable required glibc 2.34. See the
[platform results](ACCEPTANCE.md#evidence-status-on-2026-12-14) for the
package hashes and remaining device checks.

Earlier local x86-64 candidates with the manual updater enabled reached the
Dashboard and Settings on Ubuntu 22.04 and Debian 12 under emulation.
All four tests ran offline and passed the schema 16 database integrity check.
Both executables required glibc 2.34.
The tests installed the Debian package with apt and ran the extracted
AppImage through `AppRun`. The current build also passed direct FUSE
startup in two virtual machines. Repeat [Debian startup and shutdown](ACCEPTANCE.md#debian-12-observations-to-reproduce)
on physical hardware before sign-off.
The earlier GitHub draft still requires glibc 2.39.

On minimal Linux desktops, check the language names in **Settings → Appearance**.
If Hindi or Bengali appears as boxes, install fonts with Devanagari and Bengali
coverage. On Debian 12, `fonts-noto-core` restored both labels in the same AppImage.

The manual workflow uses the [Ubuntu builder](../scripts/ci/linux-candidate-build.sh)
to produce both x86-64 packages. The [runtime check](../scripts/ci/linux-candidate-smoke.sh)
runs each format in a separate Ubuntu 22.04 and Debian 12 container before
uploading Linux artifacts. To repeat the checks with Docker, put one of each
package under `dist/linux-candidates` and run the following from the repository root.

```sh
set -e
expected_schema=$(node scripts/ci/schema-version.mjs)
for image in ubuntu:22.04 debian:12; do
  for format in deb appimage; do
    docker run --rm --init --platform linux/amd64 \
      -v "$PWD/dist/linux-candidates:/artifacts:ro" \
      -v "$PWD/scripts/ci/linux-candidate-smoke.sh:/smoke.sh:ro" \
      "$image" bash /smoke.sh "$format" /artifacts "$expected_schema"
  done
done
```

The check records the SHA-256, inspects the packaged executable's glibc
requirement, and starts the desktop as an unprivileged user under Xvfb.
The window can appear during migration. The check waits up to 80 seconds
for a visible window and the schema expected by the candidate. It then checks rendering, database
integrity, foreign keys and empty contact, deal, activity, history and quote tables.
Read the expected schema from the same commit that produced the package.
The smoke job, screenshot fixture and browser shim use [one reader](../scripts/ci/schema-version.mjs)
for `CURRENT_SCHEMA_VERSION` in [the database migrations](../crates/crm-core/src/storage/db.rs).
CI pins both runtime images by digest in [the packaging workflow](../.github/workflows/release.yml).
For visual review, mount an output directory at `/evidence` and set
`SMOKE_SCREENSHOT` to an absolute PNG path there. Inspect the Day view
and test the [501-deal board](PIPELINE_LOAD.md) separately.

The Debian check installs the package and verifies shared libraries before
installing the graphical test tools. The AppImage check installs host GTK
and WebKitGTK and runs the extracted `AppRun`. Test normal AppImage launch
through FUSE on a desktop as a separate step. On an emulated host the
static AppImage runtime can fail with `Exec format error` even when
the packaged app runs. For extraction on such a host, use a test image with
`qemu-x86_64-static` on PATH and pass `-e SMOKE_APPIMAGE_QEMU=1` to
Docker. This option only affects extraction. Keep the default on native x86-64
runners and record the extraction method in the results.

For just the Rust core tests on Ubuntu 22.04, run this Docker helper.

```
bash scripts/ci/linux-ubuntu-22.04-verify.sh
```

Both CI and release packaging use the [audit action](../.github/actions/audit-dependencies/action.yml).
It runs `npm audit --omit=dev` for production dependencies, then
`npm audit --include=dev --audit-level=critical` for the whole npm tree.
It also runs RustSec checks on the workspace and updater verifier lockfiles.
Review lower-severity development findings and Rust warnings separately. CI checks
the Rust 1.89 minimum on Windows, Linux and macOS and also checks stable Rust
on Ubuntu. The Linux container verifies its Rust installer before running it.

CI verifies source and a debug Debian package. Manual release packaging now has an automated Ubuntu preflight gate
before any platform packaging starts:

- it runs on `ubuntu-24.04`;
- it verifies sample release manifest generation, the public-release guardrail
  scan, frontend linting, language keys and placeholders, type checks, unit tests, production build, and browser
  smoke tests;
- it verifies Rust formatting, Clippy, workspace checks, and workspace tests;
- package generation does not start unless that preflight passes;
- normal CI still does not build or publish release installers.

The [manual workflow](../.github/workflows/release.yml) defaults to unsigned
candidates. On a matching tag it can sign Windows installers, generate detached
signatures for Windows and Linux and prepare a verified update feed. A separate
opt-in creates a new GitHub Release draft for manual review.

Follow the [platform artifact check](#downloaded-artifact-verification)
for each packaging run. Signed runs also produce a [separate download](SIGNED_RELEASES.md#verify-the-download)
with the complete update feed and signatures.

The current repository can be built and tested locally by contributors, but the
presence of source code, CI checks, or Tauri configuration is not a release
artifact.

### macOS maintainer checks for later distribution

These checks are optional for Windows and Linux development. Apple signing and
notarization apply only when offering a macOS installer.

Local macOS package smoke evidence from 2026-06-27 is recorded in
[Sprint 096](sprint_096_macos_package_smoke_evidence_2026-06-27.md). That run
passed `npm run release:preflight:local`, built the optimized macOS release
binary, created `target/release/bundle/macos/900CRM.app`, and launched the
release binary briefly with disposable app data. DMG finalization did not
complete: one attempt hit the sprint cap, one retry failed in the generated
`bundle_dmg.sh`, and a control-tower rerun stalled in `osascript` while
customizing the temporary mounted image. It did not produce
`target/release/bundle/dmg/900CRM_1.0.0_aarch64.dmg`, did not generate package
metadata for a final DMG, and does not prove Windows, Linux, downloaded
workflow artifacts, GitHub Release, signing, notarization, or end-user
installability.

Maintainers can now produce a local headless macOS DMG with
`npm run release:macos:dmg:headless`. The helper builds the Tauri `.app`
bundle with app-only bundling, stages `900CRM.app` plus an `Applications`
symlink, creates a compressed DMG with `hdiutil create -srcfolder`, and verifies
the image with `hdiutil verify`. It intentionally avoids the generated
Finder/AppleScript DMG customization path that blocked Sprint 096. This helper
is local package evidence only: the output is unsigned, unnotarized, not a
manual workflow artifact, not Windows or Linux proof, not GitHub Release proof,
not end-user installability proof, and not alpha release completion.

Maintainers can also run `npm run release:macos:smoke:local` for a fuller local
macOS package smoke baseline. That command uses the headless DMG helper,
verifies the DMG with `hdiutil verify`, copies the DMG into an ignored local
artifact layout under `dist/local-macos-package-smoke/`, generates macOS-only
checksums, release metadata, and SBOM output, runs the release artifact verifier
with `--platforms macos`, and mounts the DMG to confirm `900CRM.app` and the
`Applications` symlink are present. It is still local unsigned and unnotarized
maintainer evidence only; it does not replace workflow artifacts, platform
installer smoke, signing, notarization, downloaded artifact verification for
real workflow output, GitHub Release proof, or alpha release completion.

## Verification Checklist

Run preflight from a clean checkout before tagging. Before publishing, complete
the target-platform tests on the exact files in the release draft.

- [ ] Confirm CI passed on the intended revision.
- [ ] Confirm the repository contains no local machine paths, private hostnames,
  secrets, tokens, or real customer data in source, docs, scripts, samples, or
  packaged assets.
- [ ] Run `npm ci` and `cargo fetch --locked --manifest-path scripts/updater-verify/Cargo.toml` to cache the signing test dependencies.
- [ ] Stop any existing preview or development server on port 1420 and run
  `npm run release:preflight:local` before dispatching the packaging workflow.
  The tests use disposable keys and sample files. Verify the resulting
  installers separately on each target platform.
- [ ] Run `npm run release:notes:sample`.
- [ ] Run `npm run release:manifest:sample`.
- [ ] Run `npm run release:artifacts:verify:sample` to exercise the downloaded
  artifact verifier with deterministic synthetic artifacts.
- [ ] Check the [per-platform packages and metadata](#downloaded-artifact-verification)
  after each workflow run.
- [ ] Run `npm run check:release-guardrails`.
- [ ] Confirm `npm run lint` reports zero errors and zero warnings.
- [ ] Run `node scripts/locale-review.mjs` and complete the [language review](LOCALIZATION.md).
- [ ] Run `npm run check`.
- [ ] Run `npm run test`.
- [ ] Run `npm run build`.
- [ ] Run `npm run test:e2e`.
- [ ] Run the [compiled Chromium and WebKit checks](ACCEPTANCE.md#repeat-the-source-checks) on port 1421 before testing the installers.
- [ ] Run `cargo fmt --all -- --check`.
- [ ] Run `cargo clippy --locked --workspace -- -D warnings`.
- [ ] Run `cargo check --locked --workspace`.
- [ ] Run `cargo test --locked --workspace`.
- [ ] Manually smoke test the desktop app on every target platform that will
  receive an installer.
- [ ] Refresh the application icons before publishing. The sidebar, About panel
  and favicon use the [same SVG](../apps/desktop/src-tauri/icons/app-icon.svg).
  From the repository root, regenerate the PNG, ICNS, ICO, Android and iOS assets with
  `node_modules/.bin/tauri icon apps/desktop/src-tauri/icons/app-icon.svg --output apps/desktop/src-tauri/icons`.
  If only the ICNS bytes differ, compare the image payloads by type. The generator can reorder them.
- [ ] Verify the [15 signed assets](SIGNED_RELEASES.md#verify-the-download).
      Record the Windows publisher and timestamp, Linux signatures, native
      installations, backup recovery and a successful upgrade on each format.
- [ ] Manually import the synthetic CSV samples under `samples/` for contacts
  and organizations.
- [ ] Manually create, edit, search, export, back up, validate, and restore a
  small local dataset.
- [ ] With synthetic data on Windows and Linux, print a multipage quote and save a PDF. Verify customer details, line counts and totals.
- [ ] Test app lock with the platform credential store. Restart an encrypted workspace, check failed and successful unlocks, then restore a separately encrypted backup. Verify the original workspace passphrase still works.
- [ ] Transfer a copy by USB, resolve a conflict and preview the same file again. Verify the second preview adds no duplicates.
- [ ] Confirm the privacy, import/export, backup/restore, MCP readiness, README,
  and changelog docs still describe only implemented behavior.
- [ ] Confirm the release notes list known gaps and deferred systems clearly.


### Public Release Guardrail Scan

`npm run check:release-guardrails` scans tracked and non-ignored new text files.
It also checks the index when working edits or deletions differ from staged content. It catches high-confidence local-machine path leaks,
private/internal host URLs, and literal credential patterns before a release or
PR is accepted. The scan intentionally does not treat ordinary variable names
such as `token`, placeholder values, empty passwords, or generic `/tmp/...` test
paths as release blockers.

This automated check is a guardrail, not a substitute for manual review.
Maintainers must still confirm that samples, screenshots, docs, and packaged
assets do not contain real customer data or other sensitive material that a
pattern scan cannot reliably identify.

## Release Artifacts and Metadata

The Windows and Linux download includes both Windows installers, the Debian
package and AppImage, four detached signatures, one update feed and two sets
of checksums, release metadata and SPDX inventories. Include release notes,
known limitations and any required licenses. Preserve evidence of signing and
testing separately. A macOS disk image belongs to a later release.

## Manual Packaging Workflow

Leave `signed_release` and `publish_github_release` off for unsigned candidates.
The workflow first verifies `release_version` against the source manifests.
After preflight, each platform uploads packages and metadata. Linux runs both
formats on both target distributions. The optional `release_title` overrides
the generated title.

For a signed run, follow [Signed releases](SIGNED_RELEASES.md). Select
`signed_release` and provide the matching `release_tag`. To create a new draft,
also select `publish_github_release`. The workflow never overwrites existing
assets or publishes a draft. The older unsigned draft predates these checks.

The release-note and manifest scripts are also locally runnable for validation:

```bash
cargo fetch --locked --manifest-path scripts/updater-verify/Cargo.toml
node --test scripts/release-artifacts.test.mjs scripts/release-updater.test.mjs scripts/release-signed.test.mjs scripts/verify-public-release-guardrails.test.mjs
npm run release:preflight:local
npm run release:macos:dmg:headless
npm run release:macos:smoke:local
npm run release:notes:sample
node scripts/generate-release-notes.mjs --help
npm run release:manifest:sample
node scripts/generate-release-manifest.mjs --help
npm run release:artifacts:verify:sample
npm run release:artifacts:verify -- --artifact-root release-download --release-version "$VERSION" --platforms windows,linux
node scripts/verify-release-artifacts.mjs --help
```

`npm run release:preflight:local` is the maintainer-run local equivalent of the
manual release workflow's source preflight. It runs the sample release notes,
sample release manifest, deterministic sample downloaded-artifact verification,
public release guardrail scan, frontend lint, language keys and placeholders,
frontend type check, frontend
tests, frontend build, browser checks with and without the updater, Rust formatting, Rust Clippy, Rust
workspace check, and Rust workspace test commands in sequence, failing on the
first failed command with the step label. It intentionally does not install
Ubuntu system dependencies, install Playwright browsers, run package matrix
jobs, generate installers, sign release packages, notarize, tag, upload artifacts, or publish a
GitHub Release. If Playwright browsers or platform prerequisites are missing
locally, the browser smoke step fails and maintainers should record that failure
honestly rather than treating the local preflight as release proof.

`npm run release:macos:dmg:headless` is a macOS-only maintainer helper for the
Sprint 096 DMG blocker. It builds or reuses
`target/release/bundle/macos/900CRM.app`, creates an ignored output such as
`target/release/bundle/dmg/900CRM_1.0.0_aarch64.headless.dmg`, verifies that
DMG with `hdiutil verify`, and prints its size and SHA-256. It does not invoke
the normal Tauri DMG Finder/AppleScript customization flow, generate release
metadata, sign, notarize, tag, upload artifacts, publish a GitHub Release, or
prove Windows/Linux installability.

`npm run release:macos:smoke:local` is a macOS-only maintainer wrapper around
the headless DMG helper plus the existing release metadata and artifact
verification scripts. It writes generated evidence under ignored `dist/` and
`target/` directories, verifies only `macos` metadata with the artifact
verifier, and performs a mounted-DMG layout smoke for `900CRM.app` and the
`Applications` symlink. It should be treated as repeatable local smoke evidence,
not as release workflow proof or end-user distribution readiness.

### Hosted Windows acceptance

Use the [Windows desktop workflow](../.github/workflows/windows-acceptance.yml)
with an unsigned [packaging run](../.github/workflows/release.yml) from the
same branch. For manual dispatch, the acceptance workflow must already be
on the default branch. Select the candidate branch and enter the numeric
packaging run ID. Keep signing and publication off for this exercise.

The workflow checks the source revision, hashes, package inventory and
metadata before launching either installer. Only test harness and documentation
changes may separate the application commit from the acceptance commit.
Each installer and scenario gets a clean Windows Server desktop. The runner
installs the package and uses a digest-pinned portable copy of gsudo to
run the app and UI driver at medium integrity under the same Windows account.
Playwright connects to the installed WebView2 instance over loopback.
Keep the runner image, application version and WebView2 version with the results.
The [installer test](../scripts/ci/windows-installer.ps1) installs and
removes the application. It must run on disposable hosted runners.

The [drafts scenario](../scripts/ci/windows-drafts.mjs) also creates
three monthly tasks linked to a deal. It cancels the first deletion,
confirms deletion of February only and restarts the installed application.
The two remaining tasks must keep their IDs, dates, status and deal links.

Use the log and the baseline hash in the upgrade result to distinguish
the original 0.9.0 installer from a rebuild of the tagged source. A rebuild
uses a workspace created by the original schema 10 core. This separates
installer replacement and migration from startup of the older UI. Testing
the exact historical distribution requires the original installer bytes.

The jobs use synthetic records. Passing jobs save a small JSON result.
Each print job also saves eight PDFs. Inspect a short and a 100-line quote
in English light mode and Arabic dark mode with background printing both on
and off. Check margins on every page, row order, totals, terms and the absence
of private deal notes. Download those files before the
seven-day retention period expires. Keep credentials, databases and full
installer transcripts out of public artifacts. Follow the
[device checklist](ACCEPTANCE.md#still-needed) for Windows 10, hardware
and operating system dialogs that hosted automation cannot confirm.

### Downloaded Artifact Verification

Extract the two platform package archives and two metadata archives into
separate folders under an empty `release-download/`. Set `VERSION` to the
release version without its leading `v`, such as `VERSION=0.10.0`.
Keep the combined signed artifact in its own directory. It repeats these
filenames and requires the [signed download check](SIGNED_RELEASES.md#verify-the-download).

```bash
npm run release:artifacts:verify -- --artifact-root release-download --release-version "$VERSION" --platforms windows,linux
```

New checksum files use bare asset names, so `sha256sum -c` works from a folder
with the corresponding downloaded files. Duplicate filenames are rejected.
The standalone verifier also reads older nested checksum paths. The publication
workflow requires the new flat format.

The platform flag excludes macOS metadata, which the verifier expects by default.
It checks that each platform has release metadata, SHA-256 checksums, and an
SPDX 2.3 SBOM; that metadata uses schema version 1 and the requested release
version; that metadata artifacts have `fileName`, `relativePath`, `kind`,
`sizeBytes`, and 64-character SHA-256 values; that package files under the
download root match the metadata size and SHA-256; that checksum entries match
metadata exactly; that SBOM JSON has non-empty packages; and that workflow
package kinds are present for Windows (`.msi` and NSIS/`.exe`) and Linux
(`.deb` and `.AppImage`). macOS (`.dmg`) verification applies only once macOS
builds are re-enabled with signing/notarization.

`npm run release:artifacts:verify:sample` creates a deterministic synthetic
downloaded-artifact tree under ignored `dist/release-artifact-verifier-sample/`
and verifies it. This sample command is a local script test, not release
artifact evidence.

If real release artifacts are not present and `--sample` is not used, the script
fails with a message naming the missing artifact directory or expected package
suffixes.

## Alpha Readiness Audit

The current alpha-readiness evidence is tracked in
[Alpha Release Readiness Audit](ALPHA_READINESS.md). That audit treats source
feature readiness and release distribution proof separately: Phases 0-5 are
materially complete for the current accepted source scope, Phase 6 remains
incomplete until packaged installer and release evidence exists, and Phase 7 is
complete only for the accepted local stdio MCP scope while future network MCP
server work remains deferred.

## Distribution status

The release scripts have local tests with disposable keys and synthetic files.
Production signatures, public installer delivery and an upgrade from an earlier
signed release still need verification. macOS notarization, automatic updates,
release telemetry and crash reporting remain outside this workflow.

## Sample Data

The repository includes small synthetic CSV samples for manual import smoke
testing:

- `samples/contacts.csv`
- `samples/organizations.csv`

The sample rows are fake, culturally neutral, and not intended to represent real
people or organizations. They use the current documented CSV fields in
[Import and Export](IMPORT_EXPORT.md).

# Release Roadmap

Last updated 2026-12-31

Features are frozen for the unsigned `0.10.0` release candidate. The existing Windows and Linux draft still contains `0.9.0`.

Use the [December 31 installers](ACCEPTANCE.md#verified-installer-hashes) for testing only.

The speed/UX/older-machine plan lives in [PRODUCT_ROADMAP.md](PRODUCT_ROADMAP.md).
This file stays the v1.0 release and signing checklist.

This document is the single source of truth for what remains before 900CRM
ships a real, distributable release. It replaces ad-hoc checklist notes and
is kept in sync with the current codebase state.

---

## Current State

900CRM is a **public, source-evaluable alpha**. Contributors can clone, build,
test, and run the app from source. [CI](../.github/workflows/ci.yml) runs
Rust checks and tests on Ubuntu, Windows and macOS. The Linux smoke job
builds a debug `.deb`.

Use the [candidate record](ACCEPTANCE.md#unsigned-0100-candidate) for the exact revision and test scope.
The [installed task deletion tests](ACCEPTANCE.md#installed-checks-on-december-31)
passed. Both [cold launches](ACCEPTANCE.md#cold-starts-on-december-31)
displayed the populated workspace. Five guest timings still exceeded their
targets. Recheck the [dependency warnings](ACCEPTANCE.md#source-review-on-2026-12-31).
Keep Windows 10, original Windows draft upgrades,
[Debian shutdown](ACCEPTANCE.md#debian-12-observations-to-reproduce), [Linux screen reader output by package](ACCEPTANCE.md#screen-reader-checks-on-december-31),
[provider and phone tests](ACCEPTANCE.md#slice-8-checks) and
[physical performance checks](PIPELINE_LOAD.md) open until verified on the candidate.

---

## v1.0 Release Criteria

Version 1.0 targets **Windows and Linux**. macOS remains a source and CI
target. This checklist defers the Developer ID signing and notarization work in
[issue #134](https://github.com/900Labs/900CRM/issues/134) until macOS distribution.

### Blockers for 1.0

- [ ] **Physical acceptance.** Complete [Windows and Linux device checks](ACCEPTANCE.md#still-needed)
      on the final candidate, including the 4 GB HDD performance run. Test
      [provider access, Pocket and Linux keyring continuity](ACCEPTANCE.md#slice-8-checks).
      Hosted runs and emulation provide development evidence.

- [ ] **Windows publisher verification.** Confirm Windows identifies **900 Labs**
      as the verified publisher of both the MSI and NSIS installers. Check each
      [signature and timestamp](SIGNED_RELEASES.md#native-checks). A valid certificate can still show a
      [SmartScreen reputation prompt](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation).
- [ ] **Signed Linux downloads.** Verify the detached signatures for the
      Debian package and AppImage against the public key in source. Launch
      each format on Ubuntu 22.04 and Debian 12, including normal AppImage mounting.
- [ ] **Installation and recovery.** Run the [native checks](SIGNED_RELEASES.md#native-checks)
      on Windows 10 and the Linux support floor using the exact candidate bytes.
      Preserve evidence of backup, upgrade and restore with synthetic records.
- [ ] **Manual updates.** Verify a full in-app upgrade from an earlier signed
      version on all four formats. Check that the installer keeps the same format
      and that users can cancel before installation.
- [ ] **Public distribution.** Publish the verified Windows and Linux downloads
      and `latest.json` through GitHub Releases. Confirm a fresh machine can
      install them and an earlier signed installation can discover the newer
      version through the public feed.

Two signed pre-1.0 versions let maintainers test an actual upgrade before
tagging `v1.0.0`.

### Strongly Recommended (before promoting beyond alpha)

- [x] **Restore recovery, TS/Svelte ESLint and bounded list queries.**
      Deals and activities use SQL `LIMIT` and `OFFSET` on windowed requests.
      See the [product roadmap](PRODUCT_ROADMAP.md) for large-list follow-up.
- [ ] **Currency precision.** Move deal values from `f64` to integer minor units.
- [ ] **Exercise the new desktop workflows on Windows and Linux.** Verify [workspace protection](WORKSPACE_PROTECTION.md), backup recovery, [folder transfer](FOLDER_MERGE.md) and [printing](SELLER_WORKFLOWS.md#prepare-a-quote) on both systems.
- [ ] **Translations reviewed by native speakers.** All 10 locales now have
      100% key parity. The non-English translations are machine-assisted
      and need [human review](LOCALIZATION.md) before release.
- [ ] **Product-depth pass.** See `docs/PRODUCT_REVIEW_AND_BENCHMARK.md` for
      the competitive gap analysis and recommended depth sprints.
- [x] **Replace provisional app icon** with the [900 Labs 9-mark](../apps/desktop/src-tauri/icons/app-icon.svg) across the sidebar, About, favicon and platform icons.

### Nice to Have (post-v1.0)

- [ ] **macOS distribution** after Apple Developer ID signing, notarization and native installation tests.
- [ ] **Automatic background updates** after user-initiated updates are available.
- [ ] **Automatic multi-device sync** if needed beyond manual folder merge.
- [ ] **Plugin system** (v2.0 roadmap item).

---

## Release Process (when criteria are met)

1. Check the [release requirements](RELEASE.md) and pass CI on the intended revision.
2. Follow the [signed release procedure](SIGNED_RELEASES.md) for a new matching tag.
3. Download and recheck all 15 assets from the draft. Test the exact installers on each target.
4. Publish the verified draft manually. Confirm the latest release URL and the user-initiated upgrade on each format.
5. Keep the 1.0 gate open until the checklist above has supporting evidence.

---

## Translations Note

All 10 supported languages (en, fr, es, ar, sw, pt, vi, ha, bn, hi) now have
100% translation-key parity. The non-English translations were produced with
machine assistance and need review by native speakers. To contribute a
correction, see the [Translation Guide](../CONTRIBUTING.md#translation-guide).

---

## Updater Signing Keys

The [desktop configuration](../apps/desktop/src-tauri/tauri.conf.json) contains
the public verification key. The matching private key and password must be
backed up outside the repository. Supply them as GitHub Actions secrets
`TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
The signing job verifies the resulting files against the pinned public key.
Losing access to the matching key can require a manual reinstall for existing users.

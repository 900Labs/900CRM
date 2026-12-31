# Signed Windows and Linux releases

The [1.0 checklist](ROADMAP.md) covers Windows and Linux. macOS packaging will
follow separately. The existing unsigned `v0.9.0` draft has no updater feed.
Leave that tag and its assets intact.

## Choose a run

Use **Actions → Manual Release Packaging → Run workflow**. The workflow never
publishes a draft automatically.

| Goal | Source | `signed_release` | `publish_github_release` | Result |
|---|---|---|---|---|
| Check packaging | Branch or tag | Off | Off | Unsigned test installers and metadata |
| Rehearse signing | Matching tag | On | Off | Separate verified 15-file download |
| Prepare distribution | Matching tag | On | On | Verified download and a new release draft |

The workflow rejects draft requests with signing off. Every run checks
`release_version` against the source manifests. For signing, select an existing
tag such as `vX.Y.Z`, set `release_tag` to that exact tag and enter `X.Y.Z`
as the version. The tag must point to the triggering commit and checkout.
Use a fresh version and tag for changed bytes. The workflow refuses to replace
an existing release.

## Configure signing once

Windows must identify **900 Labs** as the verified publisher of both installers.
The [Windows package configuration](../apps/desktop/src-tauri/tauri.windows.conf.json)
sets the installer label. Only a trusted signature can establish that identity.
Confirm the exact name the issuer can validate before purchasing a signing plan.
Keep the release on hold if the certificate would name an individual or another
organization. The current workflow uses Microsoft Artifact Signing.

1. Set up a [Microsoft Artifact Signing](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart)
   account with a validated **Public Trust** certificate profile. Record the
   actual certificate subject, including the full distinguished name as Windows
   displays it. The [Windows script](../scripts/ci/windows-signed-build.ps1)
   checks that full subject, the certificate's simple name (`900 Labs`),
   signature validity and timestamp on both installers.
2. In GitHub **Settings → Environments**, configure `release-signing` with
   deployment rules restricted to reviewed release tags. Configure
   [Azure federated login](https://github.com/Azure/login#login-with-openid-connect-oidc-recommended)
   for that repository and environment. Grant the identity the certificate
   profile signer role at the profile scope. Use the same tenant, subscription
   and regional endpoint as the signing account.
3. Add the environment variables below in GitHub. Put the matching Tauri
   signing key and password in Actions secrets. Retain independent secure
   backups. Only the detached signing step receives those two values.
   The workflow never needs a Windows certificate file or Apple credentials.

| GitHub setting | Names |
|---|---|
| Federated login variables | `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID` |
| Windows profile variables | `WINDOWS_SIGNING_ENDPOINT`, `WINDOWS_SIGNING_ACCOUNT`, `WINDOWS_SIGNING_PROFILE`, `WINDOWS_PUBLISHER_SUBJECT` |
| Actions secrets | `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` |

The [Windows signing command](https://v2.tauri.app/distribute/sign/windows/#custom-sign-command)
runs during packaging, before checksums. The Linux container builds and tests
the Debian package and AppImage without access to the updater key. A separate
job signs the exact four final files with the Tauri CLI. Linux uses detached
Minisign signatures. This workflow does not operate a signed APT repository.

## Verify the download

Download and extract the **900crm-X.Y.Z-signed** artifact alone into an empty
`release-signed` directory, or put exactly the 15 draft assets in that directory.
Use a checkout of the intended release tag with Node.js and stable Rust. Run
from the repository root in Bash.

```bash
export RELEASE_TAG="$(git describe --tags --exact-match HEAD)"
export RELEASE_VERSION="${RELEASE_TAG#v}"
export RELEASE_SHA="$(git rev-parse HEAD)"
cargo fetch --locked --manifest-path scripts/updater-verify/Cargo.toml
node scripts/release-signed.mjs verify release-signed
```

The check requires four installers, four matching `.sig` files, two checksum
lists, two release metadata files, two SPDX inventories and one `latest.json`.
It verifies the tag, source commit, version, sizes, digests and each installer
signature against the [pinned public key](../apps/desktop/src-tauri/tauri.conf.json).
It recomputes the [static feed](https://v2.tauri.app/plugin/updater/#static-json-file)
and checks its contents, including the exact versioned GitHub download URLs.
The feed maps each x86-64 installation to its own package format.

| Installed format | Feed key |
|---|---|
| Windows MSI | `windows-x86_64-msi` |
| Windows NSIS | `windows-x86_64-nsis` |
| Linux Debian | `linux-x86_64-deb` |
| Linux AppImage | `linux-x86_64-appimage` |

Also check Windows publisher trust on a Windows machine. Keep the release in
draft if any validation fails. A successful local rehearsal with test keys
only demonstrates the tooling.

## Native checks

Use disposable records. Record the tag, commit, file digest, OS version,
installer format, source and destination app versions, and outcome for each run.

1. On Windows 10 x64, install the MSI and NSIS packages separately. Confirm
   Windows shows **900 Labs** as the verified publisher for each. Check the
   timestamp, launch as a standard user and record any SmartScreen prompt.
   Do not instruct users to bypass warnings. If testing an upgrade from an
   older NSIS build labeled `900labs`, check that a custom installation path
   is preserved and that only one installation remains.
2. On Ubuntu 22.04 and Debian 12 x86-64, install the Debian package through the
   system installer. Separately run the AppImage as a normal user through FUSE
   from a writable location. An extracted AppImage test leaves this step open.
   Check [font coverage](RELEASE.md#linux-compatibility) in Settings.
3. Import the [sample contacts](../samples/contacts.csv), link a deal and
   follow-up, and make and validate a local backup. Check [board performance](PIPELINE_LOAD.md).
   Record the initial counts and one known record for comparison.
4. Sign off on the exact draft assets before publishing. A draft or prerelease
   alone does not establish a working public `releases/latest/download/latest.json`.
   Confirm the intended public release is marked latest and the downloadable
   files match the verified set.
5. On each earlier signed installation, choose **Settings → Appearance → About →
   Check for updates**. Test offline failure, cancel before installing, then
   retry. Select **Download update**. Confirm that verification completes and
   no installation starts until **Install and restart**. On Debian, test the
   regular user's authorization prompt. If unavailable, use the verified
   newer `.deb` with the system installer and record the in-app check as failed.
6. Confirm the app reopens. If Linux closes without restarting, record a
   failed relaunch and open 900CRM manually. The retry button is available
   only when the running app receives a restart error. Check the installed
   version, package format and sample records. Validate the backup and test
   restore in a disposable workspace. Repeat the check on the current version
   and confirm no update is offered. Record failures before promoting to 1.0.

A canceled download can finish in the background. The app discards its result.
There is no scheduled check, silent install or automatic data rollback.

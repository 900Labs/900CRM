# Security Policy

## Supported Versions

900CRM follows a **latest-stable** support policy. Security fixes are applied to the most recent release. We encourage all users to run the latest version.

| Version | Supported |
|---|---|
| Latest stable release | Yes — security fixes applied promptly |
| Previous minor version (x.N-1.x) | Best-effort for 6 months after new minor release |
| Previous major version | Best-effort for 6 months after new major release |
| Alpha / pre-release builds | No — not intended for production use |

---

## Reporting a Vulnerability

**Please do NOT report security vulnerabilities through GitHub Issues.** Issues are public, and disclosing a vulnerability before it is fixed could put users at risk.

### How to Report

Send an email to:

**security@900labs.com**

Use the subject line: `[900CRM Security] Brief description`

If possible, encrypt your message using our PGP key (available at [https://900labs.com/security.asc](https://900labs.com/security.asc)).

### What to Include

Please provide as much of the following as you can:

- A description of the vulnerability and its potential impact
- The component or file(s) affected (e.g., "CSV import in `src-tauri/src/commands/import_export.rs`")
- Steps to reproduce the issue
- A proof-of-concept or sample data (if applicable — remove any sensitive personal data)
- Your name or alias, if you would like to be credited in the security advisory (optional)

You do not need a complete exploit or a proposed fix. A clear description of the problem is enough to start.

### Response Timeline

| Timeframe | What happens |
|---|---|
| **Within 3 business days** | We acknowledge receipt of your report |
| **Within 10 business days** | We assess severity, reproduce the issue, and provide an initial response with our planned timeline |
| **Within 45 days** | For most vulnerabilities, we aim to release a patch and publish a security advisory |
| **Coordinated disclosure** | We work with you on the disclosure timeline. We ask that you do not publish details until a fix is released |

We follow a **coordinated disclosure** model. We will publish a public security advisory for all confirmed vulnerabilities once a fix is available.

### Credit

We will credit researchers who report valid security vulnerabilities in the security advisory, unless you prefer to remain anonymous. We are grateful for the work of security researchers.

---

## Security Design Principles

Understanding 900CRM's security model helps clarify what kinds of issues are in scope.

### Offline By Default, With Named Optional Network Paths

Normal CRM use — contacts, pipeline, activities, search, import/export, backup —
makes **no outbound network requests**. There is no telemetry, no licence
verification, no analytics, and no cloud sync.

The following actions can use the network.

- **Updater plugin** — configured to check
  `https://github.com/900Labs/900CRM/releases/latest/download/latest.json`.
  The [signed configuration](apps/desktop/src-tauri/tauri.signed.conf.json)
  grants the local main window on Windows and Linux permission to check,
  download, install and restart. These actions require user input. Ordinary
  builds omit these permissions and the control. No startup poll runs.
  The updater verifies downloaded bytes against the public key in the app.
- **Email reachability test** — if the user enables optional email settings and
  clicks Test Connection, the app may perform DNS and TCP connect to the
  host/port they entered. The test does not log in and does not send mail.
  The backend checks the saved opt-in before lookup, allows SMTP ports 25,
  465 and 587 and IMAP ports 143 and 993, and rejects a DNS result when
  any returned address fails the public-address checks.
- [Mailbox actions](docs/SLICE_8.md) require saved opt-in, a matching endpoint
  and a per-request login. IMAP reads up to five Inbox headers on port 993.
  SMTP submits one reviewed plain-text message on port 465. Both use implicit
  TLS, validated public addresses and the host's certificate trust store.
- **Calendar publishing** submits one reviewed event to a public HTTPS CalDAV
  collection on port 443. The request uses Basic authentication, pinned DNS
  results and a create-only condition. The client disables redirects, proxy
  discovery and retries. The desktop does not save the supplied passwords.
- **`mailto:`, `http://` and `https://` links** — opening a mail composer or a website uses
  the OS handler via `shell.open`. The system mail client or browser is outside
  900CRM.
- Automatic team sync is unavailable. [Manual transfer](docs/FOLDER_MERGE.md) writes a readable file to a user-selected folder after confirmation.
  A sync URL field may exist in Settings; it does not connect.

If you observe unexpected network traffic that is not one of the paths above,
please report it.

### No Telemetry

The app sends no usage analytics or crash reports to 900 Labs. Local history and audit entries stay in the workspace. Explicit email and calendar actions share selected content with the chosen provider.

### Local-Only Data Storage

The desktop stores records, settings and quotes in `900crm.db` under the
platform app data directory for `com.900labs.crm`. The app lock uses a
local marker and a separate verifier in the operating system credential store.
Users choose where to save manual backups, exports, transfers and printed PDFs.

Schema 16 clears legacy mail password values in settings history. Existing backup and export files remain unchanged. See [Privacy](docs/PRIVACY.md).

The application audit log is append-only from the app's point of view: normal CRM actions insert new rows and there is no edit or delete UI. It is not tamper-evident and is not a compliance WORM store. Anyone with OS-user access to the SQLite file, or a confirmed restore from a backup, can replace or rewrite history. That is intentional for a single-user local CRM.

[Pocket transfers](docs/SLICE_8.md#take-selected-contacts-with-you) use readable files.
The desktop writes an embedded HTML page and an independently regenerated,
reviewed JSON snapshot to new files. It checks return-file identity, size and
contents. Review any returned text before importing. A matching workspace ID
and duplicate detection do not establish authorship.

### Process Isolation

Tauri hosts the interface in a WebView. The [window capabilities](apps/desktop/src-tauri/capabilities/default.json)
limit plugin commands. The Rust handlers authorize application commands and
check the active workspace, selected operation and file path as applicable.
The main window has no general filesystem plugin permission. Its shell
permission covers HTTP, HTTPS and mail links. Stored document bookmarks
use a separate Rust command and require native confirmation of the path.

### File System Access

The desktop uses a native picker for import, export, folder transfer, backup creation and
restore. Rust associates each selection with an operation and rechecks the
path on use. A path displayed in the UI is separate from permission to
read or write that file. A pre-import snapshot gets its own restore selection.
Windows network shares and mapped network drives are unsupported.
Keep app data local for pre-import backups. If that check fails, the import
stops before writing records.

The desktop uses these storage locations:
- The application data directory (database, settings, app lock marker, retry state and pre-import backups)
- The operating system credential store for the optional app lock verifier
- Files that the user explicitly opens or saves via the system file picker
- Temporary files in the system temp directory during import/export operations (cleaned up immediately after use)

### CSV Import Security

The CSV import feature parses user-supplied files. If you discover that a specially crafted CSV file can cause 900CRM to crash, consume excessive memory, write data outside the intended scope, or behave unexpectedly, please report it. We treat CSV parsing as a potential attack surface.

### Data at Rest

The desktop creates an unencrypted local workspace by default. [Workspace protection](docs/WORKSPACE_PROTECTION.md) explains how to enable SQLCipher and a separate keychain-backed app lock. The app lock alone leaves the database file readable.

[Backups](docs/BACKUP_RESTORE.md) can be encrypted. Metadata, CSV and JSON exports, folder transfers and printed documents remain readable. Earlier files keep their original protection.


---

## Out of Scope

The following are generally **not** in scope for security reports:

- Vulnerabilities in the operating system or WebView runtime (report these to the OS vendor or Microsoft/Apple/Google)
- Performance issues caused by very large datasets (open a regular issue instead)
- Issues that require the attacker to already have physical access to the machine and the user's OS account
- Social engineering attacks

If you are unsure whether something is in scope, err on the side of reporting it. We would rather review something out of scope than miss a real vulnerability.

---

Thank you for helping keep 900CRM secure.

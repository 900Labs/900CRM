# Privacy

Date: 2026-06-24
Last updated: 2026-12-27

900CRM is designed as an offline-first desktop CRM. This document describes the
current privacy behavior and caveats. It is not a legal privacy policy for a
hosted service; 900CRM does not currently operate a hosted service for normal
desktop use.

## Offline-First Baseline

Normal 900CRM desktop use does not require an account, cloud service, telemetry
service, model provider, or internet connection.

CRM records are stored locally in SQLite. Reads and writes go through the local
desktop app and `crm-core`; they are not sent to 900 Labs by the app.

## Telemetry And Analytics

900CRM currently has no telemetry, analytics, crash-reporting, product-usage
tracking, or license-verification service.

The app does not phone home during normal CRM use. If a future feature adds any
networked service, it should be documented separately and require explicit user
understanding of what leaves the device.

## Local Data Storage

The local database file is named `900crm.db` and is created in the platform app
data directory. It contains CRM data such as contacts, organizations, deals,
activities, notes, tags, custom fields, settings, audit log entries, sync
changelog entries, proposed actions, and external-client readiness records.

The database also holds quotes, deal stage history and saved follow-up rule choices.
The app calculates suggestions locally. Confirming one creates a linked task
and an audit entry. The duplicate rule compares contact details on the device.
Backups include these records and settings.

Settings are stored in the same local SQLite database. Optional email settings
store hosts, ports and a From address. Previously saved usernames can be
cleared. The settings API rejects mailbox passwords. Mail and calendar
actions use credentials in memory for the request. When the database
upgrades to schema 16, the migration removes both legacy password settings and
clears their values in audit and sync history. This also applies to the private
copy of an older backup during restore.

Earlier backups and exported audit files remain unchanged and may contain
these values. Treat them as sensitive. The migration does not guarantee
forensic erasure of storage or encrypt the remaining data.

New workspaces start unencrypted. [Workspace protection](WORKSPACE_PROTECTION.md)
offers SQLCipher for the database and an independent desktop app lock using the
operating system credential store. The app lock alone leaves the file readable.

## Backups And Exports

Local backups and exports are user-controlled files.

- Local backups inherit workspace encryption or use a separate backup passphrase. Metadata, including a device ID, stays readable.
- Automatic pre-import backups are local backup folders created under app data
  before supported desktop CSV, mapped CSV, or JSON imports write rows.
- CSV and JSON exports, printed quotes and PDFs remain readable.
- [Folder transfers](FOLDER_MERGE.md) contain readable CRM records. Export requires explicit consent. Anyone with access to the chosen folder can read them.
- 900CRM does not upload backups or exports.

Store backups and exports only in locations appropriate for the sensitivity of
the data. Use operating-system disk encryption or encrypted external storage
when local data at rest needs stronger protection.

## Pocket files

The [offline phone page](SLICE_8.md#take-selected-contacts-with-you) has no
network client or automatic draft storage. The exported JSON includes a local
workspace identifier, contact IDs, display names, phone numbers, activity
titles and due dates or times. Return files include log IDs, contact IDs,
timestamps, types, titles and notes. Both files are unencrypted. Clipboard
tools, synced folders or backups can retain copies. Use trusted devices and
remove the files and clipboard contents when finished.

## Optional Network Touchpoints

The core CRM workflow has no cloud dependency. A few optional or development
paths can use networking when the user or developer initiates them:

- The development server uses a local dev URL during development builds.
- After you enable email integration, Test Connection can resolve an entered
  hostname and open a TCP connection on SMTP ports 25, 465 or 587 or IMAP
  ports 143 or 993. The app rejects the connection if any returned address
  fails its public-address checks.
- After opt-in, an IMAP request signs in over TLS on port 993 and reads up
  to five recent Inbox headers. An SMTP request sends your reviewed sender,
  recipient, subject and message over TLS on port 465. Each request sends
  login credentials to the selected host. Inbox previews and outbound
  drafts are temporary. Sending does not create a CRM activity.
- CalDAV publication sends credentials, an event identifier derived from
  the activity ID, the title and scheduling data to the chosen HTTPS
  calendar. Activity notes and linked records are omitted.
- Your provider sees connection information and may retain messages or
  events according to its own policies. A request can still finish if you
  leave Settings. Check the provider before retrying an uncertain result.
- Local email compose opens the system mail client with a `mailto:` URL.
  That client operates outside 900CRM.
- In [signed Windows and Linux builds](SIGNED_RELEASES.md), **Check for updates**
  requests the public GitHub Releases feed. **Download update** fetches the
  installer from GitHub and verifies its signature. These requests expose normal
  connection information such as the IP address to the download service. They
  do not include CRM records. No background check runs. Canceling during a
  download discards the result when the request finishes.
- Transfers use the local folder you choose. If another program synchronizes that folder, it may copy the transfer file elsewhere. 900CRM provides no automatic network sync.

No optional email test performs credential login. The current test checks
reachability and may read a short server banner from plaintext ports.

## MCP And AI Non-Behavior

900CRM currently has no built-in AI agent.

`crates/crm-mcp` is an optional, disabled-by-default local stdio boundary. It
can expose reviewed read tools and `create_activity_draft` as a pending
proposed action when a user starts the `crm-mcp` process with an explicit
config. The desktop app and `crm-core` do not start that process, bind a
localhost listener, expose prompts/resources, manage MCP tokens, or call a
model provider.

External-client records, permissions, proposed actions, and audit entries are
local readiness primitives. Settings can review and edit local activation mode
and per-tool permission rows for external-client records, but local activation
does not create tokens or secrets, start an MCP server/listener, enable sync
server behavior, or run MCP/client code.

Explicit local external-client read/draft permission evaluations and draft
permission checks before external proposed-action creation write `audit_log`
entries with client/tool/access-kind decision context. These audit-only
evaluation entries do not create sync changelog rows. Approving a supported
`create_activity_draft` proposed action can create a local activity through
`crm-core` and record local audit evidence. Rejection remains decision-only,
unsupported proposed-action types remain pending with an explicit error, and
approval does not run MCP/client code.

See [MCP Readiness Baseline](MCP_READINESS.md) for the detailed current MCP
boundary.

## Security Caveats

900CRM does not currently provide:

- encrypted CSV exports;
- token or secret storage for MCP;
- active sync credential management.

Local privacy therefore depends heavily on the operating system account,
filesystem permissions, full-disk encryption, physical device security, and the
locations where users save backups and exports.

For vulnerability reporting and supported-version details, see
[SECURITY.md](../SECURITY.md).

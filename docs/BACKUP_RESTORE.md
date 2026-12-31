# Backup and Restore

900CRM stores CRM data locally in SQLite. The backup surface creates a portable local backup directory and restores it only after validation plus explicit user confirmation.

## Backup contents

A local backup directory contains:

- `900crm.db` - a standalone SQLite snapshot of the CRM database.
- `metadata.json` - backup format, app version, schema version, device ID, creation time, database filename and encryption flag. Metadata stays readable. Older backups without the flag are treated as plain.

Keep the backup in a trusted local folder. Close other tools that might
change, rename or synchronize the files while 900CRM checks or restores them.
Both files must be regular files. Metadata is limited to 64 KiB. That limit
applies only to `metadata.json`. If validation fails, keep the original and
create a fresh backup from the source workspace when available.

Backup creation refuses to overwrite an existing `900crm.db` or `metadata.json` in the selected folder. Use an empty folder for each new backup.

## Create a backup

1. Open `Settings`.
2. Under **Data → Backup & Restore**, choose the protection you want and select **Create Backup**.
3. Choose an empty destination in the system dialog. The separate `Choose Folder` action selects a backup for validation and restore.
4. Move the completed backup folder to durable storage, such as an encrypted external drive, if the machine is at risk.

| Current workspace | Default backup | Optional choice |
|---|---|---|
| Plain, including app lock alone | Plain database | **Encrypt this backup** |
| Encrypted | Same passphrase as the workspace | **Use a separate backup passphrase** |

A new backup passphrase requires at least 12 characters. Store it separately.
900CRM cannot recover it. The app does not upload the backup. Keep both files
together in trusted storage and validate the copy before relying on it.
Automatic pre-import backups always follow the default column.

## Automatic pre-import backups

Supported desktop imports for contacts, deals, activities, and organizations
create a local backup automatically before writing CSV, mapped CSV, or JSON rows. These
pre-import backups use the same local backup format and are stored under the
platform app data directory at:

```text
pre-import-backups/<timestamp-and-sequence>/
```

Automatic snapshots require local app data. On Windows this excludes network-redirected app data. If a snapshot cannot be created, the import stops before writing records. The
post-import summary displays the created backup path. Preflight duplicate checks
remain read-only and do not create backups. Contact, deal, and organization
imports with duplicate auto-merge enabled use the same automatic pre-import
backup guard before any create or merge writes.

When a post-import summary includes an automatic pre-import backup path, the
summary also offers a destructive restore control. That control validates the
backup path first, asks the user to confirm replacing the current local
database, and then invokes the same local restore API used by Settings with
`confirm_destructive_restore: true`.

Canceling preserves the selection. A confirmed attempt uses it once. If it
fails, use Settings → Data → Choose Folder and select the displayed folder
again. A completed restore clears the previous import undo action. If only
the screen refresh fails, reload the workspace before making changes.
The database has already been restored. Check Pipeline totals, upcoming
activities and pending reviews after reloading. Repeating the restore
would replace the data again.

The Import/Export summary may also offer row-level rollback for the
just-completed import. That control is separate from backup restore: it uses a
summary-scoped import rollback plan to soft-delete rows created by that import
or restore only fields changed by duplicate auto-merge. It does not validate or
restore a backup folder, and it is not available after app restart or after the
summary is dismissed.

## Validate a backup

Use `Choose Folder` to select an existing backup, then `Validate Backup`.
Enter the backup passphrase when required. For backups using this workspace's
passphrase, the open workspace can supply it. For a different key, enter the
passphrase used to create that backup. Select the folder again if the app
restarts or the selection expires.
Selecting a new source clears the prior validation.

Validation reads the selected folder without changing it, so a backup on
read-only media can be checked. The app version identifies the source build.
Compatibility depends on the backup format and database schema.

- Metadata must name the expected database and match its schema version.
- A newer schema is rejected. An older supported schema must migrate successfully on a private copy.
- SQLite `PRAGMA quick_check` must pass. The migrated copy must contain the tables and columns required by the current schema.
- Schema 18 adds one quote per deal. Backups from earlier versions start with no quotes.
- Schema 17 requires both deal history triggers and a latest observation matching each undeleted deal's current stage. Older backups start tracking from their recorded stage on upgrade. Restoring a backup restores the history in that backup and replaces later local changes.

Use the standalone snapshot created by 900CRM. If the folder also contains
`900crm.db-wal`, `900crm.db-shm` or `900crm.db-journal`, validation stops.
Keep those files intact and make a fresh backup from the original workspace.
Use a real directory and regular snapshot files. Symbolic links in the path
or in place of snapshot files are rejected.

Older snapshots may contain mail passwords in settings or history. Schema 16
removes these values in the upgraded copy. The source folder stays unchanged.

Validate a backup before attempting restore, especially after copying it across disks or devices.

## Restore a backup

Restore is destructive because it replaces the current local app database.
**The destination keeps its own protection.** Restoring an encrypted backup into
a plain workspace creates a readable database. If you need encryption at the
destination, [turn it on](WORKSPACE_PROTECTION.md) before restoring. An encrypted
destination keeps its workspace passphrase even if the backup uses a different
one. The desktop app lock stays on its original device.

The desktop UI allows restore only after the selected folder validates. The
Settings restore handler validates again, then asks for explicit confirmation
before passing `confirm_destructive_restore: true` to the Tauri command. The
Import/Export summary restore control follows the same validation and
confirmation rule for the automatic pre-import backup path.

Before restoring:

- create a fresh backup of the current database if you may need to roll back;
- confirm the selected folder is the intended backup;
- close other tools that may be inspecting the app data database.

Restore checks and migrates a private copy before closing the live workspace.
Allow room for the staged snapshot and a recovery copy. The desktop holds
the workspace mutex through replacement and reopen. A separate SQLite lock
coordinates other 900CRM processes opening the workspace. Close any running
SDK, MCP or SQLite tools before restoring.

900CRM checkpoints the current database, keeps a recovery copy and replaces
the file with the staged snapshot. If the restored database fails to reopen,
900CRM attempts to put the previous file back. If recovery also fails, keep
the files at the location shown in the error. Preserve your original backup
until you have verified the restored records.

Import summary backup restore is full database replacement. It is not
row-level import rollback, partial restore, or merge-back. Row-level import
rollback is intentionally narrower: it only applies supported import rows and
supported contact, deal, activity and organization custom field changes from the current
summary, and skips records that changed after import.

## Developer API surface

Frontend wrapper:

- `apps/desktop/src/lib/api/backup.ts`

Tauri commands:

- `create_local_backup`
- `validate_local_backup`
- `restore_local_backup_to_app_data`

Core service:

- `crates/crm-core/src/services/backup.rs`

Backup and restore run locally. Upgrades use the existing startup migrations on the private copy.

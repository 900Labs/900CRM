# Protect a workspace

Open **Settings → Data → Workspace protection** in the development build.
Both options start off. You can use either one or both.

| What you want | Control | What you will need |
|---|---|---|
| Protect the database file when the app is closed | **Encrypt workspace** | A workspace passphrase of at least 12 characters |
| Require a separate code when opening the desktop app | **Enable app lock** | An app code of at least 8 characters and access to the operating system credential store |
| Protect one backup separately | **Backup & Restore** | A backup passphrase of at least 12 characters |

## Before turning on encryption

1. Save your changes, close other copies of 900CRM and stop tools using the database.
2. [Create and validate a backup](BACKUP_RESTORE.md). Choose a separate backup passphrase if you want to recover independently of the workspace passphrase.
3. Keep the passphrases somewhere safe outside the workspace. Make sure you have space for a second copy of the database.
4. Choose **Encrypt workspace**, enter the passphrase twice and confirm. Wait for the setting to show **On**. If the operation fails, keep the backup and resolve the error before trying again.

900CRM converts the database to SQLCipher, rebuilds search indexes and checks
the staged copy before replacing the local file. The desktop currently supports
enabling encryption only. It has no passphrase reset, rotation or in-place decryption
control. Losing the passphrase can mean losing access to the entire workspace.
A separately protected backup can be restored into a fresh workspace.

## App lock and everyday use

**Enable app lock** stores a verifier in the current user's credential store.
Windows uses Credential Manager, Linux needs an available Secret Service and
macOS development builds use Keychain. The database passphrase stays separate.
Choose **Disable app lock** and enter the current code to remove the app lock.

After three incorrect app codes, wait before trying again. Repeated mistakes
increase the delay up to 30 seconds. Unlocking and disabling the lock share
the same limit. A small local file records retry timing and the number of
attempts for the lock account. It contains no app code or passphrase.

### Upgrading from a development build

Keep a separate backup before opening a protected workspace in 0.10.0.
After a successful unlock, 900CRM upgrades an older app code verifier in the
credential store. Your code stays the same. If the store cannot save the
upgrade, the app retries on a later successful unlock. Earlier builds cannot
read the upgraded entry. Reopen with 0.10.0 or a compatible later version
under the same OS account if an older build reports a credential store error.

### Locking and reopening

Save any edits before selecting **Lock now**. Locking closes the database,
discards unsaved forms, clears file selections and returns to the lock screen.
If the app cannot confirm the lock right away, retry the status check.
When it confirms the lock, the app discards the previous screen.
Reopening a protected workspace also requires unlocking it. With both options
enabled, supply both credentials. If the keychain is unavailable, unlock the
system credential store in the original OS account and retry. There is no
app code recovery service.

The app lock controls the desktop session only. A plain database remains readable
by other local tools. The standalone SDK and MCP process have no prompt for
an encrypted workspace. Older builds cannot open schema 18.

## What stays readable

- The [backup metadata](BACKUP_RESTORE.md) includes the device ID and creation time.
- [Folder transfers](FOLDER_MERGE.md), CSV and JSON exports, printed quotes and PDFs contain readable data.
- Enabling encryption leaves prior backups, earlier file copies and linked documents as they were. It does not erase remnants of earlier files.
- Anyone using an unlocked session can see the records. Lock the app before leaving the device.

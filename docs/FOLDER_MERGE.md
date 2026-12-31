# Move records between two installations

Use **Settings → Data → Folder and USB merge** to compare two copies of a
workspace without a server. Make a [backup](BACKUP_RESTORE.md) of each copy
first. A merge has no row-level undo. To move the entire workspace to a new
device, use backup and restore instead.

Transfers require six-digit hexadecimal tag colors such as `#6366f1`. If an
older file fails this check, open the source workspace in 0.10.0 and export
again. The exporter uses the default color for an invalid legacy value.

## On the source device

1. Select **Choose transfer folder** and pick a dedicated folder on trusted storage.
2. Confirm you are willing to write an unencrypted transfer file. **Anyone with the file can read the CRM records**, even when the workspace is encrypted.
3. Select **Export transfer file** and wait for the filename and record count. Preserve the generated name, `900crm-merge-<uuid>.json`.
4. Copy the completed file or eject the drive normally. If a write was interrupted, export a fresh file. Use only a file you know came from the other workspace.

## On the receiving device

1. Choose the folder and select the intended file. Use **Refresh files** if you just copied it.
2. Select **Preview merge**. Check new, unchanged, conflicting and skipped counts. Preview makes no changes.
3. Compare differing fields. Each choice keeps one **whole record**, including fields you did not edit. For example, if one device changed a phone number and the other changed an address, record both changes before choosing a version and reapply the other edit afterwards.
4. Choose a version for every conflict. **Review and apply** shows the final counts. Select **Apply merge** to commit the changes together.
5. Check the records. To bring changes back to the first device, make a fresh transfer in the opposite direction.

If the file or destination changed after preview, preview again. A failure during
the write rolls back the transaction. If the app says the merge was saved but
the screen could not refresh, choose **Reload workspace**. This only retries
the display refresh.

## How records match

- The transfer includes active organizations, contacts, deals, activities, notes, tags, deal quotes and supported deal, activity and tag relationships.
- Matching uses stable 900CRM IDs. Two independently created contacts with the same name can become two contacts. Equivalent relationships reuse existing matches.
- If two devices created tags independently with the same name, the receiving device reuses its own tag. The original IDs remain separate. Renaming one can therefore create a second tag on the next transfer.
- If you removed a tag from a local record, importing an older link leaves it removed, including links created by earlier versions. Reattach the tag locally to bring it back.
- Local archives and removed relationships are preserved. Records that would restore a removed link, reuse another tag's name during a rename or depend on a skipped record may be skipped. Removing a record on one device never deletes it on the other.
- Each device keeps its own settings, credentials, identity, custom fields, bookmarks, saved views and history. Stage changes observed on the receiving device enter its own history. There is no background reconciliation.
- Version 1 accepts up to 50,000 rows and 32 MiB per file. Preview allows up to 1,000 conflicts and 8 MiB of differing values. Use a folder with at most 20,000 entries. Oversized transfers stop before applying changes.

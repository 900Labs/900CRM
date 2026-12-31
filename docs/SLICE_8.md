# Repeating activities, email, calendar and Pocket

Use the [0.10.0 candidate](ACCEPTANCE.md#unsigned-0100-candidate) for these checks.
The December 21 installers predate these features.
You can use repeating activities and Pocket without an account or
internet connection. Email and calendar actions contact the provider you choose.

## Schedule several follow-ups

In **Activities → Add Activity (All)**, enter a subject and due date.
Choose **Repeat** and a daily, weekly or monthly interval. The count includes
the first activity and must be between 2 and 52. Check the first and last
dates before saving.

Each entry is independent. Completing or rescheduling one leaves the others
alone. To remove one entry, open **Day** or **List** and choose **Delete**
on its row. Check the subject and due date before confirming. **Cancel** or
Escape keeps the entry. Only the selected activity is deleted.
Use the [December 31 packages](ACCEPTANCE.md#verified-installer-hashes) for this check.

A monthly series starting January 31 uses the last available day in February
and returns to March 31. Leave the time blank for all-day work.

A timed series uses the computer's local clock at creation. If a time occurs
twice when clocks go back, the first occurrence wins. If any time falls in a
skipped hour, choose another time. No activities from that attempt are saved.
Custom field values save separately. If that step fails, check the created
activities before trying again.

## Use your own email provider

Go to **Settings → Integrations** and enable email tools. Save the provider's
public host and port. **Test TCP reachability** only checks the connection.
The two email actions require TLS from the start of the connection and a
login and app password for each request.

| Action | Settings | What happens |
|---|---|---|
| Load recent headers | IMAP on port 993 | Read the sender, subject and date of up to five recent Inbox messages. Leave message bodies and read status alone. |
| Send one email | SMTP on port 465 and a From address | Enter one recipient, a subject and plain text. Review the server, addresses and message, then choose **Send email**. |

Use an account that permits password-based IMAP or SMTP access. The client
supports IMAP PLAIN or LOGIN and SMTP AUTH PLAIN or LOGIN. Providers requiring
OAuth or STARTTLS alone cannot use these actions. There is no background
polling, shared inbox, attachment handling or bulk send.

A server can accept a message that later fails delivery. If the connection
ends during submission, **check with the provider before retrying** to avoid
sending twice. A local activity log never sends a message.

## Publish one calendar entry

1. In **Settings → Integrations → CalDAV calendar**, choose an activity.
   Search by title if needed. The picker shows up to 50 open activities
   with a due date or time.
2. Enter the calendar's HTTPS collection URL on port 443 and your username.
   Use the provider's direct calendar collection address, without credentials,
   query parameters or a redirect. The provider must accept Basic authentication.
3. Review the destination, title and date or time. Enter an app password and
   select **Publish activity**.

A date becomes an all-day event. A timed activity uses its UTC start time.
The published event omits contact details and activity notes. Check the title
for private information. Publication creates one entry. It never replaces an
existing resource, imports calendar changes or updates a previously published
entry. If the address is occupied or the result is uncertain, check the
calendar directly.

Stay on the page until the result appears. Navigation or locking cannot recall
an email or calendar request already sent. Verify the provider address before
entering credentials. See [Privacy](PRIVACY.md#optional-network-touchpoints).

## Take selected contacts with you

**Pocket files and clipboard text are readable by anyone with access.** Use
a trusted transfer method and delete copies when finished. The desktop lock
and database encryption do not protect these files.

1. Open **Settings → Data → 900CRM Pocket**. Save the offline HTML page.
   Choose contacts, search or change pages and select up to 25 people or
   organizations.
2. Preview the names, phone numbers and up to 50 open activity links. Titles
   and due dates are included. Check the selection, accept the unencrypted
   export and save the JSON file. Use new filenames for both outputs in a
   local folder. If records change, preview them again.
3. Copy both files to the phone. Open the HTML page in a browser that runs
   local HTML with JavaScript. Some file viewers only show a preview. Choose
   the JSON file or paste its text. The standalone page is in English.
4. Record completed calls, visits, SMS or WhatsApp interactions. Each log
   gets the phone's current time. Save up to 50 logs. **Download or copy the
   return JSON before closing or reloading the page.** Unsaved entries live
   only in that tab.
5. Return the JSON to the original desktop workspace. Use **Open returned
   logs** or paste the text and choose **Review logs**. Check each contact,
   time, title and note, then select **Add completed activities**.

Review is read-only. Import adds completed activities and leaves the original
follow-ups open. The desktop rejects a different workspace, missing or archived
contacts, invalid fields and files larger than 256 KiB. Replaying a return skips
log IDs already recorded in that workspace's audit history. Restoring a backup
from before import can remove that history. IDs do not authenticate the sender.

[Release acceptance](ACCEPTANCE.md#slice-8-checks) covers provider and device
checks still needed for these workflows.

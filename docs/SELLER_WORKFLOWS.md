# Daily work in 900CRM

These workflows are in the development source. The older `v0.9.0` packages
predate them.

For recurring follow-ups, email, calendar publication and logging work on
a phone, see [Repeating activities, email, calendar and Pocket](SLICE_8.md).

## Plan the day

900CRM opens **Activities → Day**. Start with **Overdue**, then check
**Today**. A call due at 10 am moves to Overdue when its time passes.
A task with only a date stays in Today through the end of the local day.
Appointments appear before all-day tasks.

- Use the circle beside an activity to complete or reopen it. Choose
  **Reschedule** to change its date or time.
- **Up next** shows later dates. **Unscheduled** collects pending work
  without a usable date. **Recently completed** uses the last edit time,
  so editing an old completed entry can bring it back to the top.
- For a visit, WhatsApp exchange or SMS, open **Log to (Activities only)**
  and choose a record to add the entry to its history. To leave it unlinked,
  use the quick action directly. Logging an exchange never sends a message.

Day shows the whole workspace even when a saved filter is active on List,
Week or Month. Press `1` for Dashboard, including the sample workspace and
first-run import and backup options. Press `6` to return to Activities.

While rescheduling, you can page through the group or complete another task
and return to the date you entered. Number shortcuts pause while you have
a reschedule, an unsaved deal edit or an open quote editor. Save or cancel
before switching workspaces.

## Order deals by the next activity

In **Pipeline**, choose **Next activity** under **Sort deals**. Each stage
orders its filtered deals by the earliest pending appointment or due date.
Date-only tasks sort at the end of their local day. Deals with only undated
work come next, followed by deals with no pending work. Choose **Default
order** to switch back. This choice leaves saved filters unchanged.

When you open a card, Back and Forward follow the drawer selection. Closing
the drawer returns focus to the card when available. Moving a deal to a new
stage saves that change immediately, including when you opened the deal
from search. Save other edits separately. Canceling those edits leaves the
stage change in place.

## Review follow-ups

Open **Activities → Day → Follow-up rules**. All five rules start off.
Select the ones you want and choose **Save rules**. This saves the selection
on this device. The app shows up to 50 suggestions across enabled rules.

| Rule | When it suggests a task |
|---|---|
| Inactive open deals | At least 14 days have passed since the deal or any linked activity was updated. |
| Won deals | A won deal needs a handover or another next step. |
| Possible import duplicates | Two contacts share an exact nonempty email or phone after trimming spaces. At least one was imported or updated by import. |
| Waiting leads | A person marked as a lead has no pending activity. |
| Closing soon | An open deal has an expected close date from today through seven days ahead, inclusive. |

Pending work on the relevant record suppresses a suggestion. Closing soon
takes priority over inactivity when both rules apply. Duplicate checks use
one imported contact per matching group. Differences in letter case or phone
formatting can prevent a match.

Choose **Review task** and edit the title if needed. **Cancel** leaves the
records alone. **Add task** checks the suggestion again and creates one
linked task due today. A duplicate review links both contacts and keeps them
separate. If the record or rules have changed, refresh and review again.
Completing a task does not repeat the same suggestion for an unchanged
record. A different rule can still apply later.

## Read a conversion rate

In **Reports → Pipeline**, **Current Stage Distribution** counts where deals
are now. **Direct Stage Conversion** counts recorded moves since tracking
began. Both cover the whole workspace. The owner filter affects Stale Deals.

Suppose three deals started in Lead. One moved directly to Qualified, one
skipped to Proposal and one stayed in Lead. Lead to Qualified is **1 of 3
(33.3%)**. Moving the first deal back and qualifying it again still counts
it once. A fourth deal imported directly into Qualified changes today's
distribution without changing that rate.

Tracking starts from the current stage on upgrade or creation. Each row
counts distinct undeleted deals observed at the first stage and how many
ever went directly to the second. Reopened deals can count in both the won
and lost rows. The rows need not add up to 100%.

**Download snapshot** exports the selected sections as unencrypted CSV.
Pipeline includes observed and converted counts and a fractional rate.
Zero means deals reached the first stage but none made that direct move.
When no deals reached the first stage, the screen omits the row and the CSV
leaves its rate blank. Keep exports private.

## Prepare a quote

Open a deal's full detail view and select **Create quote**. Check the proposed
title, customer and currency. Add the seller, addresses, quote date, optional
validity date and terms. Check the title before sharing it with a customer
because it starts with the internal deal name.

Enter up to 100 line items. Each quantity can have three decimal places.
The quote rounds each line to the currency's smallest unit, adds those
amounts, then rounds the tax on the subtotal. For example, 1.5 units at
USD 10.99 round to USD 16.49. At 8.25% tax, the total is USD 17.85.

Select **Save quote**, then **Preview quote → Print or save PDF**.
Choose a printer or a local PDF destination if the system print dialog offers
one. Check the saved file before sharing it. A PDF remains readable outside
the workspace even if the database is encrypted.

Each deal holds one editable quote. Save a PDF first if you need to keep an
earlier version. Editing the quote leaves the deal value unchanged. If another
edit was saved first, record your pending changes and reload the quote before
editing again.

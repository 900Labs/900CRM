# Review the desktop languages offline

The app has an English source dictionary and nine machine-assisted translations.
A complete key set means every string is present. Native speakers still need to
review wording, tone, business terms and context. [Issue #138](https://github.com/900Labs/900CRM/issues/138)
tracks the translations.

## Prepare a review

From the repository root, run `node scripts/locale-review.mjs` with a supported
[Node.js version](../README.md#prerequisites). It checks all ten dictionaries for matching keys and placeholders,
including repeated placeholders. It creates `dist/locale-review.html`, a
standalone page containing only the dictionaries and review controls. Open the
file locally in a browser. The page makes no network requests.

CI, local release preflight and manual release packaging run the same
dictionary check. Record native-speaker feedback separately as part of
[acceptance](ACCEPTANCE.md).

For [Slice 8](SLICE_8.md), review the desktop repeat preview, password
prompts, uncertain-send warning, calendar conflict message and Pocket export
consent. The standalone phone page is English only.

## Navigation and keyboard review

The 0.10.0 review page identifies each decision and comment by its string
key for screen readers. Each dictionary contains 1,236 entries. Search the
**All strings** list for `nav.skipToContent`, `commandPalette.`, `shortcuts.`
and `contacts.activityTimeline`. Twelve labels in these groups still match
English in Bengali, Spanish, French, Hausa, Hindi, Brazilian Portuguese,
Swahili and Vietnamese. Check the actual command palette with Ctrl+K and
the shortcuts with **?**. Mark any intentional matches explicitly.

## For reviewers

1. Choose your language. Start with quotes, protection, backups and folder transfers. Select **All strings** for the complete review. Search by key or displayed wording.
2. Compare the wording to the English reference. Check the matching screen if a label is ambiguous. For Arabic, check reading order around amounts, dates and mixed-language names.
3. Choose **Approve**, **Suggest a change** or **Needs context** for each item you review. Enter suggested wording or a question. Preserve every placeholder, including the braces around names such as `{count}`.
4. Choose **Save review file** before closing. Save each language separately. The JSON file contains your decisions, source text, comments and dictionary fingerprints. Use **Resume from file** with the same edition to continue. Changes exist only in the open page until saved.

## For maintainers

Keep feedback separate from the dictionaries. Confirm the review language,
coverage, dictionary versions and unresolved questions with the reviewer.
Review each proposed change in context before updating a dictionary. Regenerate
the sheet after corrections and have a speaker check the revised wording.
A machine check or partial review leaves the remaining strings open.

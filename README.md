```
  ___   ___   ___  _____  ____  __  __
 / _ \ / _ \ / _ \|  ___||  _ \|  \/  |
| (_) | | | | | | | |_   | |_) | |\/| |
 \__, | |_| | |_| |  _|  |  _ <| |  | |
   /_/ \___/ \___/|_|    |_| \_\_|  |_|

  Offline-first CRM for developing nations.
```

[![License: Apache 2.0](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)
[![Build Status](https://img.shields.io/github/actions/workflow/status/900Labs/900CRM/ci.yml?branch=main)](https://github.com/900Labs/900CRM/actions)
[![Release Status: source only](https://img.shields.io/badge/Release%20Status-source%20only-yellow.svg)](docs/RELEASE.md)
[![Languages: 10](https://img.shields.io/badge/Languages-10-brightgreen.svg)](https://github.com/900Labs/900CRM#language-support)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)
[![Contributor Covenant](https://img.shields.io/badge/Contributor%20Covenant-2.1-4baaaa.svg)](CODE_OF_CONDUCT.md)

---

## The 900 Mission

> 900 Labs is building enterprise-grade open source tools for the **900 million+ people** in developing economies who are priced out of the software that modern businesses depend on.

A small business in Lagos pays the same $50/seat/month for CRM software as a Fortune 500 company in New York — but operates in an economy where the average monthly salary is $150. A sales team in Nairobi needs the same pipeline management tools as one in London, but cannot afford $25/user/month for software that breaks the moment the internet drops.

AI has made it possible to build production-quality software at a fraction of the traditional cost. We believe that advantage should flow to the people who need it most — not just to those who can already afford it.

Every tool we release is **free and open source** under permissive licenses. No freemium traps, no usage limits, no surprise paywalls. **If we build it, you own it.**

Learn more at [900labs.com/impact](https://www.900labs.com/impact).

---

## What is 900CRM?

900CRM is the second tool from [900 Labs](https://www.900labs.com) — a free, open-source desktop CRM (Customer Relationship Management) application designed to work entirely offline. No internet connection required, ever. Built with [Tauri v2](https://tauri.app/) (Rust) and [Svelte 5](https://svelte.dev/), it targets Windows, macOS, and Linux with low hardware requirements. Pre-built release installers are not published yet; see [Release Readiness](docs/RELEASE.md), the [Alpha Readiness Audit](docs/ALPHA_READINESS.md), and the [Product Review and Competitive Benchmark](docs/PRODUCT_REVIEW_AND_BENCHMARK.md) for the current status.

900CRM is built especially for:
- **Small businesses and entrepreneurs** in regions with unreliable connectivity
- **Sales teams and field representatives** who work offline or in areas with metered data
- **NGOs and non-profits** that need contact management without cloud subscriptions
- **Schools, clinics, and government offices** that require local data sovereignty
- **Anyone** who wants a capable CRM that doesn't cost anything and doesn't phone home

Your CRM database stays on your device. You choose what to export, send by email or publish to a calendar.

![900CRM dashboard overview screen](docs/assets/readme/900crm-dashboard.png)

---

## Current Status

Feature development is frozen for the [unsigned 0.10.0 Windows and Linux candidate](docs/ACCEPTANCE.md#unsigned-0100-candidate).
Use a disposable workspace for testing. Public distribution is pending.
The current product review is tracked in
[Product Review and Competitive Benchmark](docs/PRODUCT_REVIEW_AND_BENCHMARK.md).

Use [Documentation Index](docs/README.md) as the starting point for current
project docs. Historical `docs/sprint_*.md` files remain as audit records, but
they are not the best source for current product truth.

---

## Features

### Contacts
Manage people in the Contacts list. Add custom fields, tags, notes, website links or local-file bookmarks in Links, and an optional owner name. Owner is free text on the record, not a user account or team. Contact pages show a Next step strip for the next local action: complete an overdue follow-up, convert a lead, or add a follow-up.

In Contacts and Leads, select **Name**, **Organization** or **Type** to sort the whole list. Contacts also offers **Lifecycle**. Name sorts by first name. Select the same heading again to reverse the order. Text searches rank matches by relevance. Clear the search to return to the selected order.

![900CRM contacts management screen](docs/assets/readme/900crm-contacts.png)

### Leads
Leads is a Workspace list of people whose lifecycle is `lead`. Converted people stay on Contacts as customers. This is the same `contacts` table, not a second database.

### Organizations
Organizations (accounts) have their own list and workspace page. They can store an optional owner name. Account pages use the same Next step strip as contacts and deals.

### Pipeline
Drag deals between stages on the kanban board. The board loads deals in batches of up to 500, so filters and totals include older deals too. Each deal can have an owner name. The Next step strip in the deal page and drawer points to overdue work, a missing follow-up or a missing close date.

Choose **Next activity** to order each stage by upcoming work, with overdue appointments first. The default order remains available. Columns measure cards as they appear, including cards with wrapped titles. Focus a column and use Home or End to reach either end of the list. On short screens, scroll the page down to the board. The [large Pipeline checks](docs/PIPELINE_LOAD.md) include a 501-deal sample and expected totals.

![900CRM pipeline kanban screen](docs/assets/readme/900crm-pipeline.png)

### Activities
The app opens on **Day**. Check overdue work, today's appointments and recent completions, then complete or reschedule a task in place. [Five optional follow-up rules](docs/SELLER_WORKFLOWS.md#review-follow-ups) suggest tasks for inactive or won deals, possible import duplicates, waiting leads and approaching close dates. Each task needs your confirmation.

Link a follow-up to a contact, organization or deal. Week, Month and the record history show the local time if you set one. Leave the time blank to keep the item due for the whole local day. With desktop reminders enabled and the app running, timed follow-ups can trigger a reminder, including those scheduled for midnight.

To record a visit, WhatsApp exchange or SMS that already happened, use the quick actions on the record. Its history opens to the page with the new entry. From Activities, choose a record first or keep **Activities only** for an unlinked entry. The selector resets after each save. These actions record completed work locally. They never send a message.

Use Due Focus to filter the list or either calendar. Save a filtered view for any of the seven activity types, or drag a week card to reschedule it. Choose **Repeat** in the Add Activity dialog to [schedule 2 to 52 independent activities](docs/SLICE_8.md#schedule-several-follow-ups).

![900CRM activities screen](docs/assets/readme/900crm-activities.png)

### Dashboard
Press `1` to see contacts, active deals, pipeline value and upcoming tasks. A recent-activity list shows upcoming follow-ups. The morning attention queue can be filtered by owner.

### Reports
Reports shows current pipeline and activity health, stale open deals and [direct stage conversions](docs/SELLER_WORKFLOWS.md#read-a-conversion-rate). Tracking starts with the current stage of each existing deal. Download the selected sections as an unencrypted CSV snapshot.

### Review
The Review sidebar lists Pending Actions and the Audit Log. Pending Actions shows a count when proposed actions are waiting.

### Search and keyboard shortcuts
Press `Ctrl+K` or `Cmd+K` to open the command palette. Type part of a page or record name, use the arrow keys to choose a result, then press `Enter`. Press `Escape` to return to the control you started from.

| Keys | Action |
|---|---|
| `1` to `7` or `١` to `٧` | Open Dashboard, Leads, Contacts, Organizations, Pipeline, Activities or Reports, in that order. |
| `/` | Focus global search. Use ↑ or ↓ and `Enter` to open a match. |
| `?` or `؟` | Show keyboard shortcuts. Use `Escape` to dismiss them. |
| First `Tab`, then `Enter` | Skip the sidebar and focus the current page. |

Single-key shortcuts leave text fields and open dialogs alone. In global search, press `Escape` before using a number to switch pages. Contacts, organizations and deals open their record pages. Activity matches open Activities. Matching notes and tags appear for reference.

On a Pipeline card or stage control, use `←` and `→` to move focus to the stage on that side. The deal stays in its current stage. In Activities, use the same keys on the Day, List, Week and Month tabs.

### Import / Export
Bring your existing data in with local CSV or JSON import for contacts, deals, activities, organizations, generic notes, tags, and custom field definitions, including supported custom field values for flat CRM records. Export supported data sets, including audit logs, to CSV or JSON for use in spreadsheets, accountability review, accounting tools, or data migration. See [Import and Export](docs/IMPORT_EXPORT.md) for the current formats, export-only audit log semantics, local-ID note/tag semantics, duplicate preflight behavior, rollback options, and known gaps.

Choose files through the system dialog. Keep the original CSV for reimport so protected text such as phone numbers starting with `+` is restored correctly. Contact exports include all active rows. Deal import highlights invalid amounts before you confirm. If an import partially succeeds, retry only the failed rows or undo the import from its summary.

### Quotes
Open the full deal page to [prepare a quote](docs/SELLER_WORKFLOWS.md#prepare-a-quote). Add line items, tax and terms, then preview and print or save a PDF locally.

### Workspace protection and transfer
In **Settings → Data**, you can [encrypt the workspace or set an app lock](docs/WORKSPACE_PROTECTION.md). Both start off. Keep the passphrase safe. A separate [folder transfer](docs/FOLDER_MERGE.md) lets you preview changes from another device and choose which version of each conflicting record to keep. Transfer files contain readable data.

### Backup / Restore
Backups inherit the database encryption setting. You can give a backup its own passphrase. Validate the folder and confirm replacement before restoring. See [Backup and Restore](docs/BACKUP_RESTORE.md) for the safety workflow.

![900CRM settings data management surface](docs/assets/readme/900crm-data-management.png)

### Settings
Use Appearance for language, theme, dates, currency and desktop reminders. Data holds workspace protection, folder transfers, import, export, backup and restore. [900CRM Pocket](docs/SLICE_8.md#take-selected-contacts-with-you) lets you take selected contacts to an offline phone and bring completed calls, visits and messages back for review. The files are unencrypted.

In **Integrations**, [publish one activity to CalDAV, preview recent Inbox headers or send one plain-text email](docs/SLICE_8.md). These optional actions use your provider and credentials on request. The separate TCP test only checks whether a server is reachable.

In signed Windows and Linux builds, go to **Settings → Appearance → About** and select **Check for updates**. Downloading an update verifies it first. Save your work and make a backup before choosing **Install and restart**. Leaving this pane before installation discards the offer. Source builds keep this control hidden by default.

### Internationalization (i18n)
Switch languages in Settings under Appearance. Arabic places the sidebar, first Pipeline stage and first day of the week on the right. Email addresses and phone numbers keep their left-to-right order within Arabic records. We welcome native speakers' feedback on the translations.

### Offline-First by Design
Core CRM workflows run without a network connection. [Folder and USB merge](docs/FOLDER_MERGE.md) lets you compare records from another copy of a workspace. Automatic multi-device sync remains unavailable.

### MCP Readiness
MCP support is optional and is not started by the desktop app today. `crates/crm-mcp` now has a disabled-by-default local stdio boundary for reviewed read tools plus `create_activity_draft` pending-action creation; it is not a network server, token surface, AI agent, or direct write runtime. See [MCP Readiness Baseline](docs/MCP_READINESS.md) for the current boundaries and future acceptance checklist.

---

## Why 900CRM?

**The cost barrier is real.**
SaaS CRM pricing ranges from $14 to $500 per user per month. In Sub-Saharan Africa, software is 10–13% more expensive than in the US in purchasing power terms. An ERP system in Kenya can cost three times the price of a basic computer. For millions of small businesses, CRM software is simply not affordable.

**Connectivity cannot be assumed.**
Fixed broadband in Sub-Saharan Africa costs over 20% of per capita income. Mobile data is expensive and unreliable in many regions. Every existing open-source CRM — SuiteCRM, EspoCRM, Odoo, Vtiger — requires a server and constant internet access. None of them work offline-first on the desktop.

**Existing tools leave a gap nobody fills.**

| Tool | Critical Gap |
|---|---|
| Salesforce, HubSpot | $25–$500/user/month, requires internet, cloud-only |
| SuiteCRM | Requires server + technical setup, no offline mode, dated UI |
| EspoCRM | Still requires server, no offline mode |
| Odoo | Free version very limited, complex setup, heavy resources |
| Vtiger | Best features cloud-only, self-hosting requires expertise |

900CRM fills the gap: a **capable, beautiful CRM that works on a $200 laptop with no internet connection and no server** — and costs nothing to use.

**Your data belongs to you.**
There is no account to create, no telemetry, and no analytics. Your contacts, deals, and business relationships live in a SQLite database on your machine. You can back it up with the Settings data-management tools, copy it to a USB drive, move it to a new computer, or inspect it with any SQLite tool. See [Privacy](docs/PRIVACY.md) for local-data caveats and [Backup and Restore](docs/BACKUP_RESTORE.md) for the local backup workflow and restore safety checks.

---

## Tech Stack

| Technology | Role | Why we chose it |
|---|---|---|
| [Tauri v2](https://tauri.app/) | Desktop shell & native OS integration | Rust-based, uses the system WebView without bundling a browser engine |
| [Rust](https://www.rust-lang.org/) | Backend logic, data engine, IPC | Memory-safe, fast, compiles to native code on all platforms |
| [Svelte 5](https://svelte.dev/) | Frontend UI | Smallest runtime of any major framework, runes-based reactivity, no virtual DOM |
| [SQLite](https://www.sqlite.org/) | Local data storage | Zero-configuration, single-file database, handles millions of CRM records |
| [TypeScript](https://www.typescriptlang.org/) | Frontend type safety | Catches bugs at compile time, improves IDE support |

**Why not a web app or PWA?**
PWAs have limited offline write capabilities, especially on iOS. Service Worker caching does not handle complex relational data operations well. A native desktop app gives full filesystem access for data export/import, works on older systems without browser configuration, and is consistent with 900 Labs' philosophy: local-first, no cloud dependency.

---

## Quick Start

This section walks you through getting 900CRM running locally for development. Pre-built installers are not published yet, so current evaluation starts from source. See [Release Readiness](docs/RELEASE.md) for the release checklist and packaging gaps.

### Prerequisites

- **Node.js** [22.17+ on 22.x, or 24+](https://nodejs.org/) for the locked development tools
  - Check the installed version with `node --version`.
- **Rust stable 1.89 or later** — [rustup.rs](https://rustup.rs/)
  - Verify: `rustc --version` and `cargo --version`
- **Git** — [git-scm.com](https://git-scm.com/)

**Platform-specific dependencies:**

#### Linux (Ubuntu / Debian)

```bash
sudo apt update
sudo apt install -y \
  libwebkit2gtk-4.1-dev \
  perl \
  build-essential \
  curl \
  wget \
  file \
  libssl-dev \
  libayatana-appindicator3-dev \
  librsvg2-dev \
  libgtk-3-dev
```

For other Linux distributions, see [Tauri prerequisites](https://tauri.app/start/prerequisites/).

#### Windows

1. Install [Microsoft C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) with the "Desktop development with C++" workload.
2. Make sure Perl is on your PATH for the vendored OpenSSL build, for example via Strawberry Perl.
3. WebView2 is included with Windows 10 (1803+) and Windows 11. Older systems: install the [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/).

#### macOS

```bash
xcode-select --install
```

The vendored OpenSSL build also needs Perl on your PATH.

### Step-by-Step Setup

**Step 1 — Clone the repository**

```bash
git clone https://github.com/900Labs/900CRM.git
cd 900CRM
```

**Step 2 — Install Node.js dependencies**

```bash
npm install
```

**Step 3 — Run the fast checks**

```bash
npm run check
cargo check --workspace
```

These commands use the root npm and Cargo workspaces to validate the desktop frontend and Rust crates.

**Step 4 — Run in development mode**

```bash
npm run tauri -- dev
```

This starts the Svelte dev server with hot-reload, compiles the Tauri shell, and opens the 900CRM window from `apps/desktop`. Use `npm run dev` when you only need the frontend dev server, `npm run build` for the frontend production bundle, and `cargo test --workspace` for Rust tests.

**Browser smoke tests**

```bash
npm run test:e2e
```

The E2E smoke suite runs the Vite-rendered browser shell with Playwright Chromium and a test-only Tauri IPC shim. It verifies app-shell and hash-route rendering, but it does not automate native Tauri windows, native file dialogs, release packaging, sync transport, MCP runtime, or AI behavior.

---

## Release Status

Build from source for now. The `v0.9.0` tag points to an older alpha commit.
Its unsigned Windows and Linux packages remain in an unpublished draft.
Version 1.0 targets Windows and Linux. The [manual packaging workflow](.github/workflows/release.yml) supports unsigned test builds and an opt-in [signed release](docs/SIGNED_RELEASES.md). macOS distribution will follow later.

The intended public release artifacts are:

| Platform | Artifact | Minimum target | Current status |
|---|---|---|---|
| **Windows** | `.msi` or `.exe` installer | Windows 10 (1803+) | Publisher signing and native install checks pending |
| **macOS** | `.dmg` disk image | macOS 11 Big Sur (Intel & Apple Silicon) | Deferred until Developer ID signing and notarization |
| **Linux** | `.deb` and `.AppImage` | Ubuntu 22.04 / Debian 12 (glibc 2.35+) | New build target. For screen reader testing, use Debian 12 while [Ubuntu 22.04 reports incorrect link roles](docs/ACCEPTANCE.md#installed-workflow-checks). The old draft requires glibc 2.39+. |

See [Release Readiness](docs/RELEASE.md) for the manual verification checklist,
the guarded release-packaging workflow, generated checksums/SBOM metadata, and
the remaining signing and publication requirements.
The [Alpha Readiness Audit](docs/ALPHA_READINESS.md) tracks progress by phase.

---

## Language Support

900CRM is fully internationalized. Translations live in `apps/desktop/src/lib/i18n/` and can be contributed by anyone.

| Language | Code | Coverage | Status |
|---|---|---|---|
| English | `en` | 100% | Complete — base language |
| Arabic | `ar` | 100% | Machine-assisted — native review welcome (RTL on primary routes) |
| Hausa | `ha` | 100% | Machine-assisted — native review welcome |
| Bengali | `bn` | 100% | Machine-assisted — native review welcome |
| French | `fr` | 100% | Machine-assisted — native review welcome |
| Hindi | `hi` | 100% | Machine-assisted — native review welcome |
| Portuguese (Brazil) | `pt` | 100% | Machine-assisted — native review welcome |
| Spanish | `es` | 100% | Machine-assisted — native review welcome |
| Swahili | `sw` | 100% | Machine-assisted — native review welcome |
| Vietnamese | `vi` | 100% | Machine-assisted — native review welcome |

All locales have 100% translation-key parity with the English base. Non-English
translations are machine-assisted and benefit from native-speaker review — see
the [Translation Guide](CONTRIBUTING.md#translation-guide) to contribute
corrections. The app falls back to English for any missing key.

Use the [offline review sheet](docs/LOCALIZATION.md) to compare a translation with English and save suggested edits.

---

## Architecture Overview

900CRM uses a two-process model provided by Tauri:

```
┌────────────────────────────────────────────────────────────┐
│                      Operating System                       │
│                                                            │
│  ┌─────────────────────────┐  ┌────────────────────────┐  │
│  │   Rust Backend           │  │  WebView (UI)           │  │
│  │ apps/desktop/src-tauri   │◄─┤  apps/desktop/src      │  │
│  │ crates/crm-core          │  │  Svelte 5 / TS         │  │
│  │                         │  │                        │  │
│  │  • CRM Engine            │  │  • Dashboard           │  │
│  │  • Storage (SQLite)      │  │  • Leads / Contacts    │  │
│  │  • Sync changelog        │  │  • Organizations       │  │
│  │  • IPC command server    │  │  • Pipeline / Reports  │  │
│  │  • Import/Export         │  │  • Activities          │  │
│  │  • Backup/Restore        │  │  • Search / Settings   │  │
│  └─────────────────────────┘  └────────────────────────┘  │
│            ▲                            │                   │
│            └──── Tauri IPC bridge ──────┘                   │
└────────────────────────────────────────────────────────────┘
                            │
                     SQLite database
                  (~/.local/share/900CRM/)
```

For a deep dive into the module structure, data flow, sync protocol, and design decisions, see [ARCHITECTURE.md](ARCHITECTURE.md).

Current implementation baselines are documented in [Data Model](docs/DATA_MODEL.md), [Import and Export](docs/IMPORT_EXPORT.md), [Privacy](docs/PRIVACY.md), [MCP Readiness](docs/MCP_READINESS.md), and [Release Readiness](docs/RELEASE.md).

---

## Project Structure

```
900crm/
├── apps/
│   └── desktop/
│       ├── src/                  # Svelte 5 frontend source
│       │   ├── lib/
│       │   │   ├── components/   # Reusable Svelte components
│       │   │   ├── stores/       # Svelte 5 rune-based state
│       │   │   ├── api/          # Tauri invoke wrappers
│       │   │   ├── i18n/         # Translation JSON files
│       │   │   ├── services/     # Frontend service helpers
│       │   │   └── utils/        # Shared frontend helpers
│       │   ├── routes/           # SvelteKit routes and route components
│       │   ├── app.css           # Global styles and design tokens
│       │   ├── app.d.ts
│       │   └── app.html
│       ├── src-tauri/            # Tauri shell and IPC command layer
│       │   ├── src/
│       │   │   ├── main.rs
│       │   │   ├── lib.rs
│       │   │   ├── state.rs
│       │   │   └── commands/     # Tauri command handlers
│       │   ├── capabilities/     # Tauri v2 permission definitions
│       │   ├── icons/            # App icons (all sizes)
│       │   └── tauri.conf.json   # Tauri build configuration
│       ├── package.json          # Desktop workspace scripts and deps
│       ├── tsconfig.json
│       └── vite.config.ts        # SvelteKit, static adapter and Vite settings
├── crates/
│   ├── crm-core/                 # Shared Rust CRM domain, storage, services
│   │   └── src/
│   │       ├── crm_engine/       # Business rules
│   │       ├── storage/          # SQLite access and sync persistence
│   │       ├── domain/           # Domain models
│   │       ├── services/         # Application services
│   │       ├── search/           # Search support
│   │       └── import_export/    # CSV import/export support
│   ├── crm-mcp/                  # Optional local MCP stdio boundary
│   └── crm-sdk/                  # Read-only local SDK facade
├── scripts/                      # Root verification and release metadata helpers
├── plugins/                      # Community plugin directory
│   └── README.md                 # Plugin development guide
├── docs/                         # Public documentation (no GitHub wiki)
│   ├── README.md                 # Documentation index
│   ├── DATA_MODEL.md             # Current local schema/model baseline
│   ├── IMPORT_EXPORT.md          # Current CSV import/export behavior
│   ├── PRIVACY.md                # Offline-first privacy and caveats
│   ├── MCP_READINESS.md          # Current optional-MCP readiness boundary
│   ├── RELEASE.md                # Current release status and future artifact checklist
│   ├── ROADMAP.md                # v1.0 release and signing checklist
│   ├── ALPHA_READINESS.md        # Alpha source vs distribution audit
│   ├── BACKUP_RESTORE.md         # Local backup and restore workflow
│   └── sprint_*.md               # Historical sprint audit notes
├── samples/                      # Synthetic CSV data for manual import smoke tests
├── .github/
│   ├── workflows/
│   │   ├── ci.yml                # Ubuntu PR and main-branch verification
│   │   └── release.yml           # Manual release-candidate packaging workflow
│   └── pull_request_template.md  # Pull request checklist and guardrails
├── ARCHITECTURE.md               # Technical architecture guide
├── CHANGELOG.md
├── CODE_OF_CONDUCT.md
├── CONTRIBUTING.md
├── LICENSE
├── README.md                     # You are here
├── SECURITY.md
├── Cargo.toml                    # Rust workspace manifest
├── package.json                  # Root npm workspace scripts
├── package-lock.json
└── playwright.config.ts
```

---

## Contributing

We welcome contributions from everyone — whether you are fixing a typo, translating the app into your language, writing a test, or building a new feature.

Please read [CONTRIBUTING.md](CONTRIBUTING.md) for full details on how to get started. If you have never contributed to an open-source project before, that document is written especially for you.

**Good First Issues:** Look for issues tagged [`good first issue`](https://github.com/900Labs/900CRM/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) on the issue tracker — well-scoped tasks that don't require deep knowledge of the codebase.

---

## Roadmap

### Current Implementation Baseline
- [x] Contacts management with custom fields, tags, and optional owner name
- [x] Leads list (contacts with lifecycle `lead`)
- [x] Organizations (accounts) with optional owner name
- [x] Visual kanban pipeline with drag-and-drop
- [x] Next step strip on contact, deal, and account pages (and the pipeline deal drawer)
- [x] Activities with optional due times, visit and message logs, and week and month grids
- [x] Dashboard with at-a-glance metrics and an owner-filterable morning queue
- [x] Reports snapshot with unencrypted CSV download
- [x] Review sidebar Pending Actions count
- [x] Settings split into Appearance, Data, and Integrations
- [x] Full-text search across all entities
- [x] CSV import and export
- [x] 10 languages (EN, FR, ES, AR, SW, HI, PT, VI, HA, BN)
- [ ] Windows, macOS, Linux release installers (major remaining alpha gap; see [Alpha Readiness Audit](docs/ALPHA_READINESS.md))

### Completed App Foundations
- [x] Custom fields on any entity type
- [x] Direct conversions from recorded stage changes, alongside current stage counts
- [x] Desktop reminders and notifications
- [x] Multi-currency display
- [x] Local backup validation and restore UI
- [x] Optional workspace encryption, encrypted backups and a separate app lock
- [x] Manual folder or USB merge with conflict review
- [x] Offline quotes with local printing and PDF output
- [x] Additional languages: Portuguese (Brazilian), Vietnamese
- [x] Additional languages: Hausa, Bengali
- [x] Optional IMAP header preview and reviewed SMTP send, separate from the TCP test
- [x] Daily, weekly and monthly follow-ups with one-way CalDAV publication
- [x] Offline phone page with reviewed return of completed interactions

### Longer-term plans

See the [product roadmap](docs/PRODUCT_ROADMAP.md) for priorities.

- [ ] Plugin system for community extensions
- [ ] Mobile companion app (Tauri mobile)
- [ ] WhatsApp contact field alongside local activity logging

---

## Community

- **Discussions:** [github.com/900Labs/900CRM/discussions](https://github.com/900Labs/900CRM/discussions) — ask questions, share ideas, show what you have built
- **Issue Tracker:** [github.com/900Labs/900CRM/issues](https://github.com/900Labs/900CRM/issues) — report bugs, request features
- **Security:** See [SECURITY.md](SECURITY.md) for how to report vulnerabilities privately

---

## 900 Labs Ecosystem

900CRM is part of the growing 900 Labs open infrastructure suite:

| Tool | Description | Status |
|---|---|---|
| [900PDF](https://github.com/900-labs/900pdf) | Offline-first PDF viewer and editor | Released |
| **900CRM** | Offline-first CRM for developing nations | Release readiness in progress |
| More coming | Accounting, invoicing, inventory — and more | Planned |

Every tool in the 900 Labs suite shares the same principles: offline-first, local data, permissive license, no cloud dependency.

Visit [900labs.com](https://www.900labs.com) to learn more.

---

## License

900CRM is licensed under the **Apache License, Version 2.0**.

This means you are free to use, modify, and distribute 900CRM for any purpose — including commercially — as long as you include the license notice. The Apache 2.0 license also includes an explicit patent grant from all contributors.

See the full [LICENSE](LICENSE) file for details.

---

## Acknowledgments

900CRM stands on the shoulders of outstanding open-source projects:

- **[Tauri](https://tauri.app/)** — the framework that makes small, fast, secure desktop apps possible
- **[Svelte](https://svelte.dev/)** — a frontend framework that respects the user's hardware
- **[SQLite](https://www.sqlite.org/)** — the world's most deployed database, public domain, the right choice for local-first software
- **[Rust](https://www.rust-lang.org/)** — a language that makes systems programming safe and accessible

Most importantly, this project is dedicated to the entrepreneurs, sales teams, NGO workers, and small business owners in communities with limited connectivity who deserve the same quality tools as anyone else. You are not an afterthought — you are the reason this exists.

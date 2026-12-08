# Changelog

All notable changes to **ReceiptLens** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.5.0] - 2026-12-08

### Added
- **Milestone 5 (Chat, Export, Share Links, Seed, README)**:
  - Implemented `src/lib/agent/chat.ts` with `MAX_AGENT_STEPS = 8`, supporting both `MOCK_MODE=true` deterministic intent routing and live Anthropic tool-use (`claude-sonnet-5-5`).
  - Added `/api/workspaces/[id]/chat`, `/api/workspaces/[id]/share`, and `/api/share/[token]` endpoints plus read-only `/share/[token]` page using `crypto.randomBytes(24).toString('base64url')` tokens.
  - Added CSV and print-ready HTML exports to `/api/workspaces/[id]/report?format=csv|html`.
  - Created `src/db/seed.ts` to populate the **Paris & Tahoe Offsite** demo workspace from all 8 fixtures, and `README.md` with a 4-command `MOCK_MODE=true` quickstart.

## [0.4.0] - 2026-12-08

### Added
- **Milestone 4 (Splitting, Report, Settlement)**:
  - Added `/api/receipts/[id]/split` and `/api/workspaces/[id]/report` endpoints.
  - Built `src/components/ReportAndSplit.tsx` supporting all 5 split modes (`equal`, `only_these_people`, `percentage`, `shares`, `exact`), minimal-transaction settlement transfers, member net balances, category/day breakdowns, and local FX rate management.

## [0.3.0] - 2026-12-08

### Added
- **Milestone 3 (Upload and Review UI)**:
  - Added `/api/workspaces`, `/api/workspaces/[id]`, `/api/receipts/ingest` (with 10 MB upload limit and MIME validation), and `/api/receipts/[id]` endpoints.
  - Built `src/app/page.tsx`, `src/components/UploadPanel.tsx`, `src/components/ReviewQueue.tsx`, and `src/components/ChatPanel.tsx` with drag-and-drop multi-file upload, paste-text input, low-confidence amber highlighting, keyboard navigation (`↑`/`↓`, `J`/`K`), inline edits logged to `edits_log`, duplicate merge action, and `retain_images` toggle.

## [0.2.0] - 2026-12-08

### Added
- **Milestone 2 (Extraction & Validation Loop with MOCK_MODE)**:
  - Created 8 receipt fixtures in `fixtures/receipts.json` (restaurant with tip, fuel, foreign-currency hotel, crumpled/low-quality, duplicate, refund, handwritten, multi-page PDF).
  - Implemented `src/lib/agent/schemas.ts` (Zod schemas), `src/lib/agent/extractor.ts` (`MOCK_MODE=true` fixture + fallback parser, Anthropic `claude-sonnet-5-5` vision/PDF with `<untrusted_receipt_data>` prompt-injection delimiters and exponential backoff), `src/lib/agent/tools.ts` (all 8 tools with `agent_runs` logging), and `src/lib/agent/pipeline.ts` (single arithmetic validation retry + flag evaluation).
  - Added integration test suite `src/lib/agent/__tests__/pipeline.test.ts`.

## [0.1.0] - 2026-12-04

### Added
- **Milestone 0 & 1 (Governance, Schema, Money Library, Tests)**:
  - Created `agent.md` and `changelog.md` at the repo root.
  - Scaffolded Next.js 14 (App Router), TypeScript, Tailwind CSS, Vitest, and Drizzle ORM schema (`src/db/schema.ts`) with all 10 tables (`workspaces`, `members`, `receipts`, `line_items`, `splits`, `flags`, `edits_log`, `fx_rates`, `agent_runs`, `share_links`).
  - Implemented pure integer minor-unit money library (`src/lib/money/index.ts`) and 11 unit tests (`src/lib/money/__tests__/money.test.ts`).

### Changed
- Replaced `better-sqlite3` with Node's built-in `node:sqlite` (`DatabaseSync`) wrapped in a Drizzle `BetterSQLiteSession` adapter (`src/db/index.ts`) to avoid native C++ compilation issues on Node 26 / Windows while keeping synchronous SQLite semantics.

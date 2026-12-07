# Care Swipe

Care Swipe is a local, mobile-first review queue for healthcare providers. It presents dental, health, and vision options as a fast swipe deck so a user can approve, pass, or prioritize providers before appointment booking work begins.

## Commands

- `npm install` — install pinned dependencies
- `npm run dev` — Vite dev server on port 5180 (strict port)
- `npm run build` — production build
- `npm run typecheck` — TypeScript validation (`tsc --noEmit`)
- `npm run fo -- <cmd>` — Wajo/Fo MCP CLI, for example `npm run fo -- list` or `npm run fo -- ask "..." --new`

## Repository and sync

The project is a git repository with `origin` at `git@github.com:krish0307/care-swipe.git`. `data/providers.json` is tracked intentionally: Devin Cloud automations read and update it while reviewing provider availability and booking outcomes.

When the dev server can resolve `origin` and `CARE_SWIPE_GIT_SYNC` is not `0`, the API plugin synchronises that file:

- `GET /api/providers` pulls with `git pull --rebase --autostash` at most once every 30 seconds before reading the local file. Pull failures never break the local API.
- Successful PATCH writes are debounced for 4 seconds, committed as `Care Swipe <care-swipe@localhost>`, rebased and pushed to `origin/main`. Only `data/providers.json` is included in these automatic commits.
- Git operations are serialised. Rebase conflicts are aborted, the local file is preserved and a warning is printed.
- Set `CARE_SWIPE_GIT_SYNC=0` to run entirely locally.

The Deck view refetches every 30 seconds; Shortlist refetches every 5 seconds and the app refetches on window focus.

## Data and privacy

Provider records live in `data/providers.json` and are tracked so local UI state and cloud automations share one source of truth. `data/member.local.json` is private and must never be tracked, printed or copied: it contains member identity and insurance details. Never commit DOB, member/subscriber IDs, personal callback phone numbers or similar member identifiers to the repository. Provider office phone numbers and scheduling metadata in `data/providers.json` are operational data, but keep member-identifying details out of notes and commit messages. Local-only files matching `data/*.local.*` are gitignored.

If `data/providers.json` is missing, the dev-server plugin copies `data/providers.sample.json` to it on startup.

## Fo / Wajo MCP CLI

`scripts/fo.mjs` is a dependency-free Node 22 MCP client. Authentication comes from `WAJO_API_KEY` or `~/.config/wajo/api_key`; the key is never printed.

Common commands:

- `npm run fo -- tools` / `npm run fo -- tools --platform`
- `npm run fo -- list`
- `npm run fo -- get <conversationId>`
- `npm run fo -- ask "message" [--conversation <id>] [--new]`
- `npm run fo -- reply [--conversation <id>] [--wait <0-40>]`
- `npm run fo -- wait [--conversation <id>] [--max-minutes 10]`
- `npm run fo -- webhooks`
- `npm run fo -- register-webhook --url <https url> --name <name> [--events conversation.reply,schedule.fired]`
- `npm run fo -- test-webhook <id>` / `npm run fo -- delete-webhook <id>`

Webhook registration secrets are redacted unless `--show-secret` is passed. Store any needed secret in local secret storage, never in the repository.

## Fo call review workflow

Cloud review sessions should follow `.devin/skills/review-fo-calls/SKILL.md`. That skill defines how to audit Fo's availability-check calls, correct incomplete or wrong reports and write verified results into `data/providers.json`. Do not edit that skill or `data/plan-facts.json` unless explicitly asked.

## Local API

The Vite dev server exposes file-backed JSON endpoints:

- `GET /api/providers` — return the full provider array
- `PATCH /api/providers/:id` — merge `{ "status": ..., "notes": ... }`, set `updatedAt`, atomically rewrite the JSON file, and return the updated record

Unknown IDs return 404. Invalid statuses return 400. Valid statuses are `pending`, `approved`, `priority`, `passed`, `calling`, `booked`, and `failed`.

## Status lifecycle

- `pending` — in the swipe deck
- `approved` — user swiped right / Book
- `priority` — user swiped up / Top pick
- `passed` — user swiped left / Pass
- `calling` — set externally by the assistant while contacting the provider
- `booked` — set externally by the assistant after an appointment is secured
- `failed` — set externally by the assistant if contact or booking fails

Only user decisions (`approved`, `priority`, `passed`) move items out of the deck. Operational statuses (`calling`, `booked`, `failed`) are set externally in `data/providers.json`; the UI reflects them through polling and focus refreshes.

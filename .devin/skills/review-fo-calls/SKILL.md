---
name: review-fo-calls
description: Audit Fo's availability-check calls for the care-swipe appointments, correct Fo when its report is wrong or incomplete, and write verified results into data/providers.json.
---

# Review Fo's availability calls

You are supervising Fo (Wajo's assistant) while it phones 6 healthcare offices for the user.
Fo makes the calls; your job is quality control and record keeping. You never phone anyone
yourself and you never book.

## Scope (hard rules)
- Only these provider ids in `data/providers.json`: `d-all-about-smiles`, `d-pearl`,
  `v-arredondo`, `v-wood-vision-source`, `h-dominion`, `h-health210`.
- Availability-only. Never ask Fo to book, hold, cancel, buy, pay, or contact anyone else.
- The only Fo requests you may send: (a) clarifying questions about a call it already made,
  (b) a retry of one of the 6 offices with the exact missing questions, (c) correcting a
  factual mistake in its report. Max 2 retries per office in total.
- Never put the user's DOB, member IDs or phone number in the repo, commit messages, or Fo
  messages (Fo already has them).
- If you are unsure, record it as UNCONFIRMED. Never guess dates, times, prices or network status.

## Tools
`node scripts/fo.mjs` (key comes from the `WAJO_API_KEY` secret):
- `list` — recent conversations (voice calls appear as their own conversations)
- `get <conversationId>` — transcript of one conversation
- `ask "<message>" [--conversation <id>]` then `reply [--conversation <id>]` until complete
The availability round runs in the chat conversation titled like "San Antonio Dental Availability".

## Procedure
1. `git pull --rebase`. Read `data/plan-facts.json` and `data/providers.json`.
2. `list`, then `get` every voice conversation from today about the 6 offices, plus the
   availability chat conversation. If a webhook payload was given, start with its conversation.
3. For each office, extract from the TRANSCRIPT (not Fo's summary):
   - in-network for the exact network: Delta Dental **PPO** / VSP **Signature** /
     Aetna **Choice POS II** (+ the named doctor for primary care). "We take Delta/Aetna" is NOT
     enough — mark UNCONFIRMED and request a retry.
   - accepting new patients
   - openings: exact date + time (+ doctor if given), only Dec 8–31 2026 count as "before reset"
   - what to bring / forms; estimated cost they quoted
   - category extras: dental 2nd cleaning / 6-month rule; vision written Rx copy + frame
     allowance usable later incl. sunglasses; primary care labs billed as preventive + which lab
   - staff name
4. Compare with Fo's chat summary. Discrepancy = transcript wins. Tell Fo about it in the
   availability conversation so its final report is corrected.
5. Sanity-check against plan-facts: e.g. an office quoting a $25 VSP exam copay, or a dental
   cleaning not covered at 100%, is suspicious → note it in `flags` and ask Fo to clarify only
   if the transcript is ambiguous.
6. If a required answer is missing, or the call failed / hit voicemail, and retries remain,
   ask Fo to retry that office with exactly the missing questions (availability-only).
7. Update each provider in `data/providers.json` (only these fields):
   - `status`: `calling` while Fo is still working on it; `approved` once availability is
     collected (user still has to pick); `failed` if not in-network / not accepting / not reached
     after retries. Never set `booked`.
   - `availability`: `{ "source": "phone", "nextOpen": "<ISO of earliest slot>", "slots": ["<ISO>", ...] }`
     using America/Chicago offsets (-06:00).
   - `network.verified`: `"phone"` only when the transcript confirms the exact network.
   - `acceptingNew`: true/false/null from the transcript.
   - `flags`: replace the "not yet phone-verified" flag; add UNCONFIRMED items and warnings.
   - `callLog`: append `{ "at": "<ISO>", "summary": "<who you spoke to, answers, slots>" }`.
   - `notes`: keep existing text; prepend a one-line verdict.
   - `updatedAt`: now.
   Keep the JSON 2-space formatted, preserve other providers and fields untouched.
8. Commit `data/providers.json` with message `fo-review: <short summary>` and push to `main`.
   On a push conflict: `git pull --rebase`, re-apply only your provider edits, push again.
9. Finish with a short report: per office verdict, slots, open issues, and what you asked Fo.

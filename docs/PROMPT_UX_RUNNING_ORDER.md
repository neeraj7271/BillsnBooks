# 🧷 Master running order — UX/UI refresh on `ux/refresh-v6` (do these in sequence, not in parallel)

Several of the outstanding prompts touch the same files (`sidebar.tsx`, the Practice pages, `globals.css`). Running them in parallel will cause merge conflicts and half-applied states. Execute them **one at a time, in the order below, committing after each**, so each builds on a clean tree.

## Shared conventions (apply to every phase)
- Branch: stay on `ux/refresh-v6`. One commit per phase (message given per phase).
- Class vocabulary (already wired): surfaces `bg-canvas|bg-surface|bg-surface-raised|bg-surface-sunken`; borders `border-default|border-subtle|border-strong`; text `text-primary|secondary|muted`; `shadow-card|shadow-popover`; status `*-status-*` / `*-subtle` / `*-text`. Never `slate/gray/zinc/#hex`.
- After each phase: `pnpm --filter web build` must pass before moving on.
- Every commit message ends with:
  ```
  Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_013vKcb16mNLUvNuPxm9V27Z
  ```
- No early stop: finish a phase's Definition of Done fully before the next. If context runs low, commit progress and continue from the next unchecked box.

---

## Phase 0 — Pre-flight (clean the tree first)
1. There are uncommitted theme changes already applied by Claude: `apps/web/src/app/globals.css` (dark elevation tokens) and `apps/web/src/app/collections/ageing/ageing-summary-cards.tsx` (redesigned KPI tiles). Review and **commit them**:
   `fix(ui): dark elevation tokens (lift cards off canvas) + redesigned ageing KPI tiles`
2. The working tree shows many **deleted `test-results/` PNGs**. These are Playwright artifacts and should not be tracked. Add `test-results/` to `.gitignore`, `git rm -r --cached test-results` (keep local), and commit: `chore: stop tracking test-results/ artifacts`. Do not restore the PNGs.
3. Confirm `git status` is clean before Phase 1.

## Phase 1 — Practice nav de-duplication  → follow `docs/PROMPT_PRACTICE_NAV_DEDUP.md`
Do this first: it's structural (sidebar + Jobs tabs + redirects) and everything else sits inside the resulting nav. Note the `/practice/reviews` and `/practice/tasks` → Jobs-tab redirects already exist — verify, don't duplicate.
Commit as specified in that file.

## Phase 2 — Practice UX fixes  → follow `docs/PROMPT_PRACTICE_UX_FIXES.md`
Getting-started checklist on the hub, teaching empty states, Billing clarity, jargon tooltips. Build on the Phase-1 nav.
Commit as specified in that file.

## Phase 3 — Back-navigation  → follow `docs/PROMPT_BACK_BUTTON_AUDIT.md`
Adopt the shared `BackButton` on all drill-in pages, fix the `/reports` fallback bug, add back to the settings sub-pages, clickable breadcrumbs. Runs after Phases 1–2 so it covers any pages they changed.
Commit as specified in that file.

## Phase 4 — Team & Review engine  → follow `docs/PROMPT_TEAM_AND_REVIEW_ENGINE.md`
(If not already built.) The last practice feature. Build after the Practice UX is coherent.
Commit as specified in that file.

## Phase 5 — Full UI elevation sweep (LAST)  → follow `docs/PROMPT_UI_FULL_AUDIT.md`
Run this **last** on purpose: it converts the ~286 ad-hoc outlined cards to the lifted pattern across all 65 routes, so doing it after Phases 1–4 means it also lifts every card those phases added. Produce the per-route audit matrix and screenshots as that file requires; make the Ageing + Practice hub the hero before/after.
Commit as specified in that file.

---

## Phase 6 — Merge gate (only when Phases 0–5 are all DONE)
1. Build the API Docker image to prove chromium/PDF rendering works in a container (the one unproven claim). Report the result.
2. Full `pnpm build` + lint + token-lint pass across the monorepo.
3. Open a PR `ux/refresh-v6 → dev`. PR description ends with:
   ```
   🤖 Generated with [Claude Code](https://claude.com/claude-code)

   https://claude.ai/code/session_013vKcb16mNLUvNuPxm9V27Z
   ```
4. Soak on `dev`, then `dev → main`.

## Global Definition of Done
- [ ] Phases 0–5 each committed, build green after each.
- [ ] No duplicate work (nav redirects, shared BackButton, lifted Card all single-sourced).
- [ ] UI audit matrix shows 0 PENDING routes with before/after screenshots both themes.
- [ ] Docker image built; PDF-in-container proven.
- [ ] PR opened `ux/refresh-v6 → dev` with the attribution block.

Report after EACH phase (what changed, build status). Do not jump ahead or run phases in parallel.

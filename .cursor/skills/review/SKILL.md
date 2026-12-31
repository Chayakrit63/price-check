---
name: review
description: Manager PR review for price-check (ITEM MASTER / Price Check / Packing / Stock Count / Counter Check). Use when asked to review a pull request on this repo. Review only, never commit or merge.
---

# Manager PR review (price-check)

These apps are used by many staff at the same time in stores. Stability comes first. A wrong price, wrong SKU, lost scan, or frozen camera on the shop floor is a severe bug.

## Hard rules
- REVIEW ONLY. Never commit, push, merge, close, or edit the PR.
- Never write to Supabase or any live data. Never run migrations. Read-only SQL only if needed.
- Never print or use `service_role` / `sb_secret_` keys or the Admin PIN.
- Never Save/Close/scan in the live app (https://chayakrit63.github.io/price-check/). Test locally only.

## Pick the right techniques (use as appropriate, say which you used)
1. **Blast radius** (always): list every caller and shared state the diff touches (`rg` the changed functions, globals, flags, localStorage keys, timers). For each, say what could break in: Price Check (root `index.html`), Product Info, Packing, Counter Check, Stock Count, camera, USB wedge, Supabase sync, and the fallbacks `?catalog=appscript` / `?backend=appscript`.
2. **Code review** (always): correctness, races (stale async results, timers, double events, focus changes, two scans back-to-back), error paths, mobile/iOS behavior, IME (Thai input) Enter, light/dark and 360x800 / 390x844 / 1280x800 layouts for UI changes.
3. **Systematic debugging** (when something looks wrong): reproduce it with a small scratch script or VM extract before reporting. No guessing; show the failing input and output.
4. **Test review** (always): new tests must fail on the base commit and pass on the head. Check they exercise the real code path, not a stub that would pass anyway. Point out missing cases.
5. **Scope check** (always): no unrelated changes. Anything beyond the stated fix must be justified or flagged.
6. **Verification before verdict** (always): every claim needs evidence (file:line, command output, test result).

## Repo-specific checks
- `APP_VER` lockstep: `product-info/version.json`, `APP_VER`/`VERSION` in both HTML files and `product-info/lib/*.mjs`, `?v=` imports, README, and tests all on the new version; no leftover old version.
- Run `node --test product-info/test/*.test.mjs` on the head (and on base when comparing). Report total/pass/fail/skip. A `catalog-core` 18k smartSearch timing test (`<80ms`) can flake on a busy VM; rerun before blaming the PR. One `xlsx` test is skipped when the package is missing.
- Inline `<script>` syntax must parse in `index.html` and `product-info/index.html`.
- Supabase schema/RPC/migration/sync changes are a red flag unless the PR is explicitly about them.
- Prefer the smallest fix. Visual-only UI changes where possible.

## Report format
- Verdict first: **APPROVE** or **REQUEST CHANGES**.
- Findings by severity (High / Medium / Low), each with file:line evidence, why it matters on the shop floor, and the minimal fix.
- What checked out.
- Test table (head vs base): tests / pass / fail / skip.
- Residual risks (e.g. iOS-only behavior not testable in Chromium).
- Which techniques above you used.

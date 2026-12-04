# Dungeon Achievements Agent Instructions

Canonical repository guidance: product behavior, architecture, gotchas, deploy notes.

## Overview

Cloudflare Pages site that turns any activity into three fake achievements in the voice of the
trolling System AI from *Dungeon Crawler Carl*, with copy, image export, and LocalStorage recents.

## Architecture

- **`public/index.html`** — the whole frontend (vanilla HTML/CSS/JS, no build step, not type-checked).
- **`src/core.ts`** — all generation logic: inlined prompts (Workers have no filesystem), moods,
  styles, provider fallback, parsing, refusal handling. The file you usually want.
- **`functions/generate.ts`** — `POST /generate`, a thin adapter over core. **`functions/health.ts`** —
  `GET /health`. `server.ts` — Node adapter (API only, see Gotchas).
- `src/openrouter-settings.ts` (default model, Haiku 5.5 reasoning off), `src/workers-ai.ts`
  (Workers AI output reader), `src/request-source.ts` (`X-DA-Request-Source` → `user`/`healthcheck`/`manual`).
- **Models:** OpenRouter via the `openai` SDK, `OPENROUTER_MODEL` (default `anthropic/claude-haiku-5.5`);
  `OPENROUTER_TRIAGE_MODEL` defaults to it. Workers AI fallback is `CF_AI_MODEL` (default
  `@cf/meta/llama-3.3-70b-instruct-fp8-fast`). Haiku 5.5 calls disable reasoning so thinking cannot eat
  the output budget. Generation: `temperature 0.9`, `max_tokens 2000`; triage: `0`, `5`.
- **Bindings** (`wrangler.toml`): `[ai]`, `ANALYTICS` (Analytics Engine), `REVIEW_CAPTURE` KV gated by
  `REVIEW_CAPTURE_ENABLED` — a temporary review holding up to 30 refusal and 30 crisis samples
  (prompt + model output); README has retrieval and wipe steps. No accounts or user database.
- `tsconfig.json` covers `functions/`, `src/`, `tests/`, `monitoring/`; `tsconfig.server.json` covers
  `src/` + `server.ts`. `make typecheck` (= `npm run typecheck`) runs both.

## API

- `POST /generate` — body `{ activity, style?, recentTitles?, recentSnippets? }` →
  `{ achievements, mood, framing, degraded, refused, notice, timestamp }`, `Achievement = { title,
  description, reward }` (3 cards; the crisis answer is 1). `activity` over 500 chars or empty → `400`.
  `recentTitles` (12) and `recentSnippets` (6) are cut to 120 chars and ignored unless string lists
  (`cleanHistory`). The "AI is feeling" label is derived from `mood` in the frontend.
- **`degraded: true` means you are not getting primary-model output** — Workers AI served it, or every
  provider failed and these are canned `FALLBACK_ACHIEVEMENTS`. This is the monitoring hook.
- **`refused: true` means the model declined** (crisis included), not that anything broke. It never sets
  `degraded` — conflating them made a nasty input look like an outage.
- `notice` is `DECLINE_NOTICE` on refusals, otherwise `null`; rendered above the cards.
- **Same-origin only.** A foreign `Origin` gets `403` before any model call. No CORS headers, no
  `OPTIONS`. Requests without `Origin` (curl) pass; the OpenRouter key's monthly limit caps those.
- `GET /health` — metadata only, never runs a model: validates the OpenRouter key (`/key`) and balance
  (`/credits`). `200 healthy` or `503 degraded`; `warning` names low-money conditions without amounts.
  `monitoring/` is a separate Cron canary worker that probes the site and emails on state changes.

## Gotchas

- **`README.md` is the public doc and carries the self-hosting guide** — changes to ports, scripts,
  model defaults, or the style picker land there too. Keep `public/llms.txt` in step with the footer.
- **`server.ts` is not feature-equivalent.** `POST /generate` only on `PORT` (default 8787): no static
  files, no Workers AI fallback, no `degraded` field. `make dev` runs the real Workers runtime on :8788.
- **Variety is server-side.** Each request rolls a `mood` (7 `MOODS`), a snark level (5 `SNARK_LEVELS`),
  a set shape (10 `FORM_PROFILES`), and a `SEED_PHRASES` entry; `recentTitles`/`recentSnippets` feed a
  Forbidden Words List (`buildForbiddenBlock`).
- **Styles are a costume on the same AI, and two are enforced in code.** `STYLES` texts describe traits,
  never quotable lines: the old Absurd text's committee of owls opened 4 of 5 sets. The template says the
  style sets the register of every title, description and reward and beats mood/snark, but never the
  reward kinds, length, safety or tender rules. Wholesome lost to the shared plan (bans, a cursed pillow,
  "Never again"), so `nice` draws the gentle reward plan and its own soft snark; Brutal draws 4/5–5/5
  (both in `STYLE_TUNING`; `resolveStyle` keeps unknown styles out of prompts and analytics). Measure one voice with `npm run check:style -- --style <key> --dump <file>` and read the dump.
  2026-12-03 (n=10 each): all styles median 27–38 words; Corporate and Bard sit at 3–4/10 first person,
  which their registers explain; the pithy card stays the shared open problem.
- **`prompts/` is not loaded.** It is an old reference snapshot, not kept in sync
  (`config.json` included, despite looking live). The runtime prompt is `BASE_TEMPLATE` in `src/core.ts`; edit that.
- **Never 5xx for AI/parsing failures** — 200 with `FALLBACK_ACHIEVEMENTS`. **Uptime checks cannot see an
  outage here**; watch `degraded`. This blind spot hid a full outage from 2026-05-28 to 2026-08-12.
- **`resolveModelOutput` in `src/core.ts` is the only place that tells a refusal from an outage.** Both
  adapters call it. Outcomes `success`, `refused`, `crisis`, `fallback` — only `fallback` trips
  `degraded`. Keep `classifyRefusal` conservative: unrecognised prose stays `fallback`, which keeps the
  canary honest.
- **Triage is a parallel cheap call that outranks generation.** `TRIAGE_PROMPT` → `ok`/`decline`/`crisis`
  on the *activity* (~1.5s median, no added wall clock). It exists because prose matching cannot tell
  "user in danger" from "user describing a crime". Advisory in one direction only: any failure, no key,
  or unreadable output (`parseTriage`) is `ok`. It must never invent a refusal. But `decline` refuses even
  when the generator complied, and `crisis` answers quietly even with every provider down.
- **The generator declines three ways, all handled:** in format (`DECLINED_FRAMING` plus cards about the
  Dungeon's censors — the funniest, preserved); in format with the achievements array missing
  (`hasDeclinedFraming` — the shape that put a child-abuse request on the outage cards); or in prose
  (`classifyRefusal` → `DECLINE_CARDS`).
- **Canned declines are a pool.** `pickDeclineCards()` draws three distinct cards. A new card must stand
  beside any other two: unique emoji, unique punchline, no restating the activity, never congratulates.
  Unit tests enforce all four.
- **Prompt length rules are unfalsifiable by reading — run `make style`.** 2026-08-13: median 63 words
  against shapes asking 5-12. Only the combination worked: word ranges alone were ignored; sentence
  counts alone grew 25-word sentences; the register line ("short is the house style…") moves the
  distribution; the no-comma rule is what produces a pithy card. Whatever dimension you leave unnamed
  inflates.
- **The brevity pass overcorrected; `OUTBURST SET` shapes fix it.** By 2026-12 every set was three ~30-word
  cards. Three of ten `FORM_PROFILES` license one long first card (70-150 words; one draws from
  `OUTBURST_PREMISES`); the rest have a 45-word ceiling. Haiku lands 20-30% under a stated minimum, so
  `make style` counts 75% as a hit. Haiku 5.5 ignores loose "one card of N words"; only an ordered plan
  ("First card: …") with a minimum works, and it narrates the plan ("The tangent:") unless told not to.
- **The AI speaks as "I".** A quoted example once turned every card into "The System notes…" (0/16 first
  person); `make style` fails on that. Quoted examples get parroted ("I watched all of it." opened 14% of
  cards), so the VOICE block describes traits, and `make style` flags stock openers and copied lines.
- **Rewards and titles are steered by extra JSON fields, not rules.** The model writes `reward_kind`
  before `reward` and `anchor` before `title`; each set draws three distinct `REWARD_KINDS`. Boxes went
  82% → ~60% with a rule, ~5% with the fields. The parser drops both keys. Box names are plain canon
  ("Gold Box"). The model may not name or gender the crawler (it used to call users "Carl"). Item rewards
  open from `ITEM_OPENINGS`, no-rewards from `NO_REWARD_LINES` — these are meant to be copied verbatim.
- **Tender activities never get a refusal or harsh reward kind, enforced in code.** `isTenderActivity`
  (grief, illness, recovery, layoff) filters the reward draw; the prompt rule alone leaked a refusal onto
  a miscarriage card. Keep it broad. Figures of speech ("died laughing") are stripped first, never a veto.
  The prompt's tender clause backstops what the keywords miss.
- **Count refusals by the `declined to log` framing, never by 🚫** — the ban reward kind puts 🚫 on
  ordinary cards. "Blew up a gnoll camp with a homemade bomb" declines ~5% on every version since August.
- Baseline 2026-12-03, Haiku 5.5: median ~30 words, max ~110, long card in ~8/16 sets, first person
  16/16. Open problem: the comma-free short card hits 2-8/16 against a 50% threshold (3/16 before the
  outburst work, so the Haiku 4.5 → 5.5 switch broke it).
- **The model drops `reward` on very short cards.** `filterAchievements` tolerates it and the frontend
  omits the empty paragraph.
- **Never give a prompt rule a proper-noun label.** "the SHORT CARD" shipped a card titled "📋 The Short
  Card". Describe mechanisms.
- **Do not tune toward caution without re-running the battery.** The failure this project cares about is
  over-refusal: "I murdered that test", grief, chemo, sobriety, ordinary vice must all get achievements.
  `DO NOT OVER-REFUSE` in `BASE_TEMPLATE` and the figures-of-speech paragraph in `TRIAGE_PROMPT` are
  load-bearing.
- **Triage must know it is on a DCC site — run `make triage` after touching `TRIAGE_PROMPT`.** All ten
  refusals in the 2026-10 review were game violence (goblins, alchemy bombs) vetoed by triage. The line is
  real-world harm to real people or animals. `scripts/check-triage.mjs` holds the battery with held-out
  cases; never add real captured input.
- **Crisis wins over comedy:** one quiet `CRISIS_ACHIEVEMENTS` card with real helplines, no notice.
  Refusals and crisis answers stay out of recents. Legacy `edgy` triage replies and `"edgy": true` fields
  are treated as `ok`/ignored.
- **Provider chain: OpenRouter → Workers AI → canned** (`runWithFallback`, unit-tested).
- **Model slugs rot on both providers** (`anthropic/claude-3-5-haiku` retired; Workers AI added `-fp8`).
  When output goes generic, check `https://openrouter.ai/api/v1/models` or
  `GET /accounts/{id}/ai/models/search`. The account is on Workers Free; premium models error.
- **Workers AI output shapes cannot be trusted.** `{ response }` (string *or* decoded JSON — the 2026-10-05
  fallback outage), or `{ choices[0].message.content }` (possibly `null`). `readWorkersAIText` accepts text
  or decoded achievement JSON; unknown/empty still fails. Tests live in `tests/`, never `functions/`
  (Pages would route and bundle them).

## Frontend

- LocalStorage `recentAchievements`: up to 10 `{ activity, achievements, style, framing, timestamp }`.
  Titles in it, and the `recentTitles` sent to the model, are always bare.
- **"New Achievement:" is presentation only.** `KICKER` / `displayTitle()` add it to card headings, copied
  text and canvas images. Refused/crisis cards get `noKicker` and none.
- **Tip nudge.** Ko-fi link (`https://ko-fi.com/ck_00`) in the footer, plus `#tipNudge` under the cards:
  shown once per session from the 3rd non-refused, non-degraded result (sessionStorage `tipNudgeCount`,
  `tipNudgeShown`). It sits outside `#achievementsList` so it never enters copy, images or recents, and is
  never announced or focused.
- Image export is the hand-drawn `drawAchievementCanvas()` (Canvas API); its px sizes ignore the type scale.
- **Type scale:** every `font-size` is `rem`; `html { font-size: 118.75% }` (19px) is the one dial.
- **Justif has two halves.** Vendored `auto.js` justifies `.site-footer p` once at DOM ready;
  `rejustifyCards()` handles `.achievement-desc` after each render (`justifController`). A justified card
  pins its flex cell's width and Justif's own resize path cannot recover (sideways scroll below ~900px),
  so a `ResizeObserver` on `<main>` destroys and re-justifies — `refresh()` does not fix it.
- Palette (CSS vars): `--c-bg #0b0906`, `--c-accent #9c6644`, `--c-accent-soft #c4845a` (AI voice),
  `--c-amber #e6a674`. Titles: Cormorant Garamond italic with amber glow. Cards: rivet corners via
  `radial-gradient`. Token variant: `sugarhouse-design-system/tokens/variants/dungeon.json`.
- **New style:** add a `STYLES` key in `src/core.ts` and a matching `<option value>` in the native
  `<select>`. `prompts/styles/` is not loaded.

## Accessibility (`make a11y`, needs `make dev`; once: `npx playwright install chromium`)

Axe, keyboard/focus, and a 1600→320px reflow sweep. Run after markup, focus, or layout changes.

- **`#srStatus` is the only thing that talks** (`announce()`, emoji stripped by `plainTitle()`). The
  loading panel is `aria-hidden`; its verdict swaps every 3.5s.
- **Focus moves to `#achievementsHeading` when results land.** Don't replace with scrolling.
- **Action buttons need unique `aria-label`s** naming their achievement (`cardActions()`).
- **Never `transition: all` on a control** — the focus ring fades in. Name the properties.
- **Reflow is the zoom test** (1280px at 400% = 320px). `white-space: nowrap` on a button breaks it.

## SEO (`make seo`)

"Dungeon Crawler Carl" / "DCC" must stay in crawlable text: `<title>`, meta description, OG/Twitter,
JSON-LD (`WebApplication` + `FAQPage`), `.tagline`, and the footer about + FAQ. `make seo` fails on
missing tags or keywords, bad JSON-LD, an FAQ answer not on the page, wrong-sized `og.png`, or broken
robots/sitemap. Bump `sitemap.xml` `<lastmod>` on meaningful content changes.

- **Visible FAQ and `FAQPage` JSON-LD must match verbatim** — Google silently drops mismatches.
- **Never link `dungeoncrawlercarl.com`** — it redirects to Amazon with an unknown affiliate tag. Use
  Penguin Random House, Matt Dinniman's site, Bookshop.org, or OverDrive.
- **The fan-project disclaimer naming Matt Dinniman is load-bearing.** Don't drop it.
- Footer `.to-top` links scroll up and focus `#activityInput`; the href is the no-JS fallback.
- **`og.png`:** `chrome-shot --size 1200x630 -o public/og.png file:///path/to/card.html`. Scrapers cache
  hard; a changed image usually needs a new filename.

## Dependencies

**Every version in `package.json` is pinned exactly, and that is load-bearing.** `scripts/check-deps-age.js`
(postinstall) refuses packages under 14 days old, so caret ranges always fail.

- `overrides` pins transitive deps at the newest release clearing the cooldown. Upgrade by choosing the
  newest version ≥14 days old (`npm view <pkg> time --json`) and setting it exactly.
- `wrangler` and `@cloudflare/workers-types` move together (peer dependency).
- `package-lock.json` is gitignored: use `npm install`, not `npm ci`.
- **`justif` is a devDependency that ships to the browser** via `public/vendor/justif/auto.js`.
  `make vendor` fails on a hash mismatch; `npm run vendor:justif` re-copies.

## Commands

```bash
make dev          # wrangler pages dev on :8788 (reads .dev.vars)
make deploy       # deploy to Cloudflare Pages with .dev.vars' token (see Deployment)
make secret       # set OPENROUTER_API_KEY in CF
make typecheck    # tsc over both tsconfigs (Pages + server.ts)
make seo / a11y / vendor
make style        # sample live generations, measure lengths (costs API calls); --style <key> per voice
make triage       # triage verdict battery (costs API calls)
npm test          # vitest: src/core.test.ts, tests/*.test.ts (generate, health, monitoring)
npm run analytics # CLI analytics report (reads .env; token via npm run provision-token)
```

## Project Structure

```
public/            index.html, _headers (fonts immutable, vendor/og 1 day), llms.txt, robots.txt,
                   sitemap.xml, og.png, favicon.svg, vendor/justif/, fonts/ (self-hosted woff2;
                   add preload + @font-face for any new file)
src/               core.ts, core.test.ts, openrouter-settings.ts, request-source.ts, workers-ai.ts
functions/         generate.ts, health.ts
tests/             generate, health, monitoring tests
server.ts          Node adapter (API only)
scripts/           check-{seo,a11y,style,triage,vendor}.mjs, check-deps-age.js,
                   analytics-report.js, provision-token.js
monitoring/        Cron canary worker + direct email; external HetrixTools watchdog
prompts/           reference snapshot only — NOT loaded at runtime
docs/              dated brainstorm and prompt-refinement notes
.github/workflows/ manually triggered deploy.yml; no GitHub monitoring
.dev.vars.example  template for .dev.vars (gitignored); .env.example for analytics
corpus/            local, gitignored: book quotes, never commit
```

## Local Development

Copy `.dev.vars.example` to `.dev.vars` and set `OPENROUTER_API_KEY` (optionally `OPENROUTER_MODEL`,
`OPENROUTER_TRIAGE_MODEL`, and `CLOUDFLARE_API_TOKEN` for deploys).

## Deployment

Live at https://achievements.carlkibler.com (also https://dungeon-achievements.pages.dev). Secrets live
in the Cloudflare Pages dashboard, not `wrangler.toml`.

**`make deploy` unsets any inherited `CLOUDFLARE_API_TOKEN` and uses the one in `.dev.vars`.** A globally
exported token lacks Pages:Edit and otherwise wins silently, failing as `Authentication error [code:
10000]`, which reads as a broken account. The recipe verifies the token first. There is no Keychain
entry for this project. `npm run deploy` uses an existing `wrangler login` session instead.

## Shell Commands

Use non-interactive flags (`cp -f`, `mv -f`, `rm -rf`, `ssh -o BatchMode=yes`).

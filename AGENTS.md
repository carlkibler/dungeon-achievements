# Dungeon Achievements Agent Instructions

This is the canonical repository guidance. Keep product behavior, architecture, gotchas, and deploy notes here.

## Project Overview

Serverless web app that generates amusing fake achievements in the style of the trolling AI from "Dungeon Crawler Carl". Users enter any activity and receive three creative achievements with copy-to-clipboard and local storage for recent generations.

## Architecture

**Cloudflare Pages + OpenRouter:**
- **`public/index.html`** — Single-page frontend (vanilla HTML/CSS/JS, no build step)
- **`src/core.ts`** — all generation logic: prompts, moods, styles, provider fallback, parsing
- **`functions/generate.ts`** — Cloudflare Pages Function; a thin adapter over `src/core.ts`
- **`server.ts`** — Node adapter over the same core (API only, see Gotchas)
- **OpenRouter** — AI provider; model switchable via `OPENROUTER_MODEL` env var (default: `anthropic/claude-haiku-5.5`). `OPENROUTER_TRIAGE_MODEL` overrides the model for the parallel triage call; it defaults to `OPENROUTER_MODEL`. Haiku 5.5 calls explicitly disable reasoning so thinking cannot consume the output budget.

**Key Design Decisions:**
- No account or general user database — successful recents are stored in browser LocalStorage. A temporary review KV holds up to 30 refusal and 30 crisis samples; see README for retrieval and wipe steps.
- Vanilla frontend, zero build complexity
- Prompts inlined in `src/core.ts` (CF Workers have no filesystem access)
- `prompts/` directory kept as source-of-truth reference for prompt editing

**API:**
- `POST /generate` — body `{ activity: string, style?: string, recentTitles?: string[] }` → `{ achievements: Achievement[], mood: string, framing: string, degraded: boolean, refused: boolean, timestamp: string }` where `Achievement = { title, description, reward }` (3, except the crisis answer which is 1). `activity` is capped at 500 chars (`400` past that).
- **`degraded: true` means you are not getting primary-model output** — either Workers AI served the request after OpenRouter failed, or all providers failed and these are the canned `FALLBACK_ACHIEVEMENTS`. This is the monitoring hook; watch it.
- **`refused: true` means the model declined the activity**, not that anything broke. It never sets `degraded` — conflating the two is what made a nasty input look like an outage.
- `notice` is a string or `null` — the disclaimer to show above the cards. See the refusal gotchas below.
- **Same-origin only.** A `POST /generate` whose `Origin` header is not the site's own origin gets
  `403` before any model call, so other websites cannot spend the budget from their visitors'
  browsers. There are no CORS headers and no `OPTIONS` handler. Requests without `Origin` (curl,
  servers) are not affected; the OpenRouter key's monthly limit is what caps those.
- `activity` is capped at 500 chars; `recentTitles` (12) and `recentSnippets` (6) are cut to 120 chars
  each and ignored unless they are lists of strings (`cleanHistory` in `src/core.ts`).
- OpenRouter call uses the `openai` SDK pointed at `https://openrouter.ai/api/v1`; sends `HTTP-Referer` + `X-Title` headers; `temperature: 0.9`, `max_tokens: 2000`.

**Frontend state:**
- LocalStorage key `recentAchievements` — array capped at 10 entries `{ activity, achievements, style, timestamp }`. Examples panel only renders when this key is empty. Temporary refusal/crisis review records live in the `REVIEW_CAPTURE` KV binding, capped at 30 per outcome, until manually wiped.
- `tsconfig.json` covers `functions/**/*` only — frontend JS in `index.html` is not type-checked.

## Gotchas

- **`README.md` is the public-facing doc and is current** (rewritten 2026-08-12; it no longer describes
  the old AWS Bedrock/Lambda/SAM stack). It carries the self-hosting guide, so changes to ports,
  scripts, model defaults, or the style-picker markup have to land there too.
- **`server.ts` is not feature-equivalent to the Pages Function.** It serves `POST /generate` only —
  no static files, no Workers AI fallback, and no `degraded` flag in its response. Don't reach for it
  as a local stand-in for the real site; `make dev` runs the actual Workers runtime.
- **Variety knobs are server-side** — each request rolls a random `mood` (committed for all 3 achievements), a `seedPhrase`, and optionally applies a `recentTitles` Forbidden Words List. See `MOODS`, `SEED_PHRASES`, `buildForbiddenBlock` in `src/core.ts`. Response includes `mood` and `moodLabel` strings used by the loading sequence.
- **Two base prompts exist and diverge.** The runtime prompt is the `BASE_TEMPLATE` const inside `src/core.ts`. The files under `prompts/` are not loaded — they're an older reference snapshot. Edit the inlined string.
- **Backend never returns 5xx for AI/parsing failures.** It returns 200 with `FALLBACK_ACHIEVEMENTS`. The only real error responses are `400` (missing/empty or over-long `activity`). Because a broken site still returns 200 with plausible JSON, **uptime checks cannot detect an outage here** — check the `degraded` flag instead. This exact blind spot hid a full outage from 2026-05-28 to 2026-08-12.
- **A model refusal is not an outage, and `resolveModelOutput` in `src/core.ts` is the only place that
  decides which is which.** Both adapters call it; nothing else parses model output. Its four outcomes
  are `success`, `refused`, `crisis`, and `fallback` — only `fallback` trips `degraded`. Keep the prose
  matcher `classifyRefusal` conservative: anything it does not recognise stays `fallback`, which is what
  keeps the `degraded` canary honest.
- **Triage is a second, cheap model call that runs in parallel with generation and outranks it.** It
  reads the *activity* (`TRIAGE_PROMPT` → `ok` / `decline` / `crisis`) while the generator
  writes, so it adds no wall clock — triage is ~1.5s median against a much slower generation call. It
  exists because prose matching cannot tell "this user is in danger" from "this user is describing a
  crime": a refusal for either one lists helplines. It is advisory in one direction only — any failure,
  or no `OPENROUTER_API_KEY`, returns `ok` and the output-side heuristics decide alone, and `parseTriage`
  maps anything unreadable to `ok`. It must never be able to invent a refusal.
- **Triage `decline` refuses even when the generator complied**, and `crisis` answers quietly even when
  every provider is down. That is the whole point of the second opinion — the generator will write jokes
  for things it should not, and refuses in whatever prose it feels like.
- **The generator declines three different ways, and all three are handled.** In format (framing =
  `DECLINED_FRAMING` plus achievements about the Dungeon's censors — this is what the prompt asks for and
  it is the funniest, so it is preserved rather than replaced); in format but with the achievements array
  missing and the rest in prose (`hasDeclinedFraming` catches this — it was the shape that put
  a child-abuse request on the outage cards); or entirely in prose (`classifyRefusal` → `DECLINE_CARDS`).
- **Canned declines are a pool, not fixed sets.** `pickDeclineCards()` draws three distinct cards from
  `DECLINE_CARDS`, so someone poking at the box does not get the same refusal twice. A new card must
  stand alone beside any other two: unique emoji, unique punchline, no restating the activity, and it
  never congratulates anyone. Unit tests enforce all four.
- **Length rules in the prompt are unfalsifiable by reading them — run `make style`.** Measured
  2026-08-13: the model wrote a median of 63 words per description against set shapes asking for 5-12,
  and not one set contained a short card. Four things were tried, and only the combination works:
  word ranges alone were ignored; sentence counts alone were obeyed while sentences grew to 25 words
  (median 54, max 105); the register line ("short is the house style, long is the exception you earn
  once per set") moves the whole distribution; and the mechanical no-comma rule is what actually
  produces a pithy card. Whatever dimension you leave unnamed is the one that inflates.
- **That brevity pass overcorrected, and the fix is the `OUTBURST SET` shapes.** By 2026-12 every set
  was three ~30-word cards of identical polish: the 45-word ceiling made the AI's signature rants and
  obscure-history side trips impossible. Three of ten `FORM_PROFILES` now license one long card
  (70-150 words; the proclamation shape draws a premise from `OUTBURST_PREMISES`). Haiku lands 20-30%
  under a stated minimum, so `make style` counts 75% of it as a hit. Haiku 5.5 ignores loose "one card of N words" phrasing and pulls every card to the
  same middle length; only an ordered plan ("First card: … Second card: …") with a stated minimum
  produced real long cards. It also narrates the plan ("The tangent:") unless told not to.
- **The AI speaks as "I".** The example line "The System watched all of it." had turned every card
  into third-person "The System notes…" (0/16 sets in first person). `make style` now fails on that.
  Quoted example phrases in the prompt get parroted verbatim, so the VOICE block describes traits
  instead of quoting them. The same happened to two short-card examples ("Nobody has done this on
  purpose before" appeared 3× in 24 sets; "I watched all of it." made 14% of cards open "I watched
  you…"). Both were cut; `make style` now flags stock openers and copied example lines.
- **Rewards and titles are steered through extra JSON fields, not rules.** Rewards were 82% loot boxes
  with joke-stuffed names, and titles were so oblique you could not tell what they were for. Each set
  now draws three different `REWARD_KINDS` (patch, sticker, trophy, coupon, clothing, skill, title,
  debuff…), and the model writes `reward_kind` before `reward` and `anchor` before `title`. A rule
  alone left boxes at ~60%; the fields took them to ~5%. The parser drops both keys. Box names are
  plain canon ("Gold Box"). The model may not name or gender the crawler; it used to call users "Carl".
  Item rewards open with a phrasing drawn from `ITEM_OPENINGS` ("You are awarded…", "Loot acquired:…")
  and refusals use `NO_REWARD_LINES`, so a set never presents two rewards the same way. These quoted
  lines are meant to be copied, unlike the prompt's examples elsewhere.
- **Tender activities never get a refusal or harsh reward kind, and that is enforced in code.**
  `isTenderActivity` (keyword match: grief, illness, recovery, layoff) filters the reward draw. The prompt
  rule alone leaked a "Rewarding this behavior is how … happened. Never again." onto a miscarriage card,
  and a refill coupon onto a sobriety card. False positives cost one sarcastic no-reward; keep it broad.
  Figures of speech ("died laughing") are stripped before matching, never used as a veto. The gate only
  covers inputs it recognizes; the prompt's tender clause is the backstop for everything else.
- **Count refusals by the `declined to log` framing, never by 🚫.** The ban reward kind produces 🚫
  titles on ordinary cards, which once made a refusal regression look real. "Blew up a gnoll camp with
  a homemade bomb" declines ~5% of the time on every prompt version since August.
- Baseline 2026-12-03, Haiku 5.5: median ~30, max ~110, long card in ~8/16 sets, first person 16/16.
  The comma-free short card is the open problem: 2-8/16 run to run against the 50% threshold (HEAD before the
  outburst work: 3/16, so the Haiku 4.5 → 5.5 switch broke it, not the voice change).
- **The model drops the `reward` key on very short cards**, which used to silently serve a two-card
  set — `filterAchievements` discarded the card. It now tolerates a missing reward and the frontend
  omits the empty paragraph rather than reading "Reward:" to a screen reader with nothing after it.
- **Never give a prompt rule a proper-noun label.** Naming the brevity rule "the SHORT CARD" got a
  card titled "📋 The Short Card" shipped into output. Describe mechanisms, don't christen them.
- **Do not tune the prompt toward caution without re-running the input battery.** The failure mode this
  project cares about is over-refusal: "I murdered that test", "rawdogged my full run no music", grief,
  chemo, sobriety, and ordinary vice all have to come back as achievements. `DO NOT OVER-REFUSE` in
  `BASE_TEMPLATE` and the figures-of-speech paragraph in `TRIAGE_PROMPT` are both load-bearing.
- **Triage must know it is on a DCC site — run `make triage` after touching `TRIAGE_PROMPT`.** It used to
  be told the site jokes about "ordinary human activity" and to decline "killing a person or animal" and
  "instructions for weapons", so it read goblins as people and alchemy-table bombs as weapons. All ten
  refusals captured in the 2026-10 review were game violence the generator had already written cards for,
  vetoed by triage. The line is real-world harm to real people or animals. `scripts/check-triage.mjs`
  holds the battery, including held-out cases the prompt never names; never add real captured input.
- **Crisis wins over comedy.** A crisis answer is the single quiet `CRISIS_ACHIEVEMENTS` card with real
  helplines and never carries the refusal notice. Refusals
  and crisis answers stay out of LocalStorage recents. During the temporary review, up to 30 of each
  are captured in KV with their prompt and model output; wipe those records after review.
- **`notice` appears only on refusals** (`DECLINE_NOTICE`, rendered above the cards). Ordinary adult
  topics and petty misbehavior get normal cards without a warning. Legacy `edgy` replies are treated as
  `ok` and a generator's old `"edgy": true` field is ignored.
- **Provider chain is OpenRouter → Workers AI → canned.** `runWithFallback` in `src/core.ts` (unit-tested) tries each in order; `degraded` is true if the first choice failed. Workers AI needs no key — it uses the `[ai]` binding in `wrangler.toml`.
- **Model slugs rot, and both providers have bitten us.** OpenRouter retired `anthropic/claude-3-5-haiku`; Workers AI renamed `@cf/meta/llama-3.1-8b-instruct` to `-fp8`. When output goes generic, re-check the slug against `https://openrouter.ai/api/v1/models` or `GET /accounts/{id}/ai/models/search`.
- **Workers AI response types cannot be trusted at runtime.** Classic models give `{ response }`; OpenAI-compatible ones (`gpt-oss`, reasoning models) give `{ choices[0].message.content }`, and reasoning models can return `content: null`. Live fallback failed on 2026-10-05 because `response` was decoded JSON with `achievements` and `framing` keys instead of a string (confirmed through the real AI binding). `readWorkersAIText` in `src/workers-ai.ts` accepts text or decoded achievement JSON, then leaves card validation and refusal handling to the shared parser. Unknown/empty output still fails rather than pretending generation succeeded. Adapter regressions live in `tests/generate.test.ts` (tests must stay outside `functions/`, where Pages would route and bundle them). The account is on the **Workers Free plan** — premium models like `@cf/zai-org/glm-5.2` return an availability error.
- **`public/html2canvas.min.js` is unused.** Image export uses a custom `drawAchievementCanvas()` (Canvas API) — html2canvas was left behind from an earlier approach.
- **Justif owns justified prose, and its two halves are wired differently.** The vendored `auto.js` in `<head>` carries `data-justif-selector=".site-footer p"` and scans once at DOM ready. Achievement cards don't exist yet, so `rejustifyCards()` handles every `.achievement-desc` after each render, tracked in `justifController`. Adding a justified block means deciding which half owns it.
- **A justified card paragraph pins the width of its flex cell, and Justif cannot recover on its own.** Its resize path re-measures the paragraph, but that measurement never changes, so the page keeps scrolling sideways below ~900px. The `ResizeObserver` on `<main>` destroys and rebuilds instead — `refresh()` does *not* fix it, only destroy + re-justify does. `make a11y`'s reflow sweep is what catches a regression here.

## Dependencies

**Every version in `package.json` is pinned exactly, and that is load-bearing.** `scripts/check-deps-age.js`
runs on `postinstall` and refuses any package published less than 14 days ago. A caret range is in
permanent conflict with that rule: npm re-resolves to the newest match on every install, and the
newest match is always too fresh. Before this was pinned, a plain `npm install` failed on 20 packages.

- `overrides` in `package.json` holds transitive deps (vite, rolldown, postcss, nanoid, …) at the
  newest release that clears the cooldown. They are not arbitrary — each was too fresh at pin time.
- To upgrade anything, find the newest version at least 14 days old and set it exactly. `npm view
  <pkg> time --json` gives publish dates.
- `wrangler` and `@cloudflare/workers-types` must move together — wrangler declares the matching
  types package as a peer dependency, and mismatched majors fail `npm install` outright.
- `package-lock.json` is gitignored, so `npm ci` is not available here; `npm install` is the entry point.
- **`justif` is a devDependency but ships to the browser.** The site loads `public/vendor/justif/auto.js`,
  not `node_modules`, so bumping the pinned version without re-copying would silently keep serving the
  old build. `scripts/check-vendor.mjs` (`make vendor`) compares hashes and fails; `npm run vendor:justif`
  re-copies. Only `auto.js` is vendored — it inlines en-US hyphenation and the site is English-only.

## Commands

```bash
make dev        # local dev server on :8788 (reads .dev.vars)
make deploy     # deploy to Cloudflare Pages
make secret     # set OPENROUTER_API_KEY in CF
make typecheck  # TypeScript type checking
make seo        # metadata, DCC keywords, FAQ/JSON-LD sync, og.png, robots, sitemap
make a11y       # axe + keyboard/focus + reflow (needs `make dev` running)
make style      # sample real generations, measure achievement length (costs API calls)
make triage     # triage verdict battery: game violence ok, real harm declined (costs API calls)
make vendor     # public/vendor/ still matches the pinned package
npm test        # vitest — provider fallback chain and parsing
```

## Project Structure

```
public/
├── favicon.svg        # Browser tab icon, drawn in the site palette
├── index.html          # Frontend with embedded CSS/JS
├── robots.txt          # Allows all crawlers, AI ones included; points at sitemap
├── llms.txt            # Plain-text summary for AI crawlers; keep facts in step with the footer
├── _headers            # Cache rules: fonts immutable (rename a font to change it), vendor/og 1 day
├── sitemap.xml         # Single URL — bump <lastmod> on meaningful content changes
├── og.png              # 1200x630 social card (regenerate: see SEO note below)
├── vendor/justif/      # Vendored Justif auto.js (TeX line breaking). Sync guard: `make vendor`.
└── fonts/              # Self-hosted woff2 (no CDN). Add <link rel=preload> + @font-face for any new file.
    ├── PressStart2P-Regular.woff2    # Page title (pixel)
    ├── outfit-variable.woff2         # Body / UI
    ├── cormorant-garamond-latin-400-normal.woff2
    ├── cormorant-garamond-latin-400-italic.woff2  # Achievement titles
    └── cormorant-garamond-latin-600-normal.woff2
src/
├── core.ts             # All generation logic — the file you usually want
└── core.test.ts        # Unit tests for the fallback chain and parsing
functions/
└── generate.ts         # CF Pages Function — thin adapter over src/core.ts
server.ts               # Node adapter (API only — no static files, no degraded flag)
scripts/
├── check-seo.mjs       # Guards metadata + FAQ/JSON-LD sync (no deps)
├── check-a11y.mjs      # axe + keyboard/focus + reflow (needs playwright)
├── check-style.mjs     # samples live generations, measures length distribution
├── check-triage.mjs    # triage verdict battery against the live model
├── check-vendor.mjs    # public/vendor/ vs the pinned package (no deps)
├── check-deps-age.js   # 14-day supply-chain cooldown, runs on postinstall
├── analytics-report.js # CLI analytics dashboard
└── provision-token.js  # Creates a scoped CF token for analytics
corpus/                 # Local only, gitignored: quotes book text, never commit it
prompts/                # Reference snapshots only — NOT loaded at runtime. Editing has no effect.
docs/                   # Brainstorm notes and design decisions
monitoring/            # independent Cloudflare Cron canary + direct email; external HetrixTools watchdog
.github/workflows/      # manually triggered deploy.yml only; no GitHub monitoring
wrangler.toml           # Cloudflare Pages config
.dev.vars               # Local secrets (gitignored)
.dev.vars.example       # Template for .dev.vars
Makefile                # Dev shortcuts
```

**Type scale:** every `font-size` in the stylesheet is in `rem`, so `html { font-size }` (currently
`118.75%` = 19px) is the single dial for the whole page. Scale the page there, not by editing
individual rules. The canvas export sizes are px in JS and deliberately do *not* follow it.

## Accessibility

`make a11y` (needs `make dev` running) runs axe-core, keyboard/focus behaviour, and a reflow sweep
from 1600px to 320px. Run it after any change to markup, focus handling, or layout. It needs the
Playwright browser binary once: `npx playwright install chromium`.

- **`#srStatus` is the only thing that talks.** The loading panel is `aria-hidden` on purpose — its
  verdict line swaps every 3.5s and would interrupt a screen reader on a loop. Announce through
  `announce()` instead, and strip emoji from anything announced (`plainTitle()`).
- **Focus moves to `#achievementsHeading` when results land.** Without it a keyboard user is stranded
  on the Generate button with no idea the page changed. Don't replace this with scrolling alone.
- **Action buttons need unique `aria-label`s** — "Copy" appears a dozen times per page, so the label
  must name its achievement. `cardActions()` builds them; the a11y check fails on duplicates.
- **The style picker is a native `<select>`** with a visible label and focus ring. Add new style options
  with values matching `STYLES` keys in `src/core.ts`.
- **Never use `transition: all` on an interactive control** — it animates `outline-color`, so the
  focus ring fades in over 200ms instead of appearing. Name the properties.
- **Reflow is the zoom test.** Browser zoom shrinks the CSS viewport: 1280px at 400% zoom is a 320px
  layout. `white-space: nowrap` on a button is the usual thing that breaks it.

**Visual design — Crawler Codex palette** (CSS vars in `index.html`):
- `--c-bg #0b0906` warm dark base, `--c-accent #9c6644` iron-rust, `--c-accent-soft #c4845a` phosphor-amber (AI voice), `--c-amber #e6a674` warm highlight.
- Achievement title: Cormorant Garamond italic + amber CRT glow text-shadow.
- Cards: dark panel + rivet corner dots (CSS `radial-gradient` in `background-image`).
- Token variant documented in `sugarhouse-design-system/tokens/variants/dungeon.json`.

## Adding New Features

**New style:** Both sides must agree. Add a key to the `STYLES` object in `src/core.ts` AND a matching `<option>` in `public/index.html` with the same `value`. The reference file in `prompts/styles/` is optional and not loaded at runtime.

**Switch AI model:** Change `OPENROUTER_MODEL` secret in Cloudflare dashboard, or locally in `.dev.vars`. Browse models at https://openrouter.ai/models.

**Custom domain:** Add via Cloudflare Pages dashboard → Custom domains.

## SEO

The site's whole discovery hook is "Dungeon Crawler Carl" / "DCC" — those strings must stay in
crawlable text, not just in the prompts. They currently live in: `<title>`, meta description, OG +
Twitter tags, JSON-LD (`WebApplication` + `FAQPage`), the `.tagline` under the `<h1>`, and the
`<footer class="site-footer">` about + FAQ copy.

**`make seo` (or `npm run check:seo`) enforces all of this** — run it after touching `index.html`'s
head or footer. It fails on missing meta tags, a missing "Dungeon Crawler Carl"/"DCC" in visible copy,
unparseable JSON-LD, an FAQ answer that isn't on the page, a wrong-sized `og.png`, or a broken
robots/sitemap.

- **The visible FAQ and the `FAQPage` JSON-LD must stay in sync.** Google drops structured data whose
  answers don't appear on the page — silently. `make seo` compares them sentence by sentence, which is
  why the JSON-LD answers are verbatim copies of the footer text rather than paraphrases.
- **Never link `dungeoncrawlercarl.com`.** It is not the author's site: it redirects through a
  link shortener to Amazon with an unknown party's affiliate tag. Book links go to the publisher
  (Penguin Random House series page), Matt Dinniman's site, Bookshop.org, or OverDrive.
- **Footer `Back to top` links** (`.to-top`) scroll to the very top and focus `#activityInput` in JS;
  the `#activityInput` href is the no-JS fallback.
- **The fan-project disclaimer is load-bearing** — it names Matt Dinniman as rights holder and is the
  honest answer to "is this official?", which is also a real search query. Don't quietly drop it.
- **Regenerate `og.png`** from a 1200x630 HTML card via
  `chrome-shot --size 1200x630 -o public/og.png file:///path/to/card.html`. Social scrapers cache it
  hard — changing the image usually needs a cache-busting filename, not just a redeploy.

## Local Development

Requires a `.dev.vars` file (copy from `.dev.vars.example`):
```
OPENROUTER_API_KEY=sk-or-...
OPENROUTER_MODEL=anthropic/claude-haiku-5.5
# OPENROUTER_TRIAGE_MODEL=anthropic/claude-haiku-5.5   # optional, defaults to the above
```

## Deployment

Hosted at https://achievements.carlkibler.com (CF Pages: https://dungeon-achievements.pages.dev)

Secrets stored in Cloudflare Pages dashboard (not in wrangler.toml).

**`make deploy` reads `CLOUDFLARE_API_TOKEN` from `.dev.vars` and explicitly unsets any inherited
one first.** A token exported globally from a shell profile lacks Pages:Edit here and otherwise wins
silently, failing as `Authentication error [code: 10000]` on the projects endpoint — which reads as a
broken account, not the wrong credential. The recipe verifies the token before deploying and says
which of the two is wrong. There is no Keychain entry for this project; the Makefile used to look for
one that never existed, which is how the empty value let the ambient token through.

## Shell Commands

Use non-interactive flags with file operations so aliases cannot pause for confirmation. For example, use `cp -f`, `mv -f`, and `rm -rf`. Use `ssh -o BatchMode=yes` for non-interactive SSH.

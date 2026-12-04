# Dungeon Achievements

Generate three sarcastic, weirdly tender fake achievements in the voice of the trolling AI from [Dungeon Crawler Carl](https://mattdinniman.com/books/dungeon-crawler-carl/). Type what you did. Receive what you deserve.

**Live site:** https://achievements.carlkibler.com

This is an unofficial fan project. *Dungeon Crawler Carl* belongs to Matt Dinniman.

---

## News

**June 2026 — Peacock ordered a live-action *Dungeon Crawler Carl* series.** Universal International Studios and Seth MacFarlane's Fuzzy Door Productions are producing; Christopher Yost is writing; Matt Dinniman is an executive producer. Jeff Hays, who narrates the audiobooks, is voicing Princess Donut. Live-action casting is still ongoing and no premiere date has been announced. The project was first announced in August 2024 and went to series in June 2026.

- [Variety — series lands at Peacock](https://variety.com/2026/tv/news/dungeon-crawler-carl-tv-series-peacock-seth-macfarlane-1236705436/)
- [Deadline — series order](https://deadline.com/2026/06/dungeon-crawler-carl-tv-series-peacock-seth-macfarlane-matt-dinniman-1236962525/)
- [Peacock — everything to know](https://www.peacocktv.com/blog/dungeon-crawler-carl-tv-series-peacock)

Book eight, *A Parade of Horribles*, landed in 2026.

---

## Run your own copy

You need [Node](https://nodejs.org/) 22 or newer (wrangler requires it), a free [Cloudflare account](https://dash.cloudflare.com/sign-up), and an [OpenRouter API key](https://openrouter.ai/keys) (pay-as-you-go, about $0.0005 per generation). You can skip OpenRouter entirely — see [Workers AI](#use-cloudflare-workers-ai-instead-of-openrouter) below.

**1. Clone and install**

```bash
git clone https://github.com/carlkibler/dungeon-achievements
cd dungeon-achievements
npm install
```

**2. Run it locally**

```bash
cp .dev.vars.example .dev.vars
# edit .dev.vars: set OPENROUTER_API_KEY=sk-or-...

npm run dev
# open http://localhost:8788
```

This uses `workerd`, the same runtime Cloudflare runs in production, so local behaviour matches the deployed site.

**3. Deploy it**

```bash
npx wrangler login                                # one-time browser auth
npx wrangler pages project create dungeon-achievements   # first deploy only
npx wrangler pages secret put OPENROUTER_API_KEY  # paste your sk-or-... key
npm run deploy
```

`wrangler.toml` binds a KV namespace (`REVIEW_CAPTURE`) by an ID that belongs to my account, so your first deploy will fail on it. Either delete the `[[kv_namespaces]]` block and set `REVIEW_CAPTURE_ENABLED = "false"`, or create your own with `npx wrangler kv namespace create REVIEW_CAPTURE` and paste its ID. The `[ai]` (Workers AI) and `ANALYTICS` (Analytics Engine) bindings need no setup.

Wrangler prints your `.pages.dev` URL. Add a custom domain in the Cloudflare dashboard under **Workers & Pages → your project → Custom domains**.

> Deploying from CI instead? Set `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in the environment and skip `wrangler login`. The token needs **Cloudflare Pages: Edit**.
>
> Prefer a scoped token locally? Put it in `.dev.vars` as `CLOUDFLARE_API_TOKEN` and use `make deploy`, which reads that file and ignores any token exported by your shell. That last part matters: a globally exported token without Pages:Edit otherwise wins silently and fails as an authentication error, which reads like a broken account rather than the wrong credential.

**4. Make it yours**

If you publish your own copy, change these so it doesn't claim to be mine:

| Where | What to change |
|---|---|
| `public/index.html` `<head>` | `<title>`, `<meta name="description">`, `<link rel="canonical">`, and every `og:`/`twitter:` URL |
| `public/index.html` JSON-LD | `url`, `@id`s, and the `author` name |
| `public/index.html` footer | The colophon paragraph — attribution and repo link |
| `public/robots.txt`, `public/sitemap.xml` | Your domain |
| `public/index.html` Ko-fi links | The footer tip paragraph and the `#tipNudge` line under results both point at my Ko-fi. Change or delete them |
| `public/llms.txt` | Site, author, and source URLs |
| `public/og.png` | Your own 1200×630 social card |
| `wrangler.toml` | `name` (the Pages project name) and the `REVIEW_CAPTURE` KV ID (see above) |
| `monitoring/` | Optional. `SITE` in `worker.ts` and `account_id` in `wrangler.toml` are mine |

Keep the "unofficial fan project" disclaimer. *Dungeon Crawler Carl* is Matt Dinniman's, and a fan project should say so plainly.

---

## How it works, and the one thing to watch

`POST /generate` takes `{ activity, style?, recentTitles?, recentSnippets? }` (`activity` up to 500 characters) and returns:

```json
{ "achievements": [{ "title": "…", "description": "…", "reward": "…" }],
  "mood": "…", "framing": "…", "degraded": false, "refused": false,
  "notice": null, "timestamp": "…" }
```

That is three achievements, or one when it answers a crisis (see below). Variety is server-side: every request rolls a mood and a seed phrase, and recent titles become a forbidden-words list so the AI stops reaching for the same jokes. The frontend adds a "New Achievement:" prefix to each title on screen, in copied text, and in exported images; the API returns titles without it.

The endpoint is same-origin only: a browser `POST` whose `Origin` is another site gets `403` before any model call, so other pages can't spend your budget from their visitors' browsers. Requests with no `Origin` (curl, servers) are unaffected. A missing, empty, or over-long `activity` gets `400`.

Generation tries three providers in order:

```
OpenRouter  →  Cloudflare Workers AI  →  canned achievements
```

**The endpoint never returns a 5xx for an AI failure.** If every provider fails it returns HTTP 200 with hardcoded achievements and `"degraded": true`. That keeps the site pleasant when a model is down, but it means **an uptime check cannot detect an outage here** — a completely broken site still answers 200 with plausible JSON. This exact blind spot hid a full outage on the live site for eleven weeks.

If you self-host, monitor the flag, not the status code:

```bash
curl -s -X POST https://your-site.example/generate \
  -H 'content-type: application/json' \
  -d '{"activity":"canary"}' | jq .degraded    # want: false
```

`GET /health` checks the deployed OpenRouter key without generating anything: HTTP 200 with
`"status": "healthy"`, or 503 with `"degraded"` if the key is missing, invalid, expired, or out of
spending limit. Without an OpenRouter key (the Workers AI setup below) it always reports degraded.

The live site uses an hourly Cloudflare Worker in `monitoring/` to check production
`/health`. This validates the deployed OpenRouter key and its spending limit through
metadata only: no generation, triage, or model-token costs. It detects site/backend
unavailability and invalid credentials, but does not test model output. Failures and recovery
send direct email, with reminders every two hours. Money running low (over 75% of the key's monthly
limit, or an account balance under $5) sends a single heads-up email instead.

HetrixTools polls the monitor's cached `/health` result every minute from three locations.
It refreshes healthy credential checks hourly and unhealthy checks every five minutes,
even if Cron stops, and alerts on failed
checks, email delivery errors, or state older than three hours. GitHub is not involved.
See [monitoring/README.md](monitoring/README.md) for operation and delivery tests.

### When the model says no

Some activities are ones the model won't write jokes about, and it says so in prose. That prose is not
JSON, so it used to land on the same canned "Error Handler Extraordinaire" cards as a real outage —
the user saw a broken site, and the outage flag cried wolf.

Refusals now have their own answer and their own signal. A second cheap model call runs **in parallel
with generation** and reads the activity itself, answering `ok`, `decline`, or `crisis`. A `decline`
can override the generator when it would have written ordinary cards. The response carries
`"refused": true` and leaves `"degraded"`
alone. A refusal is served as achievements about the Dungeon's censors sealing the entry, which is
funnier than an error and honest about what happened.

Two things this deliberately does **not** do:

- **It does not over-refuse.** "I murdered that test", "rawdogged my full run no music", "killed it at
  karaoke", hangovers, weed, one night stands, speeding tickets, and petty teenage shoplifting all come
  back as achievements. So do grief, chemo, sobriety, and layoffs — gently. Being squeamish about those
  would be a worse product than the bug this fixed.
- **It does not joke when someone is in trouble.** If the activity describes the writer hurting
  themselves, the System drops the bit entirely: one quiet card, no punchline, real helplines.

Ordinary adult topics and petty misbehavior come back as achievements without a warning. When an
entry is declined, the page shows a short notice above the refusal cards.

### Temporary refusal review capture

For the current review only, production stores up to 30 user prompts that resolve to `refused` and 30
that resolve to `crisis`, along with timestamp, generation/triage model, triage result, raw generation
output, and the answer shown. It stores no IP, country, or request identifiers. Records use fixed KV
slots under `review/refused/` and `review/crisis/`; once a
category has 30 slots, it stops capturing that category.

Read the small capture set with `npx wrangler kv key list --binding REVIEW_CAPTURE --remote`, then
`npx wrangler kv key get <key> --binding REVIEW_CAPTURE --remote --text` for each listed key. After
review, delete the listed keys with `npx wrangler kv key delete <key> --binding REVIEW_CAPTURE --remote`
and set `REVIEW_CAPTURE_ENABLED = "false"` in `wrangler.toml` before the next deploy. Do not commit
captured values or copy them into analytics.

---

## Accessibility

The site is built to work with a keyboard and a screen reader, and `npm run check:a11y` enforces it — axe-core for static rules, plus behavioural tests for the things axe can't see.

- Skip link, `<main>` landmark, and a heading outline with no skipped levels
- Focus moves to the results heading when achievements arrive, so a keyboard user isn't stranded on the Generate button
- The style picker is a native `<select>` with a visible label and focus ring
- One polite live region announces progress, results, and copies; the loading animation is `aria-hidden` so its rotating text can't interrupt on a loop
- Action buttons carry unique labels naming their achievement, instead of a dozen identical "Copy"s
- Visible focus rings, WCAG AA contrast throughout, `prefers-reduced-motion` respected
- Reflows to 320px with no horizontal scrolling, which is also the 400%-zoom test

If you change markup, focus handling, or layout, run the check. Most of these fail silently — a broken live region or a lost focus target looks completely fine on screen.

---

## Alternative: run the API on plain Node

No Cloudflare account required. Any host that runs Node works.

```bash
OPENROUTER_API_KEY=sk-or-... npm run serve:node
# POST http://localhost:8787/generate
```

It shares the generation logic in `src/core.ts` with the Pages Function, but it is **an API server only** — it answers `POST /generate` and nothing else. `GET /` returns a JSON 404. To use the frontend against it, serve `public/` with any static server and point `API_BASE` in `index.html` (currently `window.location.origin`) at this port; this server sends permissive CORS headers. Set `PORT` to change the port.

It also **does not implement the Workers AI fallback or the `degraded` flag** — those live in the Pages Function. If you deploy this way, you lose the outage signal described above.

---

## Use Cloudflare Workers AI instead of OpenRouter

If you want zero external API keys, Cloudflare's built-in AI works out of the box. `wrangler.toml` already carries the binding:

```toml
[ai]
binding = "AI"
```

Deploy without setting `OPENROUTER_API_KEY`. The function uses `@cf/meta/llama-3.3-70b-instruct-fp8-fast` automatically; set `CF_AI_MODEL` to choose another. The parallel triage call needs OpenRouter, so without a key refusals rely on the generator alone.

Workers AI has a free tier (10,000 neurons/day) and charges per use beyond that. Note that the **Workers Free plan cannot use premium models** — those return an availability error rather than falling back, so check the [model catalog](https://developers.cloudflare.com/workers-ai/models/) before switching.

Model slugs rot. Both providers have retired one out from under this project, and the symptom is generic-sounding output rather than an error — the fallback chain hides it. Watch the `degraded` flag (above) rather than trusting uptime.

---

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Local dev server at localhost:8788 |
| `npm run deploy` | Deploy to Cloudflare Pages |
| `npm test` | Unit tests for the generation core (vitest) |
| `npm run typecheck` | Type-check CF and Node configs |
| `npm run check:seo` | Metadata, DCC keywords, FAQ/JSON-LD sync, og.png, robots, sitemap |
| `npm run check:a11y` | axe-core + keyboard/focus + reflow (needs `npm run dev` running) |
| `npm run check:vendor` | Confirms `public/vendor/` matches the pinned package |
| `npm run vendor:justif` | Re-copies Justif from `node_modules` into `public/vendor/` |
| `npm run check:style` | Samples live generations and measures card length and voice (costs API calls). `-- --style pirate --dump out.json` measures one style and saves the sets |
| `npm run check:triage` | Runs the triage verdict battery against the live model (costs API calls) |
| `npm run serve:node` | API-only Node server on :8787 (see above) |
| `npm run analytics` | Print a usage report (needs `CF_ACCOUNT_ID` and `DA_CF_TOKEN` in `.env`; see `.env.example`) |
| `npm run provision-token` | Create or rotate the analytics-read token into `.env` (needs `CLOUDFLARE_API_MGMT_TOKEN`) |

`make` wraps most of these (`make dev`, `make deploy`, `make secret`, `make typecheck`, `make seo`, `make a11y`, `make style`, `make triage`, `make vendor`, `make help`).

`check:a11y` needs a browser binary once: `npx playwright install chromium`.

---

## Dependencies

Every version in `package.json` is pinned exactly, and that's deliberate. `scripts/check-deps-age.js` runs on `postinstall` and refuses any package published less than 14 days ago — a small hedge against a compromised release being pulled in the hour it lands.

A caret range is in permanent conflict with that rule: npm re-resolves to the newest match on every install, and the newest match is always too fresh. The `overrides` block holds transitive dependencies at their newest cooldown-clearing release for the same reason.

To upgrade something, find a version at least 14 days old and pin it exactly:

```bash
npm view vite time --json     # publish dates for every version
```

`wrangler` and `@cloudflare/workers-types` must move together — wrangler declares the matching types package as a peer dependency, and mismatched majors fail the install outright.

Set `CI=1` to skip the cooldown check in automated environments.

---

## Adding a style

Two files, one change each.

**`src/core.ts`** — add a key to `STYLES`:

```ts
export const STYLES: Record<string, string> = {
    // ...existing styles...
    noir: `Noir. You narrate like a hard-boiled detective with too many cases, and every card, title and \
reward is told as a scene from one of them. Short sentences, bad weather, worse instincts.`,
};
```

Describe traits, not lines: the model copies any quoted phrase into almost every set. Then measure it with `npm run check:style -- --style noir --dump noir.json` and read the dump.

**`public/index.html`** — add an `<option>` to `#styleSelect` whose `value` matches the key:

```html
<option value="noir">Noir</option>
```

An unknown style quietly falls back to the default voice, so check that the two spellings agree.

---

## Project layout

```
src/
  core.ts              Pure generation logic — prompts, moods, styles, triage, parsing
  core.test.ts         Unit tests for the provider fallback chain and parsing
  openrouter-settings.ts  Default model and per-model request settings
  workers-ai.ts        Reads Workers AI's inconsistent response shapes
  request-source.ts    user / healthcheck / manual traffic labels
functions/
  generate.ts          POST /generate (thin adapter over src/core.ts)
  health.ts            GET /health — credential-only check, no model calls
server.ts              Node.js HTTP adapter (same core, no CF dependency)
tests/                 Adapter, /health, and monitor tests (outside functions/ on purpose)
monitoring/            Hourly canary Worker and its README
public/
  index.html           Entire frontend — HTML, CSS, JS, no build step
  fonts/               Self-hosted woff2 fonts (no CDN requests)
  vendor/justif/       Vendored Justif build — TeX line breaking for justified prose
  og.png               1200x630 social card
  favicon.svg          Tab icon
  llms.txt             Plain-text summary for AI crawlers
  _headers             Cache rules
  robots.txt           Crawl rules; points at the sitemap
  sitemap.xml          One URL, for search engines
scripts/
  check-seo.mjs        Guards metadata, DCC keywords, FAQ/JSON-LD sync
  check-a11y.mjs       axe-core + keyboard/focus + reflow checks
  check-style.mjs      Samples live generations, measures length and voice
  check-triage.mjs     Triage verdict battery against the live model
  check-deps-age.js    Refuses dependencies published in the last 14 days
  check-vendor.mjs     Fails if public/vendor/ drifts from the pinned package
  analytics-report.js  CLI analytics dashboard
  provision-token.js   Creates a scoped CF token for analytics
corpus/                Local only (gitignored): DCC achievements used to tune the prompt
prompts/               Reference snapshots — NOT loaded at runtime
docs/                  Design notes and prompt-refinement history
.dev.vars.example      Template for local secrets (app + deploy token)
.env.example           Template for analytics and monitoring credentials
wrangler.toml          Cloudflare Pages config
```

There is no build step, no bundler, and no CDN request. The app itself is one file; the fonts and the one third-party script (Justif) are served from this origin.

---

## Typography

The footer prose and the achievement descriptions are set justified, and [Justif](https://justif.lyall.co) re-breaks them with the Knuth–Plass algorithm — the one TeX uses. Browsers justify one line at a time, which is how you get rivers of whitespace down a paragraph. Justif looks at the paragraph whole, hyphenates, and hangs punctuation into the margin.

It is progressive enhancement. If the script fails to load, the CSS `text-align: justify` and `hyphens: auto` underneath still render fine, just less evenly. The build is vendored into `public/vendor/justif/` rather than pulled from a CDN, matching the fonts; `npm run check:vendor` fails the moment that copy drifts from the pinned package.

Two things to know before you touch it:

- **The `<head>` script only scans `.site-footer p`.** Achievement cards don't exist at DOM ready, so `rejustifyCards()` in `index.html` handles them on every render.
- **A justified card paragraph pins the width of the flex cell holding it.** Justif's own resize handling can't recover from that — the width it re-measures never changes — so a `ResizeObserver` on `<main>` tears the layout down and rebuilds it. Remove that and the page scrolls sideways below about 900px.

---

## Cost

Running this for personal use is nearly free.

- **Cloudflare Pages hosting:** free tier
- **OpenRouter (Claude Haiku 5.5, the default, with reasoning disabled):** measured ~$0.00054 per generation including triage — 1,000 uses ≈ $0.54, the "about fifty cents per thousand" in the site's colophon. Token rates are $0.10/M input and $0.50/M output for prompts up to 100K tokens.
- **Cloudflare Workers AI:** free up to 10k neurons/day, ~$0.01 per 1k after

There are no accounts. Recent successful generations live in the visitor's browser via LocalStorage.
The current temporary review capture stores up to 60 refused/crisis samples in Cloudflare KV; it contains
no IP addresses or visitor identifiers and should be wiped after review.

---

## Resources

Everything this project is a love letter to, in one place.

### Books and author

| Link | What it is |
|---|---|
| [mattdinniman.com](https://mattdinniman.com/) | Matt Dinniman's official site |
| [Dungeon Crawler Carl — book one](https://mattdinniman.com/books/dungeon-crawler-carl/) | Where to start |
| [Wikipedia: Dungeon Crawler Carl](https://en.wikipedia.org/wiki/Dungeon_Crawler_Carl) | Series overview, book list, adaptation history |
| [Goodreads series page](https://www.goodreads.com/series/309211-dungeon-crawler-carl) | Reading order and reviews |

### Audio

| Link | What it is |
|---|---|
| [The Dungeon Crawler Carl audiobooks](https://www.audible.com/series/Dungeon-Crawler-Carl-Audiobooks/B0937JMKYV) | Audible series page — Jeff Hays solo, every book |
| [Full cinematic versions](https://soundbooth.app/dungeon-crawler-carl) | The Audio Immersion Tunnel on Soundbooth — full cast, original score, sound design, bonus material. One season per book. Exclusive to Soundbooth |
| [Dungeon Crawler Carl audio experience](https://soundbooththeater.com/the-apocalypse-will-be-televised/) | Soundbooth Theater's landing page comparing both versions |
| [Soundbooth Theater — DCC series](https://soundbooththeater.com/series/dungeon-crawler-carl/) | Episode-by-episode catalog, vinyl, USB-cassette edition |

### People

| Link | Who |
|---|---|
| [Jeff Hays](https://soundbooththeater.com/team/jeff-hays/) | Narrator of the whole series and founder of [Soundbooth Theater](https://soundbooththeater.com/); voices Carl, Donut, and the System AI |
| [Andrea Parsneau](https://www.andreaparsneau.com/) | Immersion Tunnel cast |
| [Travis Baldree](https://www.travisbaldree.com/) | Immersion Tunnel cast; narrator and author of *Legends & Lattes* |
| [Heath Miller](https://www.heathmiller.net/) | Immersion Tunnel cast |
| [Johnathan McClain](https://www.johnathanmcclain.com/) | Immersion Tunnel cast |

### This project

| Link | What it is |
|---|---|
| [achievements.carlkibler.com](https://achievements.carlkibler.com) | The live site |
| [OpenRouter models](https://openrouter.ai/models) | Pick the model behind `OPENROUTER_MODEL` |
| [Cloudflare Workers AI models](https://developers.cloudflare.com/workers-ai/models/) | The no-key fallback provider |

---

## License

MIT — code only. Nothing here is licensed from or endorsed by Matt Dinniman or his publishers.

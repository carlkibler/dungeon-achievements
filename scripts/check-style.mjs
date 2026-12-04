#!/usr/bin/env node
// Samples real generations and reports the shape of what the model actually writes.
//
// This exists because prompt length rules are unfalsifiable by reading them. Every constraint in
// BASE_TEMPLATE was, at some point, being ignored while looking perfectly reasonable in the file:
// word ranges asking for 5-12 words produced a median of 63. The only way to know is to measure.
//
//   npm run check:style            # 16 activities, one generation each
//   npm run check:style -- -n 24   # more samples, more API cost
//   npm run check:style -- --style pirate --dump /tmp/pirate.json   # one voice; full sets to a file
//
// Costs real OpenRouter calls, so it is not part of any gate. Run it after touching BASE_TEMPLATE,
// FORM_PROFILES, or the LENGTH block, and paste the summary into the commit message.

import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { buildPrompt, parseAchievements, STYLES } from '../src/core.ts';
import { DEFAULT_OPENROUTER_MODEL, openRouterSettings } from '../src/openrouter-settings.ts';

const ACTIVITIES = [
    'made a really good grilled cheese', 'alphabetized the spice rack at 2am', 'ran 5k in the rain',
    'sat through a 90 minute meeting that should have been an email', 'assembled IKEA furniture without crying',
    'took a nap at 4pm and woke up confused', 'cleaned the entire kitchen', 'finally cancelled a subscription',
    'read three pages of a book before falling asleep', 'parallel parked on the first try',
    'ate cereal for dinner again', 'survived a family dinner', 'went to the gym twice this week',
    'fixed the wobbly table leg', 'watched an entire season in one sitting', 'did my taxes on time',
    'washed the car by hand', 'returned a library book only two weeks late', 'made the bed for once',
    'walked the dog in the dark', 'ordered the same takeaway third time this week', 'changed a lightbulb',
];

// Measured baseline, 2026-08-13, anthropic/claude-haiku-4.5. Before the LENGTH rewrite: median 63,
// p75 70, max 77, and not one pithy card in any set. Thresholds sit below the observed run-to-run
// spread on purpose — a check that fails half the time on an unchanged prompt teaches nobody
// anything. Tighten them only after several clean runs, never off a single lucky one.
const THRESHOLDS = {
    medianWords: 45,        // half the descriptions should be shorter than this
    maxWords: 180,          // a licensed long card tops out near 150; past this is a runaway
    outburstHitRatio: 0.5,  // OUTBURST SETs whose longest card reaches 75% of its shape's minimum
    ceilingBreachRatio: 0.1,// cards over 45 words in sets that were not OUTBURST SETs
    firstPersonRatio: 0.5,  // share of sets where the AI says "I"; was 0% before 2026-12
    medianRewardWords: 18,  // punchlines, not descriptions; 15 before ITEM_OPENINGS wrappers added ~3
    topRewardOpenerRatio: 0.25, // no single two-word opening may start more than this share of rewards
    boxRewardRatio: 0.3,    // rewards that are loot boxes; was 82% before per-set reward plans
    anchoredTitleRatio: 0.35,// titles sharing a word with activity or description; abstract era 19%, anchored ~45%
    stockTitleRatio: 0.1,   // "X Diplomacy / Hostage Negotiation / Protocol"; was 8/72 when it became a tic
    stockOpenerRatio: 0.1,  // share of cards opening "I watched/logged/…"; was 14% when it became a tic
    pithySetRatio: 0.5,     // share of sets with a comma-free description of <=15 words (seen 50-81%)
    malformedRatio: 0.1,    // share of responses that do not yield three usable achievements
};

const { values: args } = parseArgs({ options: {
    n: { type: 'string', short: 'n', default: '16' },
    style: { type: 'string', default: 'default' },
    dump: { type: 'string' },
} });
const SAMPLES = Math.min(Number(args.n) || 16, ACTIVITIES.length);
const STYLE = args.style;
const DUMP = args.dump;
if (!Object.hasOwn(STYLES, STYLE)) {
    console.error(`unknown --style ${STYLE}; one of: ${Object.keys(STYLES).join(', ')}`);
    process.exit(2);
}

const env = Object.fromEntries(
    readFileSync(new URL('../.dev.vars', import.meta.url), 'utf8')
        .split('\n').filter(line => line.includes('=') && !line.trim().startsWith('#'))
        .map(line => { const i = line.indexOf('='); return [line.slice(0, i).trim(), line.slice(i + 1).trim()]; }),
);
if (!env.OPENROUTER_API_KEY) {
    console.error('check:style needs OPENROUTER_API_KEY in .dev.vars');
    process.exit(2);
}
const MODEL = env.OPENROUTER_MODEL || DEFAULT_OPENROUTER_MODEL;

const words = text => text.trim().split(/\s+/).length;

async function generate(activity) {
    const { prompt } = buildPrompt(activity, STYLE, [], []);
    const shape = prompt.match(/^SET SHAPE: (.*)$/m)?.[1] ?? '';
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.OPENROUTER_API_KEY}` },
        body: JSON.stringify({
            model: MODEL, ...openRouterSettings(MODEL), max_tokens: 2000, temperature: 0.9,
            messages: [{ role: 'user', content: prompt }],
        }),
    });
    if (!response.ok) throw new Error(`openrouter ${response.status}`);
    const body = await response.json();
    return { text: body.choices?.[0]?.message?.content ?? '', shape };
}

const sets = [];
let malformed = 0;
let cursor = 0;   // claimed before the await — six workers sharing an index would double-sample

await Promise.all(Array.from({ length: 6 }, async () => {
    for (let i = cursor++; i < SAMPLES; i = cursor++) {
        const activity = ACTIVITIES[i];
        let achievements = [], shape = '';
        try {
            const generated = await generate(activity);
            shape = generated.shape;
            achievements = parseAchievements(generated.text).achievements;
        } catch { /* counted as malformed below */ }
        if (achievements.length !== 3) { malformed++; if (achievements.length === 0) continue; }
        sets.push({ activity, achievements, shape });
    }
}));

if (DUMP) writeFileSync(DUMP, JSON.stringify(sets, null, 2));
console.log(`style: ${STYLE}`);

const lengths = sets.flatMap(s => s.achievements.map(a => words(a.description))).sort((a, b) => a - b);
const at = p => lengths[Math.floor(lengths.length * p)];
const pithy = sets.filter(s => s.achievements.some(a => !a.description.includes(',') && words(a.description) <= 15));
// An outburst counts only if its longest card reaches the minimum its own shape asked for; a 46-word
// card in a 90-150 shape is a miss, and a 45-word card in an ordinary set is a ceiling breach.
const outbursts = sets.filter(s => s.shape.startsWith('OUTBURST SET'));
const outburstHits = outbursts.filter(s => {
    const min = Number(s.shape.match(/First card:[^.]*?(\d+)-\d+ words/)?.[1] ?? Infinity);
    // Haiku 5.5 lands 20-30% under a stated minimum (2026-12-03); 75% of it still reads as an outburst.
    return Math.max(...s.achievements.map(a => words(a.description))) >= 0.75 * min;
});
const breaches = sets.filter(s => !s.shape.startsWith('OUTBURST SET'))
    .flatMap(s => s.achievements.filter(a => words(a.description) > 45));
const ordinaryCards = sets.filter(s => !s.shape.startsWith('OUTBURST SET')).length * 3;
// The AI is a character, not a logging service. Without this the voice drifted to "The System notes…"
// on every card and nothing flagged it.
const firstPerson = sets.filter(s => s.achievements.some(a => /\b(I|I'm|I've|I'd|my|me)\b/.test(a.description)));
// Prompt example lines get copied verbatim, and a voice rule grows its own tic ("I watched you…").
const cards = sets.flatMap(s => s.achievements);
const stockOpeners = cards.filter(a => /^I (watched|observed|logged|reviewed|noted|saw)\b/.test(a.description));
// Missing rewards are reported on their own: words('') is 1, and '' would count as a shared opener.
const rewards = cards.map(a => (a.reward || '').trim()).filter(Boolean);
const missingRewards = cards.length - rewards.length;
const rewardLengths = rewards.map(words).sort((a, b) => a - b);
const medianReward = rewardLengths.length ? rewardLengths[Math.floor(rewardLengths.length / 2)] : 0;
// Hard-fail only on addressing or labelling the crawler; "the man who invented the toaster" is history.
const namedCrawler = cards.filter(a => /\bCarl\b|\byou(?:'re| are)? (?:a |the )?(?:man|woman|guy|girl|lady)\b|\b(?:sir|madam|ma'am)\b/i
    .test(`${a.title} ${a.description} ${a.reward}`));
const maybeGendered = cards.filter(a => !namedCrawler.includes(a) && /\bthe (man|woman) who\b|\blike a (man|woman|guy|girl|boy)\b|\b[Ff]or (him|her|Him|Her) who\b/i.test(`${a.description} ${a.reward}`));
const stockTitles = cards.filter(a => /\b(diplomacy|hostage|negotiations?|protocol|jurisprudence|tribunal)\b/i.test(a.title));
const openerCounts = {};
for (const reward of rewards) {
    const opener = reward.toLowerCase().split(/\s+/).slice(0, 2).join(' ');
    openerCounts[opener] = (openerCounts[opener] ?? 0) + 1;
}
const [topOpener, topOpenerCount] = Object.entries(openerCounts).sort((a, b) => b[1] - a[1])[0] ?? ['', 0];
const boxRewards = cards.filter(a => /\bBox\b/.test(a.reward));
// A title is anchored when it names something from the activity or from its own card's description
// ("Receipt Archaeology" on a taxes card about a shoebox of receipts). Abstract labels that fit any
// card ("Unannounced Competence", "Sacred Ninety") share nothing with either. Crude, but it moved.
const STOP = new Set('the and for with was that this did got made once again without first only old two off out'.split(' '));
const stems = text => new Set((text.toLowerCase().match(/[a-z]+/g) ?? []).filter(w => w.length > 2 && !STOP.has(w)).map(w => w.slice(0, 5)));
const anchored = sets.flatMap(s => s.achievements.filter(a => {
    const about = new Set([...stems(s.activity), ...stems(a.description)]);
    return [...stems(a.title)].some(w => about.has(w));
}));
const leaks = sets.flatMap(s => s.achievements).filter(a =>
    /short card|set shape|comma-free|outburst/i.test(a.title) || /on purpose before|jerked off a crab|solid object/i.test(a.description) || /no comma|comma-free|set shape|outburst set|(first|second|third) card|the tangent:/i.test(a.description));

for (const set of sets) {
    const counts = set.achievements.map(a => String(words(a.description)).padStart(3)).join(' ');
    const shortest = set.achievements.reduce((a, b) => (words(a.description) <= words(b.description) ? a : b));
    console.log(`${counts} | ${set.activity}\n      ↳ ${shortest.title} — ${shortest.description}`);
}

const results = [
    ['median description', at(0.5), `<= ${THRESHOLDS.medianWords} words`, at(0.5) <= THRESHOLDS.medianWords],
    ['longest description', lengths.at(-1), `<= ${THRESHOLDS.maxWords} words`, lengths.at(-1) <= THRESHOLDS.maxWords],
    ['sets with a pithy card', `${pithy.length}/${sets.length}`, `>= ${Math.round(THRESHOLDS.pithySetRatio * 100)}%`,
        pithy.length / sets.length >= THRESHOLDS.pithySetRatio],
    ['outbursts reaching minimum', `${outburstHits.length}/${outbursts.length}`, `>= ${Math.round(THRESHOLDS.outburstHitRatio * 100)}%`,
        outbursts.length === 0 || outburstHits.length / outbursts.length >= THRESHOLDS.outburstHitRatio],
    ['ceiling breaches (>45w)', `${breaches.length}/${ordinaryCards}`, `<= ${Math.round(THRESHOLDS.ceilingBreachRatio * 100)}%`,
        breaches.length / Math.max(ordinaryCards, 1) <= THRESHOLDS.ceilingBreachRatio],
    ['sets in first person', `${firstPerson.length}/${sets.length}`, `>= ${Math.round(THRESHOLDS.firstPersonRatio * 100)}%`,
        firstPerson.length / sets.length >= THRESHOLDS.firstPersonRatio],
    ['stock "I watched" openers', `${stockOpeners.length}/${cards.length}`, `<= ${Math.round(THRESHOLDS.stockOpenerRatio * 100)}%`,
        stockOpeners.length / cards.length <= THRESHOLDS.stockOpenerRatio],
    ['median reward', medianReward, `<= ${THRESHOLDS.medianRewardWords} words`, medianReward <= THRESHOLDS.medianRewardWords],
    ['crawler named or gendered', namedCrawler.length, '0', namedCrawler.length === 0],
    ['stock bureaucratic titles', `${stockTitles.length}/${cards.length}`, `<= ${Math.round(THRESHOLDS.stockTitleRatio * 100)}%`,
        stockTitles.length / cards.length <= THRESHOLDS.stockTitleRatio],
    ['most common reward opener', `${topOpenerCount}/${cards.length}`, `<= ${Math.round(THRESHOLDS.topRewardOpenerRatio * 100)}% ("${topOpener}")`,
        topOpenerCount / Math.max(rewards.length, 1) <= THRESHOLDS.topRewardOpenerRatio],
    ['missing rewards', `${missingRewards}/${cards.length}`, 'reported', true],
    ['loot-box rewards', `${boxRewards.length}/${cards.length}`, `<= ${Math.round(THRESHOLDS.boxRewardRatio * 100)}%`,
        boxRewards.length / cards.length <= THRESHOLDS.boxRewardRatio],
    ['titles naming the activity', `${anchored.length}/${cards.length}`, `>= ${Math.round(THRESHOLDS.anchoredTitleRatio * 100)}%`,
        anchored.length / cards.length >= THRESHOLDS.anchoredTitleRatio],
    ['malformed responses', `${malformed}/${SAMPLES}`, `<= ${Math.round(THRESHOLDS.malformedRatio * 100)}%`,
        malformed / SAMPLES <= THRESHOLDS.malformedRatio],
    ['prompt-machinery titles', leaks.length, '0', leaks.length === 0],
];

console.log(`\nn=${lengths.length} descriptions  min ${lengths[0]}  p25 ${at(0.25)}  median ${at(0.5)}  p75 ${at(0.75)}  max ${lengths.at(-1)}\n`);
for (const [label, value, want, ok] of results) {
    console.log(`  ${ok ? '✓' : '✗'} ${label.padEnd(24)} ${String(value).padEnd(10)} want ${want}`);
}
for (const leak of leaks) console.log(`      leaked title: ${leak.title}`);
for (const card of namedCrawler) console.log(`      named/gendered: ${card.title} — ${card.description} | ${card.reward}`);
for (const card of maybeGendered) console.log(`      review ("the man/woman who"): ${card.title} — ${card.description}`);

const failed = results.filter(r => !r[3]);
if (failed.length) {
    console.error(`\n✗ Style check failed on ${failed.length} measure(s). The model drifts — re-tune BASE_TEMPLATE.`);
    process.exit(1);
}
console.log('\n✓ Style check passed — length distribution and set shape are where the prompt claims.');

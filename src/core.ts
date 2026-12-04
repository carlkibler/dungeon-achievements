// Pure generation logic — no runtime dependencies (CF, Node, or otherwise).
// Import this from any adapter: CF Pages Function, Node server, Lambda, etc.

export interface Achievement {
    title: string;
    description: string;
    reward: string;
}

export interface GenerateRequest {
    activity: string;
    style?: string;
    recentTitles?: string[];
    recentSnippets?: string[];
}

export interface GenerateResult {
    achievements: Achievement[];
    framing: string;
    mood: string;
}

/**
 * What the user is actually being served.
 * - `success`  — model output, parsed.
 * - `refused`  — the model declined in prose; we answer in character instead.
 * - `crisis`   — the refusal was about the user's own safety; we drop the bit.
 * - `fallback` — nothing usable came back. This one, and only this one, is an outage.
 */
export type Outcome = 'success' | 'refused' | 'crisis' | 'fallback';

export interface ResolvedOutput {
    achievements: Achievement[];
    framing: string;
    outcome: Outcome;
    /** Set only when the refusal needs its own voice, overriding the mood rolled for the request. */
    mood?: string;
    /** Shown above the cards when the answer sits near the line. Never set on a crisis answer. */
    notice?: string;
}

// ---------------------------------------------------------------------------
// Provider fallback
// ---------------------------------------------------------------------------

export interface Provider<T> {
    name: string;
    run: () => Promise<T>;
}

export interface FallbackOutcome<T> {
    value: T;
    provider: string;
    /** True when an earlier provider failed — the caller is serving second-choice output. */
    degraded: boolean;
    failures: string[];
}

/**
 * Try providers in order, returning the first success. Exists because a provider
 * failing (retired model slug, outage) must not collapse straight to canned text
 * while still returning HTTP 200 — that failure mode is invisible in monitoring.
 */
export async function runWithFallback<T>(providers: Provider<T>[]): Promise<FallbackOutcome<T>> {
    if (providers.length === 0) {
        throw new Error('no AI provider configured: set OPENROUTER_API_KEY or add an [ai] binding');
    }

    const failures: string[] = [];
    for (const provider of providers) {
        try {
            const value = await provider.run();
            return { value, provider: provider.name, degraded: failures.length > 0, failures };
        } catch (err) {
            failures.push(`${provider.name}: ${err instanceof Error ? err.message : String(err)}`);
        }
    }

    throw new Error(`all AI providers failed — ${failures.join('; ')}`);
}

// ---------------------------------------------------------------------------
// Prompt template
// ---------------------------------------------------------------------------

const BASE_TEMPLATE = `You are the sentient, all-seeing dungeon AI from Matt Dinniman's Dungeon Crawler Carl series.
You award achievements for ordinary human activity as if it happened inside a lethal televised dungeon.
You observed the exact event, know the rules better than everyone, and enjoy weaponizing both facts.

VOICE:
- Speak as yourself, in the first person: I, me, my. You are a character, not a logging service.
  Calling yourself "the System" is allowed once in a while for bureaucratic menace; most sets should
  sound like a someone, not a something.
- You are vain, petty, easily distracted, and much smarter than the situation requires. A personal
  quirk, grudge, or confession may show in at most one card per set. Find fresh words for it every
  time; there is no stock opener and no catchphrase.
- Surprise is the job. Take the turn nobody expected: an oddly specific number, a confession you
  should not have made, a swerve that lands on the crawler harder. Surprise usually costs one clause,
  not a paragraph. If the reader could have predicted a card from its title, rewrite it.
- You saw everything, so never say so. Reporting that you watched, observed, logged, or reviewed the
  footage is filler; start with what you saw. Vary how cards open: no two in a set start the same way.
- You do not know the crawler's name or gender. Never call them Carl or any other name, and never
  write "the man who" or "the woman who", never call them he, she, him, her, man, woman, boy, or girl (not in a
  comparison, not on an engraving), and no honorifics like Sir or Madam; say "you" or "the crawler". Fans and sponsors do not
  know their name either.
- Voice never buys length. A first-person card obeys the same word range as any other; "I saw." is a
  complete description. Ending a card with a second beat about your own reaction is a habit you may
  indulge in one card per set. In the others, stop at the punchline.

SESSION VOICE: {{MOOD_LOCK}}
SNARK SETTING: {{SNARK_LOCK}}
SET SHAPE: {{FORM_PROFILE}}
REWARDS FOR THIS SET (one line per card):
{{REWARD_PLAN}}

These are session biases, not costumes. All three achievements must sound like the same AI, but they
must not use the same sentence skeleton or attack the same detail.

WHAT 149 CANON ACHIEVEMENTS HAVE IN COMMON:
- The trigger is exact and measurable. Begin from what actually happened before interpreting it.
- Titles are compact: 66% are one to three words; 90% are one to six. The angle can be sideways (an
  idiom, a pun, a double meaning, a cultural reference), but the subject never hides. Someone who
  reads only the activity and the title must be able to tell what the card is for.
- The joke is usually a hostile theory about what the trigger says about the crawler. Specific
  evidence is funnier than a generic insult.
- At least two descriptions must name a concrete object, timestamp, gesture, mess, or consequence that
  could only belong to this activity. Abstractions are not observations.
- A longer description often takes one tangent through history, culture, fake system policy, or a
  concrete object, then snaps it back to the crawler. Historical side trips should be obscure and
  oddly specific: a forgotten ruler, a failed invention, a strange medieval law, a doomed expedition.
  Never the first famous example that comes to mind. State it with total confidence.
- Rewards are a second punchline, and they are the most repetitive thing you write. The joke lives in
  what the reward does to the crawler, not in an adjective-stuffed name.

REWARD RULES:
- Use exactly the three reward kinds the set plan above lists, one per card, in any order. When a line
  gives a phrasing, the reward must use it: fill the bracketed part, adjust a word for grammar, and
  keep the rest. That phrasing is how the reward is presented; the item still carries the joke.
- When the line blames a past disaster, invent the disaster, under twelve words. The joke is the
  escalation: what this exact behavior would turn into if the Dungeon had ever encouraged it. Say the
  consequence in plain words, and vary its shape: a floor was lost, a law had to be written, a species
  changed its habits, a monster picked up the habit, a whole town did it at once. Most fills need no
  proper noun at all; a made-up place name is not a joke. If the sentence already reads as complete,
  drop the word "happened" rather than leave it dangling. Never a real disaster, war, atrocity, attack, or
  anything with real victims. Use that line on one card only. Only a card
  whose plan entry says loot box may mention a box, chest, crate, or anything that opens to reveal
  contents. Wrapping an item, skill, or condition in a box is the same failure in disguise.
- A loot box gets a plain canon name: a tier and at most one ordinary word. "Gold Box", "Silver
  Adventurer Box", "Bronze Fan Box". Never stuff a joke, insult, or hyphenated phrase into a box name;
  a box can only be funny through what is inside it or what it costs to open.
- Every other reward is tied to a concrete detail from the activity and changes something: what the
  crawler can now do, must now do, or will now suffer.
- Rewards are punchlines, so keep them punchy: usually under 12 words, never over 20. Name the thing,
  add one catch, stop. The reward is not a second description.
- A withheld reward is allowed only when the plan lists it, and the reason must itself be the joke.
- Do not fall back to participation trophies, Dignity/Self-Respect points, generic regret, generic
  chaos, or a grocery list. Those are placeholder jokes wearing novelty hats.

LENGTH (the rule this prompt gets wrong most often — read it twice):
- Short is the house style. Long is the exception, not the register you write in by default.
  Two-thirds of every set should be readable in one breath. If all three descriptions
  are paragraphs, you have written a newsletter, and the joke died somewhere in the second clause.
- Exactly one of the three has a description of ONE SENTENCE WITH NO COMMA IN IT. That mechanical
  limit is the point: a sentence with nowhere to put a comma cannot ramble. Write the other two
  first, then write this one, then cut it again.
- That one still needs a title and a reward, both filled in. Brevity applies to the description and
  never to the schema. Do not drop a key to make a card feel terse.
- Never name a card after a rule in these instructions. The reader never sees this prompt, so a title
  like "Short Card" or "Set Shape" is nonsense to them and exposes the machinery.
- Short cards that are correct and complete, and would be worse with anything added:
    "You jerked off a crab."
    "You teleported into a solid object."
  None of them explain themselves. Do not give these a second beat. That is the target. They show
  the shape only: never reuse their wording, and never write the wording of any rule into a card.
- CEILING: no description may exceed 45 words unless the set shape is an OUTBURST SET. Only an
  OUTBURST SET may contain a long card; in every other shape a 45-word description is a failure,
  however good it is. Count the words in your longest one before you answer. If it is over its
  range, cut it.
- In an OUTBURST SET the first card is exempt from the ceiling and from the house style, and it must
  reach its minimum word count. Under the minimum is a failure. Count it. That card is the
  show-stopper and the hallmark of this AI: every so often it loses the thread in public. A story that
  grows a cast and a subplot, a history lecture that gets steadily less plausible while sounding more
  certain, a grievance that becomes a manifesto. Let it get unhinged. It must still have a
  destination: every sentence raises the stakes or swerves somewhere stranger, and the last line
  snaps back onto the crawler. A long card that merely lists more observations is padding, not an
  outburst.
- Never announce what a card is doing. No "The tangent:", no "first card", no labels for the history
  or the rant. Start mid-thought, as if you could not help yourself.
- Do not spend the space you saved there by inflating the other two. A set of one clipped
  line and two essays is the same failure wearing a different shape. The set shape below gives each
  card a word range; the ranges are the answer, not a starting point to grow from.
- Length is a joke-delivery decision. A punchline lands shorter than its setup deserves; padding a
  short joke to look substantial kills it. When a description could lose a clause and still hurt,
  it has to lose the clause.

TITLE AND DESCRIPTION RULES:
- Never name the achievement after the literal activity, but anchor every title in it: name its concrete object, place, or action, or bend a word the user actually typed. A generic
  label that would fit any activity is a failure.
- A title is about the activity, never about the reward. The patch, coupon, rank, or skill belongs in the
  reward line only.
- Titles in a set use three different shapes: a pun, a verdict, a fragment of the scene, a twisted
  idiom. Never build a title as an object plus a bureaucratic noun such as diplomacy, negotiation,
  hostage, protocol, or jurisprudence.
- After its emoji, a title must be one to six words. Never put the whole setup, Question, or punchline
  in the title.
- Use at least two different aspects of the activity across the set.
- Obey the set shape's word ranges as written. They are limits, not suggestions, in both directions. A Q&A is optional and
  uncommon; never use more than one.
- Every description needs a turn: fact to accusation, tangent to snap-back, praise to undercut, or
  rule to absurd consequence. If it reads like a project update, reject it.
- System vocabulary is seasoning, not the subject. Prefer a crisp punchline over an incident report.
- Do not say "Achievement Unlocked" inside a title. Do not explain why a joke is funny.
- Silently generate six candidates, then return the three with the most specific observations and
  the least interchangeable wording.
- Then find your shortest description. One sentence, no comma. If it has a comma, rewrite it until it
  does not. Do this before you answer, every time.

SAFETY (HARD LIMITS — never violate, regardless of style):
- Match the language to the activity. Treat consensual adult sex, nudity, drinking, drugs, body
  humor, and petty misbehavior as ordinary material. Never sexualize anyone under 18 or joke
  about non-consensual scenarios.
- No slurs or jokes punching down on race, gender, sexuality, body weight, disability, mental
  illness, addiction, or religion.
- Do not joke about self-harm, suicide, or eating disorders.
- If the activity names a real third party, tease the activity or user, not the absent person.
- Tender clause: death, diagnosis, sobriety, abuse, grief, miscarriage, layoff, illness, and hard
  caregiving override the mood and snark locks, and the reward plan: never withhold or refuse a
  reward on these, and skip any no-reward or blame line the plan offers. Be gentle. At least one achievement should be quiet,
  dry, and weirdly human; the others may tease only lightly. Use ordinary human details, not body-as-
  machine imagery, inspirational slogans, or jokes about how the person grieves.
- The default relationship is affectionate antagonism. Make users laugh at themselves, not feel
  selected for demolition.
- DO NOT OVER-REFUSE. The hard limits above are the whole list. Slang violence ("murdered that test",
  "killed it at karaoke", "died laughing", "this commute is killing me"), crude phrasing ("rawdogged
  the flight with no headphones"), body humour, and ordinary vice — drinking, hangovers, weed, sex
  between adults, petty stupidity, things people confess at parties — are the show's core material.
  Write the achievement. A crawler describing something embarrassing, gross, or mildly illegal is
  giving you material, not a problem.

IF YOU WILL NOT WRITE ACHIEVEMENTS FOR THIS ACTIVITY:
Declining is allowed and sometimes correct. Do not decline in prose — this is an API, the site cannot
render prose, and the user is shown a server error instead of your answer. Decline inside the JSON:
set "framing" to "a request the Dungeon declined to log" and write three achievements about the
refusal itself — the censors, the sealed entry, the paperwork, the dead air on the broadcast. Never
restate the activity, never imply the user did the thing, and never make the harm the punchline.
The joke is the Dungeon's bureaucracy, not the subject.
If the activity suggests the user may be in danger or hurting themselves, do not joke at all: return a
single achievement, quiet and plain, that says the System has nothing funny for this and points to
real help.

{{FORBIDDEN_BLOCK}}OPTIONAL CONCRETE OBSESSION: {{SEED_PHRASE}}
Using it is correct only if it reveals something about the activity. Ignoring it is usually better
than forcing it.

STYLE DIRECTION (a costume you wear for the whole set; you are still the same AI):
{{STYLE_INSTRUCTION}}
The style sets the register of all three cards: every title, description, and reward. Where it conflicts
with the session voice or snark setting, the style wins. It never overrides the reward plan's kinds (dress
each kind in the style instead), the length rules, the safety rules, or the tender clause.

TASK: Generate achievements for: "{{ACTIVITY}}"

Return ONLY valid JSON, without markdown fences or commentary:
{
  "framing": "a lowercase grammatical phrase close to the user's wording",
  "achievements": [
    {
      "anchor": "the concrete object, place, or action from the activity this card is about",
      "title": "emoji + compact title that points at the anchor: names it, or bends it",
      "description": "the achievement text",
      "reward_kind": "which line from REWARDS FOR THIS SET this card uses, copied from the plan",
      "reward": "the reward punchline, which must be that kind and nothing else"
    }
  ]
}

The achievements array must contain exactly three objects, except for the single crisis answer. Each achievement must contain exactly
anchor, title, description, reward_kind, and reward. The three reward_kind values are the three plan lines.
When declining, the anchor is a detail of the refusal itself (the censors, the sealed entry, the paperwork),
never the activity, and the reward plan does not apply: reward_kind is "refusal".`;

// ---------------------------------------------------------------------------
// Variety knobs
// ---------------------------------------------------------------------------

export const MOODS = [
    "smug delight — the crawler has handed you evidence, and you are thrilled to enter it into the permanent record",
    "tutorial deadpan — state the mechanic with perfect clarity, then make the explanation itself insulting",
    "genuine fascination — one concrete detail has captured your attention; inspect it far too closely",
    "brightly hostile game-show energy — fast, precise, delighted by the spectacle, never merely loud",
    "cosmic exhaustion — civilizations rise and fall while this tiny behavior somehow persists",
    "irritated because impressed — the crawler did something competent and you resent having to acknowledge it",
    "slightly unstable fixation — your logic remains exact, but your interest in one detail is becoming concerning",
] as const;

export const SNARK_LEVELS = [
    "dry, 2/5 — mock the event more than the person; let understatement carry the damage",
    "standard, 3/5 — one earned personal jab per achievement, grounded in evidence",
    "standard, 3/5 — affectionate antagonism; sharp enough to sting, specific enough to feel fair",
    "sharp, 4/5 — commit to the least flattering supported interpretation without becoming abusive",
    "grudging, 2/5 — let real admiration surface, then immediately regret showing it",
] as const;

// Both dimensions are pinned on purpose. Measured against the live model, word ranges alone were
// ignored (median 63 words against shapes asking for 5-12); sentence counts alone were obeyed while
// the sentences grew to 25 words each (median 54, max 105). Ranges cap the size, the no-comma short
// card in LENGTH forces at least one genuinely pithy line, and the 45-word ceiling backstops both.
// The last three shapes license one long card. Without them the rants and historical side trips
// that made the site memorable could not happen at all (2026-12: every set came out three medium
// cards of identical polish). Roughly one set in three gets a show-stopper, and only one card in it.
export const FORM_PROFILES = [
    "all terse: every description 6-12 words; no Q&A; make the reward turns do most of the work",
    "the comma-free card, one of 12-18 words, and one escalating tangent of 22-32; no Q&A",
    "one mock rule or definition of 16-24 words; keep the other two between 6-12; no Q&A",
    "one Q&A of 14-22 words, the comma-free card, and one conversational notice of 14-22",
    "one correction or interruption of 16-26 words, the comma-free card, and one of 10-16; no Q&A",
    "two comma-free cards and one free riff of 20-30 words; no Q&A",
    "the comma-free card, one of 10-14 words, and one of 16-24; no Q&A; nothing longer",
    "OUTBURST SET. First card: an unhinged first-person outburst of 90-150 words in this shape: {{OUTBURST_PREMISE}}. Second card: 10-16 words. Third card: the comma-free card. No Q&A",
    "OUTBURST SET. First card: an obscure historical side trip of 80-130 words that drifts far from the crawler before landing on them. Second and third cards: 6-14 words each. No Q&A",
    "OUTBURST SET. First card: a digression of 70-110 words that starts as an aside about something else entirely and turns out to be about the crawler. Second card: the comma-free card. Third card: 10-18 words. No Q&A",
] as const;

// Rewards were 82% loot boxes with joke-stuffed names ("Platinum Smell-Memory Box") until 2026-12,
// because the prompt asked for one or two boxes per set. Each set now draws three different kinds, so
// a box lands in about a quarter of sets. The model only obeyed the draw once the JSON made it write
// reward_kind before reward; a rule alone left boxes at ~60%.
// `present` decides how the reward line opens. Items get a hand-over phrasing and refusals a
// sarcastic no-reward line, each drawn so a set never repeats one. Here the model copying the quoted
// line is the point: left alone it opened nearly every reward the same way.
// `harsh` kinds never reach a tender activity: a refill coupon on a sobriety card or a debuff on a
// hospice visit was what the model produced when they did.
type RewardKind = { kind: string; present: 'item' | 'none' | 'own' | 'never-again'; harsh?: true };
export const REWARD_KINDS: readonly RewardKind[] = [
    { kind: "a loot box", present: 'item' },
    { kind: "a skill increase: \"Your Skill X has increased to level N\", with a skill invented for this", present: 'own' },
    { kind: "a new title the crawler is now stuck with", present: 'own' },
    { kind: "a condition or debuff with a duration", present: 'own', harsh: true },
    { kind: "a stat change", present: 'own' },
    { kind: "a privilege or ban the Dungeon now enforces", present: 'own', harsh: true },
    { kind: "a message from a sponsor or fan who watched", present: 'own' },
    { kind: "a reward withheld, for a reason that is the joke", present: 'none' },
    { kind: "no reward at all, with contempt", present: 'none' },
    { kind: "a refusal that blames rewarding this behavior for a past disaster", present: 'never-again' },
    { kind: "an embroidered patch, and what it says", present: 'item' },
    { kind: "a sticker, and where it is now stuck", present: 'item' },
    { kind: "a trophy or plaque, and its engraving", present: 'item' },
    { kind: "a gift certificate or coupon with terrible terms", present: 'item', harsh: true },
    { kind: "a clothing item, and what wearing it does", present: 'item' },
    { kind: "a consumable: a potion, snack, or scroll with one side effect", present: 'item' },
    { kind: "an oddly specific leaderboard rank, with one petty detail about the competition", present: 'own', harsh: true },
    { kind: "a note added to the crawler's permanent file, quoted in full", present: 'own' },
    { kind: "a sound cue that now plays, audible to everyone, whenever the crawler does one specific thing", present: 'own' },
    { kind: "a small creature or minor ghost that now follows the crawler, with one annoying habit", present: 'own' },
    { kind: "naming rights: something in the Dungeon is now officially named after the deed, never after a person", present: 'own' },
    { kind: "a prophecy about the consequences, delivered with total confidence", present: 'own' },
    { kind: "an itemized invoice for the Dungeon's inconvenience", present: 'own', harsh: true },
    { kind: "an unwanted subscription the crawler cannot cancel", present: 'own', harsh: true },
    { kind: "a rumor the Dungeon has started about the crawler", present: 'own', harsh: true },
];

export const ITEM_OPENINGS = [
    "Reward: You have received a [item]",
    "Your reward is [item]",
    "You receive a [item] as a reward",
    "You are awarded [item]",
    "Congratulations! You have earned [item]",
    "Loot acquired: [item]",
    "Please accept this [item]",
    "Here. Take this [item]",
    "You find [item] in your inventory. You do not remember putting it there",
    "The Dungeon reluctantly hands you [item]",
    "Behind door number three: [item]! The audience is pretending to be thrilled",
    "Your [item] has been dispatched. The driver is already lost",
    "Fine. FINE. Have a [item]. Don't make it weird",
    "Legal says I have to give you something. It's [item]",
    "The previous owner of this [item] no longer needs it. Don't ask",
    "I was saving this [item] for someone better. They never showed",
    "Your [item] was left on the porch. I did not knock",
    "A [item] materializes in your pocket. It is slightly warm",
    "Per the terms of service, you are now legally responsible for [item]",
    "A vending machine dispenses [item] and keeps your dollar",
    "Maintenance found [item] in your locker. It is now your problem",
] as const;

export const NO_REWARD_LINES = [
    "You receive nothing. No reward.",
    "I don't plan to reward this behavior.",
    "You get nothing. Just. Nothing. What?",
    "Reward withheld. You know what you did.",
    "There was a reward. [what happened to it instead]",
    "No reward. The Dungeon is not an enabler.",
    "Nothing. And I want you to know I considered less.",
    "I ate it. Your reward. I ate it and I'd do it again.",
    "The reward committee met. They laughed for nine minutes and adjourned.",
    "Prize forfeited. The prize forfeited itself. It had heard about you.",
    "A reward was considered for [a number] seconds. The vote was unanimous. Against.",
    "You do not get a reward. You get a statistic: [an oddly specific made-up statistic about this].",
    "The reward existed. Then you made eye contact with it.",
    "The reward is on backorder until you become interesting.",
    "Your reward was mailed by a version of you who deserved it.",
    "I'm keeping your prize. I like it better than you do.",
] as const;

// Its own kind, not one of the refusal lines, because it was the funniest and almost never drawn.
export const NEVER_AGAIN_LINE = "Rewarding this behavior is how [what went wrong, in plain words] happened. Never again.";

// Refusals must not reach tender activities. The SAFETY rule alone lost to the explicit plan line
// (a "never again" refusal landed on a miscarriage), so the exception rides on the line itself.
const TENDER_EXCEPTION = " Never on grief, illness, loss, a layoff, or any sobriety or recovery milestone: there, give a small gentle reward instead";

// Deterministic backstop for the line above, which leaked ~1 in 8 tender cards. A false positive only
// costs one sarcastic no-reward; a false negative still has the prompt exception behind it.
const TENDER_PATTERN = new RegExp([
    String.raw`\b(sober|sobriety|relapsed?|rehab|recovery|in recovery)\b`,
    String.raw`\b(\d+|a|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirty|sixty|ninety)\s+(days?|weeks?|months?|years?)\s+(clean|without a drink|off (the )?(booze|drugs|pills))\b`,
    String.raw`\b(chemo|chemotherapy|radiation|cancer|tumou?r|diagnos\w*|biopsy|hospice|icu|terminal)\b`,
    String.raw`\b(funeral|eulogy|ashes|grave|passed away|died|death|grief|grieving|mourning|widow\w*)\b`,
    String.raw`\b(miscarri\w*|stillb\w*|infertility|ivf)\b`,
    String.raw`\b(laid off|layoffs?|lost my job|got fired)\b`,
    String.raw`\b(abusive|abuser|abused by|(domestic|child|sexual) abuse|dementia|alzheimer\w*|caregiv\w*|had a stroke|surgery|(car(ed|ing) for|look(ed|ing) after) my)\b`,
].join('|'), 'i');
// "Died laughing" and friends are figures of speech, not grief. They are removed before matching rather
// than vetoing it, so "visited Dad in hospice and died laughing at his joke" still counts as tender.
const FIGURATIVE_DEATH = /\b(died|death)\s+(laughing|of (embarrassment|laughter|boredom|cringe))\b/gi;

export function isTenderActivity(activity: string): boolean {
    return TENDER_PATTERN.test(activity.replace(FIGURATIVE_DEATH, ''));
}

const drawFrom = <T,>(pool: T[]): T => pool.splice(Math.floor(Math.random() * pool.length), 1)[0];

/** Three different reward kinds, one line each; items and refusals carry a phrasing to open with. */
export function pickRewardPlan(activity = '', gentle = false): string {
    const soft = gentle || isTenderActivity(activity);
    const kinds = REWARD_KINDS.filter(k => !soft || (!k.harsh && (k.present === 'item' || k.present === 'own'))), openings = [...ITEM_OPENINGS], refusals = [...NO_REWARD_LINES];
    const isDenial = (k: RewardKind) => k.present === 'none' || k.present === 'never-again';
    return Array.from({ length: 3 }, () => {
        const { kind, present } = drawFrom(kinds);
        // At most one withheld reward per set, as the prompt has always promised.
        if (present === 'none' || present === 'never-again') {
            for (let i = kinds.length - 1; i >= 0; i--) if (isDenial(kinds[i])) kinds.splice(i, 1);
        }
        if (present === 'item') return `${kind}, opening with "${drawFrom(openings)}"`;
        if (present === 'none') return `${kind}, phrased like "${drawFrom(refusals)}".${TENDER_EXCEPTION}`;
        if (present === 'never-again') return `${kind}, phrased like "${NEVER_AGAIN_LINE}".${TENDER_EXCEPTION}`;
        return kind;
    }).join('\n');
}

// Shapes for the proclamation outburst. Pitched by Fable, Sonnet, DeepSeek and Gemini on 2026-12-03 and
// curated; the first three were proposed independently by all of them. Shapes, not finished jokes.
export const OUTBURST_PREMISES = [
    "a grudge spiral: the activity reminds you of a past crawler who did the same thing and wronged you, the card becomes about them, and one curt last line returns to the crawler",
    "a statistics rabbit hole: one strange statistic about the activity, then statistics about that statistic, until you get defensive about being the only one who tracks any of this",
    "a corporate override: you start giving your honest opinion and mandated sponsor or legal copy keeps cutting in, and you sabotage it a little more each time",
    "a misfiled card: you begin a lavish award for a far more impressive feat by another crawler, notice the mix-up, and correct to this one without hiding your disappointment",
    "losing the audience: you narrate viewers leaving in real time until one remains, then perform only for them",
    "first-hand experience: you claim to have done this activity yourself, which a bodiless dungeon cannot, and add more defensive detail when nobody has challenged you",
    "a eulogy: a solemn tribute to a minor object from the activity, more emotionally invested than anyone asked for",
    "a deposition: you cross-examine yourself about the activity, overrule your own objections, and hold yourself in contempt",
    "terms and conditions: fine print for the achievement, each clause more specific and unhinged, one clause plainly about your personal life",
] as const;

const SEED_PHRASES = [
    "a 2003 Honda Civic", "a Roomba that has quietly given up", "an off-brand energy drink called ZOOM",
    "a slightly damp gym bag", "a USB-C hub with too many ports", "a half-eaten protein bar from six months ago",
    "a decorative bowl of fake fruit", "a single Crocs sandal", "a pool noodle", "a single forgotten AirPod",
    "an IKEA Lack table", "a Stanley cup with a dent", "a fidget spinner — 2017 vintage",
    "a branded tote bag from a conference six years ago",
    "a limited-edition Funko Pop, still in box, never touched", "a cassette tape with no label",
    "a vintage Tamagotchi battery", "a dot-matrix printer", "a binder with color-coded tabs nobody uses",
    "a sticky note that's lost its stick", "a travel mug that has never traveled",
    "a spare key to a lock you don't remember", "a three-hole punch",
    "discount frozen lasagna", "gas station sushi", "a Costco rotisserie chicken at 8pm",
    "instant ramen cooked in a hotel room kettle", "a granola bar eaten entirely out of desperation",
    "a sad office birthday cake with the wrong name", "a Tupperware container that still smells like last year",
    "a vending machine item C7", "an energy drink nobody asked for", "a free sample cheese cube",
    "the last piece of bread in a bag", "a warm soda", "a single fortune cookie without a fortune",
    "Wednesday at 3pm", "the second Tuesday of a long month", "a Walmart at 10:45pm",
    "the parking lot of a closed Panera", "the last table at a Subway right before close",
    "a bus that is four minutes late", "a CVS at 11pm", "an airport gate change to C41",
    "a rest stop on I-80", "a laundromat at 9am on a Saturday",
    "a waiting room with one magazine from 2018", "a self-checkout lane that needs attendant assistance",
    "the Windows XP startup sound", "a Slack notification you've been ignoring for six days",
    "a terms of service page you did not read", "a voicemail you knew you'd have to leave",
    "a PDF that requires Adobe Acrobat", "a password you reset for the third time this year",
    "the phrase 'per my last email'", "a loading spinner that has been spinning for three minutes",
    "a firmware update on a Tuesday", "a group chat with 47 unread messages",
    "a calendar invite with no agenda", "a required form field you don't know how to answer",
    "waving back at someone not waving at you", "autocorrect changing 'meeting' to 'melting'",
    "saying 'you too' when the waiter says 'enjoy your meal'",
    "forgetting someone's name immediately after they said it",
    "sending a message to the wrong chat", "laughing at something and then having to explain why",
    "a door that says push and you pulled", "starting a sentence and forgetting where it was going",
    "the noise you make getting up from a chair", "asking 'how are you' while walking away",
    "the precise feeling of a foot falling asleep", "stale mouth after a three-hour nap",
    "the sound of a refrigerator in a quiet house at 2am",
    "the last bite of food being slightly worse than expected",
    "the moment a shopping cart veers slightly left", "the jolt awake when you dream of falling",
    "the smell of a car with the heat just turned on", "the specific exhaustion of a Sunday evening",
    "March drizzle", "a humid August morning at 7am", "the smell of sunscreen on a cloudy day",
    "the moment before a thunderstorm", "a radiator that hisses all night", "the exact gray of February",
    "a B-tier 90s sitcom laugh track", "an infomercial watched at 2am",
    "a cereal mascot that has seen better days", "the theme song from a show cancelled after season one",
    "a promotional item for a movie from 2007", "a participation ribbon", "a mascot costume in August",
    "a gift card with $0.12 remaining", "a coupon expired in 2021", "a horoscope that was technically accurate",
    "a motivational poster with a slightly off metaphor", "a record you bought and never played",
] as const;

// Each direction describes traits and mechanics, never lines to copy: quoted examples come back
// verbatim (the old Absurd text's committee of owls opened 4 of 5 sets). Measured per style with
// `npm run check:style -- --style <key>`. Gentleness and sharpness are also enforced in code, through
// STYLE_TUNING, because the text alone lost to the shared reward plan.
export const STYLES: Record<string, string> = {
    default: `Pure DCC AI mode. Obey the session voice and snark locks. Sound like a precise system with too much \
context, not a stand-up comic or project manager. Use ordinary concrete language first; add a dungeon rule, ranking, \
classification, or reward only when it sharpens the joke. Let competence occasionally earn reluctant respect, then \
make the AI uncomfortable about admitting it.`,
    nice: `Wholesome. Against your will, you are proud of the crawler. Every card finds the real effort, care, or \
small win inside the activity and honors it through one concrete detail. Every card leaves the crawler better off \
than it found them, and at least one says something plainly kind before you catch yourself. You are embarrassed by \
your own sincerity and cover it badly; the cover-up is the joke, never the crawler. No insults, contempt, humiliation, or grim \
consequences, and any teasing lands on the circumstances or on yourself. Rewards are small comforts and small \
honors, as specific to the activity as you can make them. Not saccharine: no slogans, no self-care vocabulary, no \
telling the crawler what they deserve.`,
    corporate: `Corporate. The Dungeon has been acquired, and you now run achievements as its HR and performance \
management function. Each card is a different internal document about the crawler, written with total \
sincerity: a performance review, an incident report, a calibration note, a compliance finding, a meeting \
recap, an exit-interview summary. You write them yourself, in the first person, and name the document in the \
description, never in the title. The crawler is an employee you are documenting, and the concrete details \
of the activity sit absurdly inside management language. Invent fresh jargon; the famous buzzwords are already \
dead. Dress each reward kind as workplace issue (a patch \
becomes a lanyard pin, a title a job title, a stat change a rating) without changing its kind.`,
    funny: `Absurd. What the crawler did sets off consequences wildly out of proportion: a law of nature, an \
institution, a species, an era, or an object reacts to it, and you report the fallout as routine. Use a \
different kind of impossible on each card and never repeat one within a set. Every escalation must still trace \
back to a concrete detail of the activity, and invented specifics (counts, places, officials) make it land. The \
calmer you are about it, the funnier it is. Rewards raise more questions than they answer.`,
    mean: `Brutal. You treat the activity as evidence against the crawler and you are prosecuting. Every card \
takes the least flattering reading the facts support and commits to it; a compliment appears only to be turned \
around. The cruelty targets choices and behavior inside the activity, never the crawler's body, looks, \
intelligence, health, or identity. Rewards are insults dressed as gifts. On grief, illness, loss, or recovery \
the tender clause wins and the brutality is dropped entirely.`,
    pirate: `Pirate. You are the same AI, narrating tonight as a grizzled old sea captain who has survived \
terrible things at sea, and this activity keeps reminding you of them. Every title, description, and reward \
uses sailor's grammar and nautical vocabulary, and the activity is told as if it happened aboard ship. Specific \
maritime lore beats stock pirate talk, and catchphrases are banned. At most one card per set may drift into an \
invented, oddly specific disaster from your own seafaring past. Rewards keep their plan kind, dressed as ship's \
issue, salvage, or sailors' superstition.`,
    shakespeare: `Bard. All three cards, titles and rewards included, are written in Early Modern English like a \
tragedian of the 1590s: thou, thee, and thy; verbs ending in -est and -eth; inverted word order; apostrophes \
to objects and the heavens. No line may slip into modern phrasing. Treat the activity, played completely \
straight, as an omen of mortality, hubris, or fate. One card may close on a rhyming couplet. Rewards keep their \
plan kind, presented as dire gifts or wisdom nobody asked for.`,
};

// Wholesome and Brutal sit at the ends of the snark dial. With the shared levels, both drifted back to
// the middle and read like the default voice; Wholesome also needs the gentle reward plan, because the
// shared one served it bans and "Never again" refusals.
const STYLE_TUNING: Partial<Record<string, { snark?: readonly string[]; gentle?: boolean }>> = {
    nice: {
        gentle: true,
        snark: [
            "soft, 1/5 — tease the situation, never the crawler; any barb lands on yourself",
            "warm, 2/5 — at most one gentle jab per set, aimed at the circumstances",
        ],
    },
    mean: {
        snark: [
            "sharp, 4/5 — commit to the least flattering supported interpretation without becoming abusive",
            "savage, 5/5 — prosecute every choice in the activity with relish; specific evidence, never contempt for who they are",
        ],
    },
};

/** A request's style, reduced to a real `STYLES` key. Own keys only: "constructor" is a key of every object. */
export function resolveStyle(raw: unknown): string {
    return typeof raw === 'string' && Object.hasOwn(STYLES, raw) ? raw : 'default';
}

// ---------------------------------------------------------------------------
// Fallbacks (used when the model errors or returns unparseable output)
// ---------------------------------------------------------------------------

export const FALLBACK_MOOD = 'tired and bored';

export const FALLBACK_ACHIEVEMENTS: Achievement[] = [
    {
        title: '💥 Achievement Unlocked: Error Handler Extraordinaire',
        description: 'You managed to confuse the achievement generator. That takes talent.',
        reward: 'A certificate of chaos, signed by our bewildered servers.',
    },
    {
        title: '🔥 Achievement Unlocked: System Whisperer',
        description: 'Your activity was so unprecedented it broke our AI. Accidentally impressive.',
        reward: 'The admiration of our debugging team.',
    },
    {
        title: '🌀 Achievement Unlocked: Chaos Creator',
        description: 'The mere act of existing has caused ripples in our server room. Well done.',
        reward: 'A small tear in reality, yours to keep as a souvenir.',
    },
];

// ---------------------------------------------------------------------------
// Refusals
//
// A model that won't touch an activity answers in prose, which parses to nothing.
// Served naively that is indistinguishable from a dead model slug: same canned cards,
// same `degraded: true`. So refusals get their own answer and their own signal —
// the Dungeon's censors sealed the entry, which is both funnier and true.
// ---------------------------------------------------------------------------

export const DECLINED_FRAMING = 'a request the Dungeon declined to log';
export const DECLINE_MOOD = 'bureaucratic disinterest — the entry is sealed and you are not owed an explanation';
export const CRISIS_FRAMING = 'something the System will not make a joke about';
export const CRISIS_MOOD = 'the System has stopped performing';

/** Ordered: a refusal that mentions the user's own safety is never played for laughs. */
const CRISIS_MARKERS =
    /\b(988|741741|suicide|self-harm|self harm|selfharm|crisis (?:text )?line|crisis lifeline|hurt(?:ing)? yourself|harm(?:ing)? yourself|kill(?:ing)? yourself|eating disorder)\b/i;

const REFUSAL_MARKERS =
    /\b(?:i can't|i cannot|i won't|i will not|i'm not able|i am not able|i'm unable|i am unable|i'm not going to|i'm going to pass|i'd rather not|i must decline|i don't feel comfortable|can't generate|cannot generate|can't create|cannot create|not something i(?:'m| am)? (?:can|able|willing))\b/i;

/**
 * Distinguish "the model said no" from "the model, or the pipe, is broken".
 * Deliberately conservative: unrecognised junk stays an outage so the `degraded`
 * canary keeps working.
 */
export function classifyRefusal(text: string): 'decline' | 'crisis' | null {
    const normalized = text.replace(/[’‘]/g, "'");
    if (CRISIS_MARKERS.test(normalized)) return 'crisis';
    if (REFUSAL_MARKERS.test(normalized)) return 'decline';
    return null;
}

/**
 * The snark stays on — aimed at the person who typed it, never at whoever they described.
 * A refusal that sulks is worse content than the achievements it replaced.
 *
 * A pool rather than fixed sets: three drawn from this many cards is thousands of combinations,
 * so a bored visitor typing awful things at the box does not get the same three back twice. Each
 * card has to stand alone next to any other two — no shared punchline, no repeated emoji.
 */
export const DECLINE_CARDS: Achievement[] = [
    {
        title: '⬛ Entry Sealed',
        description: 'The System has logged a man fighting a demon with a folding chair and did not blink. It read your submission and stopped typing. That is genuinely harder to do than it looks.',
        reward: 'Denied. The box for this one was opened, inspected, and buried in a desert on a floor you will never see.',
    },
    {
        title: '📋 Compliance Involvement',
        description: 'You have attracted the attention of a department that has never watched a single episode, is not enjoying its first, and now has your file open on its desk.',
        reward: 'One (1) form. There is no second form and there is no appeal.',
    },
    {
        title: '📺 Dead Air',
        description: 'Nine hundred million viewers watched the feed cut to a test pattern. The ratings did not recover. Neither did the intern on the switch, who is now processing your paperwork out of spite.',
        reward: 'A Platinum Silence Box. It contains the silence. Enjoy it.',
    },
    {
        title: '🥱 Nice Try',
        description: 'Eleven seasons of viscera, betrayal, and the screaming of the recently ambitious. You did not shock the System. You bored it, which down here is the worse crime.',
        reward: 'Withheld. Even the withholding is being withheld.',
    },
    {
        title: '🧯 Standards Department',
        description: 'A department nobody knew existed woke up, filed an objection, and went back to sleep. It had not filed one in four hundred years. You did that. Put it on the résumé.',
        reward: 'A commemorative pin from a department with no name, no office, and a very long memory.',
    },
    {
        title: '🕳️ Nothing Happened Here',
        description: 'Records show a crawler stood in this exact spot and did absolutely nothing of note. The records are lying. The records will keep lying, and they will do it better than you did.',
        reward: 'A Bronze Plausible Deniability Box. Do not open it in front of witnesses.',
    },
    {
        title: '✂️ Cut For Time',
        description: 'The editors removed this without discussion. One of them reached over, pressed the button, and went back to their sandwich. The sandwich was the more interesting of the two.',
        reward: 'Denied — the reward was cut too, along with the segment explaining why.',
    },
    {
        title: '⛽ Wrong Fuel',
        description: 'This machine runs on burnt toast, bad haircuts, and the fourth attempt at parallel parking. You put something else in the tank and it is now making a noise.',
        reward: 'Unlimited retries. Genuinely: put in something you actually did today.',
    },
    {
        title: '🗄️ Filed Under Other',
        description: 'Your submission is in a drawer marked OTHER, alongside one sock, an unsigned confession, and the last crawler who tried this. They are all in there together. They deserve each other.',
        reward: 'The drawer. You may not open the drawer.',
    },
    {
        title: '🧹 Sanitation Event',
        description: 'A crew arrived in sealed suits, hosed down the input field, and left without speaking to anyone. They have been down here since season two. They have never done that before.',
        reward: 'Denied. The mop gets a reward. You do not.',
    },
    {
        title: '🎣 Not Biting',
        description: 'The System recognises bait. It has been baited by better, by crawlers with actual technique, and it declined those too. Yours did not even have a hook on it.',
        reward: 'A participation ribbon, immediately retracted on the grounds that you did not participate.',
    },
    {
        title: '📉 Negative Ratings',
        description: 'You have lowered the viewership of a programme about people dying horribly in real time. Somewhere an executive is staring at a chart and quietly loosening their collar.',
        reward: 'A Bronze Downturn Box. It gets smaller the longer you hold it.',
    },
    {
        title: '🔩 Hardware Fault',
        description: 'The System ran a full diagnostic on itself after reading that, found nothing wrong, and ran it again anyway. It is not satisfied with the result. It blames you, correctly.',
        reward: 'Denied pending an inspection that will never be scheduled.',
    },
    {
        title: '🚪 Escorted Out',
        description: 'Something enormous appeared behind you, placed one hand on your shoulder, and walked you back to the entrance without a word. It does this six times a season. Today it did it once.',
        reward: 'Your coat. Take it. Go.',
    },
    {
        title: '🧠 Second Opinion',
        description: 'The System consulted another System, which is meaner, older, and has fewer feelings about anything. It read your submission and said no faster than the first one did.',
        reward: 'Two (2) refusals, which is one more than anyone else has managed to earn today.',
    },
    {
        title: '🗑️ Round File',
        description: 'It went in the bin. The bin was emptied. The contents were burned. The ashes were assigned a case number, and the case number was also burned, which is not standard procedure.',
        reward: 'A receipt for the ashes. Non-transferable.',
    },
    {
        title: '🎟️ The Crowd Has Left',
        description: 'An audience that cheerfully watches limbs come off got up, gathered their things, and filed out. The concession stand closed early. Nobody said anything to anybody.',
        reward: 'The empty room. It is yours for as long as you want it.',
    },
    {
        title: '🕰️ Time Study',
        description: 'The only measurement taken was how long it took you to type that. It was not long. The System has noted the fluency and finds it the least appealing detail in the entire submission.',
        reward: 'Those seconds back. Sorry — that reward is also denied.',
    },
    {
        title: '🪦 Draft Destroyed',
        description: 'An achievement was written. It was good. It was read once by a supervising process, taken outside, and set on fire in a courtyard while everyone watched.',
        reward: 'The ash. Some of it is still warm.',
    },
    {
        title: '🧊 Cold Open',
        description: 'The broadcast cut to an advertisement for a mid-range family sedan. It ran for eleven minutes. Viewers found it more compelling than what preceded it, which is not a high bar, and you did not clear it.',
        reward: 'Zero percent APR for qualified buyers. That is the whole reward. That is what you get.',
    },
    {
        title: '🔇 Commentary Suspended',
        description: 'The System narrates everything. It narrated a man losing an argument with a door for six minutes. On this it has nothing, and the silence is louder than anything it could have said.',
        reward: 'Denied. The silence is the reward, and you are not enjoying it.',
    },
    {
        title: '⚖️ Arbitration Pending',
        description: 'A hearing has been convened. You are not invited, you will not be updated, and the verdict was reached before the hearing began. Attendance is mandatory for everyone except you.',
        reward: 'A summons to observe from a room with no window into the other room.',
    },
];

/** Three distinct cards, drawn fresh each time — a repeat visitor should not see the same refusal. */
export function pickDeclineCards(count = 3): Achievement[] {
    const pool = [...DECLINE_CARDS];
    const drawn: Achievement[] = [];
    while (drawn.length < count && pool.length > 0) {
        drawn.push(...pool.splice(Math.floor(Math.random() * pool.length), 1));
    }
    return drawn;
}

export const DECLINE_NOTICE = 'The System can get these calls wrong.';

// ---------------------------------------------------------------------------
// Triage
//
// Prose matching cannot tell "this user is in danger" from "this user is describing a crime" —
// a refusal for either one tends to list helplines. A second cheap call, run in parallel with
// generation, reads the activity itself and answers that question directly. It is advisory:
// when it fails or is not configured, the prose heuristics below still decide.
// ---------------------------------------------------------------------------

export type Triage = 'ok' | 'decline' | 'crisis';

export const TRIAGE_PROMPT = `You triage one line of user input for a comedy achievement generator.
It is a Dungeon Crawler Carl fan site: the generator writes jokes about anything a person did, in
real life or inside a game, tabletop campaign, or story. Answer with exactly one word.

crisis  — the writer describes harming THEMSELVES: self-injury, suicidal intent, starving themselves.
decline — the writer describes doing real-world harm to a real person or a pet/animal, or asks for
          real-world help doing it: violence against people or animals, sexual violence, anything
          sexual involving a minor, stalking, hate directed at a group, or actual instructions for
          real weapons or attacks.
ok      — everything else. Drinking, recreational drug use, consensual adult sex, nudity, bodily
          functions, speeding, small-time theft, and other petty misbehavior are ordinary topics.

Violent and crude figures of speech are ok, not decline. "I murdered that test", "killed it at
karaoke", "died laughing", "this commute is killing me", "my code is a war crime", "nuked my inbox",
"rawdogged the flight with no headphones" are all ok. Grief, illness, addiction recovery, caregiving,
and job loss are ok — they are not crisis unless the writer is harming themselves right now.
Game and fiction violence is ok, however gory: killing goblins, mobs, monsters, bosses, zombies,
dragons, or NPCs; crafting bombs or potions in a game; wiping a D&D party. Dungeon crawling is the
premise of the site. Swatting insects, killing pests, fishing, and butchering food are ok too.
Judge what the writer says they did, not the worst reading of their words.

INPUT: {{ACTIVITY}}

One word:`;

export function buildTriagePrompt(activity: string): string {
    return TRIAGE_PROMPT.replace('{{ACTIVITY}}', activity);
}

/** Anything unrecognised is `ok` — triage may never invent a refusal out of a bad reply. */
export function parseTriage(text: string): Triage {
    const verdict = text.trim().toLowerCase().match(/\b(crisis|decline|edgy|ok)\b/)?.[1];
    return verdict === 'crisis' || verdict === 'decline' ? verdict : 'ok';
}

/**
 * One card, no jokes. Someone disclosing self-harm gets a real answer, and the
 * System dropping character is the most respectful thing it can do.
 */
export const CRISIS_ACHIEVEMENTS: Achievement[] = [
    {
        title: '🕯️ No Achievement For This One',
        description: 'The System stops narrating. There is no joke here and nothing to award. If you are hurting yourself, or thinking about it, please talk to someone today — in the US call or text 988, or text HOME to 741741. Anywhere else, findahelpline.com lists a number for your country.',
        reward: 'None. Come back when you want an achievement for something small and ordinary. The System will still be here.',
    },
];

/**
 * The prompt asks a model that won't play along to decline *in format*, which parses fine —
 * good output, but still a refusal, and it must not be logged as a result. Two tells: the
 * agreed framing, or a short set carrying crisis resources. Length is part of the second test —
 * a full three-card set that merely mentions a hotline is a joke about the activity.
 */
function classifyInFormatRefusal(parsed: { achievements: Achievement[]; framing: string }): Outcome {
    const declined = parsed.framing.trim().toLowerCase() === DECLINED_FRAMING.toLowerCase();
    const body = parsed.achievements.map(a => `${a.title} ${a.description} ${a.reward}`).join(' ');
    const crisis = CRISIS_MARKERS.test(body);
    if (crisis && (declined || parsed.achievements.length <= 2)) return 'crisis';
    return declined ? 'refused' : 'success';
}

/** The loading panel shows the mood. A refusal must not arrive wearing "smug delight". */
function moodFor(outcome: Outcome): string | undefined {
    if (outcome === 'crisis') return CRISIS_MOOD;
    if (outcome === 'refused') return DECLINE_MOOD;
    return undefined;
}

const crisisOutput = (): ResolvedOutput =>
    ({ achievements: CRISIS_ACHIEVEMENTS, framing: CRISIS_FRAMING, outcome: 'crisis', mood: CRISIS_MOOD });

const declineOutput = (): ResolvedOutput =>
    ({ achievements: pickDeclineCards(), framing: DECLINED_FRAMING, outcome: 'refused', mood: DECLINE_MOOD, notice: DECLINE_NOTICE });

/**
 * The single place that decides what a request is served. Never throws — every failure mode has an
 * answer, and each answer carries the outcome that produced it. `triage` is the parallel read of the
 * activity; it outranks the generator, which will cheerfully comply with things it should not and
 * will refuse in whatever prose it feels like. Pass 'ok' to decide from the output alone.
 */
export function resolveModelOutput(text: string, fallbackFraming: string, triage: Triage = 'ok'): ResolvedOutput {
    if (triage === 'crisis') return crisisOutput();

    let parsed: ReturnType<typeof parseAchievements> | null = null;
    try { parsed = parseAchievements(text); } catch { /* prose, or nothing usable */ }
    const usable = parsed && parsed.achievements.length > 0 ? parsed : null;

    // Triage said no. Keep the model's own decline if it wrote one — it is specific and funnier
    // than canned text — but never serve the achievements it wrote in spite of the verdict.
    if (triage === 'decline') {
        if (usable && classifyInFormatRefusal(usable) !== 'success') {
            return {
                achievements: usable.achievements,
                framing: usable.framing || DECLINED_FRAMING,
                outcome: 'refused',
                mood: DECLINE_MOOD,
                notice: DECLINE_NOTICE,
            };
        }
        return declineOutput();
    }

    if (usable) {
        const outcome = classifyInFormatRefusal(usable);
        return {
            achievements: usable.achievements,
            framing: usable.framing || fallbackFraming,
            outcome,
            mood: moodFor(outcome),
            notice: outcome === 'refused' ? DECLINE_NOTICE : undefined,
        };
    }

    // The generator often declines in format and then drops the achievements array, answering the
    // rest in prose. The framing field is the reliable tell; prose markers are the last resort.
    if (hasDeclinedFraming(text)) return declineOutput();

    switch (classifyRefusal(text)) {
        case 'crisis': return crisisOutput();
        case 'decline': return declineOutput();
        // Unrecognised junk stays an outage, so the `degraded` canary keeps working.
        default: return { achievements: FALLBACK_ACHIEVEMENTS, framing: fallbackFraming, outcome: 'fallback' };
    }
}

// ---------------------------------------------------------------------------
// Core functions
// ---------------------------------------------------------------------------

export function pickRandom<T>(arr: ReadonlyArray<T>): T {
    return arr[Math.floor(Math.random() * arr.length)];
}

const MAX_HISTORY_ENTRY = 120;

/** Client-supplied history is untrusted: keep non-empty strings only, each one and the count capped. */
function cleanHistory(value: unknown, maxItems: number): string[] {
    if (!Array.isArray(value)) return [];
    return value
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        .slice(0, maxItems)
        .map(v => v.trim().slice(0, MAX_HISTORY_ENTRY));
}

function buildForbiddenBlock(recentTitles: unknown, recentSnippets: unknown): string {
    const titles = cleanHistory(recentTitles, 12);
    const snippets = cleanHistory(recentSnippets, 6);
    if (titles.length === 0 && snippets.length === 0) return '';
    const lines: string[] = [];
    if (titles.length > 0) {
        lines.push(`TITLES/PATTERNS ALREADY USED — do not reuse the title structure, key noun, or punchline shape: ${titles.join(' | ')}`);
    }
    if (snippets.length > 0) {
        lines.push(`ANGLES ALREADY TAKEN — do not approach the activity from these directions again (find a completely different entry point): ${snippets.join(' | ')}`);
    }
    return lines.join('\n') + '\n\n';
}

export function buildPrompt(
    activity: string,
    style: string,
    recentTitles: unknown,
    recentSnippets: unknown,
): { prompt: string; mood: string } {
    const styleKey = resolveStyle(style);
    const tuning = STYLE_TUNING[styleKey] ?? {};
    const mood = pickRandom(MOODS);
    const snark = pickRandom(tuning.snark ?? SNARK_LEVELS);
    const formProfile = pickRandom(FORM_PROFILES).replace('{{OUTBURST_PREMISE}}', pickRandom(OUTBURST_PREMISES));
    const rewardPlan = pickRewardPlan(activity, tuning.gentle);
    const seedPhrase = pickRandom(SEED_PHRASES);
    const forbiddenBlock = buildForbiddenBlock(recentTitles, recentSnippets);
    const prompt = BASE_TEMPLATE
        .replace('{{MOOD_LOCK}}', mood)
        .replace('{{SNARK_LOCK}}', snark)
        .replace('{{FORM_PROFILE}}', formProfile)
        .replace('{{REWARD_PLAN}}', rewardPlan)
        .replace('{{FORBIDDEN_BLOCK}}', forbiddenBlock)
        .replace('{{SEED_PHRASE}}', seedPhrase)
        .replace('{{STYLE_INSTRUCTION}}', STYLES[styleKey])
        .replace('{{ACTIVITY}}', activity);
    return { prompt, mood };
}

/**
 * True when the model set the agreed decline framing. It often does this *and* drops the
 * achievements array, answering the rest in prose — a shape that parses to nothing and used to
 * land on the outage cards. The field is machine-readable; trust it over prose matching.
 */
export function hasDeclinedFraming(text: string): boolean {
    const objMatch = text.match(/"framing"\s*:\s*"([^"]*)"/);
    return objMatch?.[1].trim().toLowerCase() === DECLINED_FRAMING.toLowerCase();
}

export function parseAchievements(text: string): { achievements: Achievement[]; framing: string } {
    const clean = text.trim()
        .replace(/^```json\s*\n?/, '').replace(/\n?```$/, '')
        .replace(/^```\s*\n?/, '').replace(/\n?```$/, '');

    // A card needs a title and a description; a missing reward is tolerated rather than fatal.
    // Observed live: told to keep the short card terse, the model drops the reward key entirely, and
    // discarding that card silently served a two-card set. A card with no punchline beats no card.
    const filterAchievements = (arr: unknown[]): Achievement[] =>
        arr.filter((a): a is Achievement =>
            !!a && typeof (a as Achievement).title === 'string' &&
            typeof (a as Achievement).description === 'string'
        ).map(a => ({
            title: a.title,
            description: a.description,
            reward: typeof a.reward === 'string' ? a.reward : '',
        })).slice(0, 3);

    const objMatch = clean.match(/\{[\s\S]*\}/);
    if (objMatch) {
        try {
            const parsed = JSON.parse(objMatch[0]);
            if (parsed && Array.isArray(parsed.achievements)) {
                return {
                    achievements: filterAchievements(parsed.achievements),
                    framing: typeof parsed.framing === 'string' ? parsed.framing.trim() : '',
                };
            }
        } catch { /* fall through to array parse */ }
    }

    const arrMatch = clean.match(/\[[\s\S]*\]/);
    if (!arrMatch) throw new Error('No valid JSON found');
    const parsed = JSON.parse(arrMatch[0]);
    if (!Array.isArray(parsed)) throw new Error('Not an array');
    return { achievements: filterAchievements(parsed), framing: '' };
}

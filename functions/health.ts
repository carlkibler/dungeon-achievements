import { requestSource } from '../src/request-source';
interface Env { OPENROUTER_API_KEY?: string }

const OPENROUTER = 'https://openrouter.ai/api/v1';
const KEY_WARN_FRACTION = 0.25;   // warn once three quarters of the key's limit is spent
const BALANCE_WARN_USD = 5;

// Metadata only: never invokes a model or returns credentials/account details.
// Running low on money is a warning on a healthy reply, never a failure: /health is public, so the
// warning names the condition but no amounts, and the canary emails it once rather than paging.
export const onRequestGet: PagesFunction<Env> = async ({ env, request }) => {
    const headers = { 'Cache-Control': 'no-store' };
    const reply = (status: 'healthy' | 'degraded', detail: string, warning: string | null = null) =>
        Response.json({ status, detail, warning, check: 'credentials-only', source: requestSource(request) }, { status: status === 'healthy' ? 200 : 503, headers });
    if (!env.OPENROUTER_API_KEY) return reply('degraded', 'Production OpenRouter key is missing.');
    try {
        const auth = { Authorization: `Bearer ${env.OPENROUTER_API_KEY}` };
        const keyResponse = await fetch(`${OPENROUTER}/key`, { headers: auth, signal: AbortSignal.timeout(10_000) });
        if (!keyResponse.ok) return reply('degraded', `OpenRouter key validation returned HTTP ${keyResponse.status}.`);
        const key = (await keyResponse.json() as { data?: { limit?: number | null; limit_remaining?: number | null; expires_at?: string | null; is_management_key?: boolean } }).data;
        if (!key || (key.expires_at && Date.parse(key.expires_at) <= Date.now()) || key.is_management_key ||
            (typeof key.limit_remaining === 'number' && key.limit_remaining <= 0)) {
            return reply('degraded', 'OpenRouter key is expired, unsuitable for generation, or has exhausted its spending limit.');
        }
        const warnings: string[] = [];
        if (typeof key.limit === 'number' && key.limit > 0 && typeof key.limit_remaining === 'number' &&
            key.limit_remaining / key.limit < KEY_WARN_FRACTION) {
            warnings.push('OpenRouter key has spent over 75% of its spending limit.');
        }
        if (await accountBalance(auth) < BALANCE_WARN_USD) warnings.push(`OpenRouter account balance is below $${BALANCE_WARN_USD}.`);
        return reply('healthy', 'Production OpenRouter key is valid and its spending limit is not exhausted. No model inference was performed.',
            warnings.length ? warnings.join(' ') : null);
    } catch {
        return reply('degraded', 'OpenRouter metadata check failed or timed out.');
    }
};

/** Account-wide prepaid balance in USD; Infinity when it cannot be read, so a lookup failure never warns. */
async function accountBalance(auth: Record<string, string>): Promise<number> {
    try {
        const response = await fetch(`${OPENROUTER}/credits`, { headers: auth, signal: AbortSignal.timeout(10_000) });
        if (!response.ok) return Infinity;
        const data = (await response.json() as { data?: { total_credits?: number; total_usage?: number } }).data;
        return typeof data?.total_credits === 'number' && typeof data.total_usage === 'number'
            ? data.total_credits - data.total_usage : Infinity;
    } catch {
        return Infinity;
    }
}

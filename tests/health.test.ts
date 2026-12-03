import { afterEach, expect, it, vi } from 'vitest';
import { onRequestGet } from '../functions/health';
afterEach(() => vi.restoreAllMocks());
const check = (key?: string) => onRequestGet({ request: new Request('https://example.com/health', { headers: { 'X-DA-Request-Source': 'healthcheck' } }), env: { OPENROUTER_API_KEY: key } } as Parameters<typeof onRequestGet>[0]);
it('checks only metadata using the production key and never exposes it', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ data: { limit_remaining: 5 } }));
    const response = await check('secret');
    expect(response.status).toBe(200);
    expect(fetch.mock.calls.map(c => c[0])).toEqual(['https://openrouter.ai/api/v1/key', 'https://openrouter.ai/api/v1/credits']);
    expect(fetch.mock.calls[0][1]?.headers).toEqual({ Authorization: 'Bearer secret' });
    const body = await response.json() as { source: string };
    expect(body.source).toBe('healthcheck');
    expect(JSON.stringify(body)).not.toContain('secret');
});
it('fails missing credentials without making a request', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    expect((await check()).status).toBe(503);
    expect(fetch).not.toHaveBeenCalled();
});
it.each([{ data: { limit_remaining: 0 } }, { data: { expires_at: '2020-01-01' } }, {}, { data: { is_management_key: true } }])('rejects unusable key metadata', async body => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(body));
    expect((await check('secret')).status).toBe(503);
});
it('fails expired/revoked authentication', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 401 }));
    expect((await check('secret')).status).toBe(503);
});

// Low money is a heads-up, not an outage: still HTTP 200, with a warning the monitor emails once.
const keyAndCredits = (key: object, credits: object | Response) =>
    vi.spyOn(globalThis, 'fetch').mockImplementation(async url =>
        String(url).endsWith('/key') ? Response.json({ data: key }) : credits instanceof Response ? credits : Response.json({ data: credits }));
const plenty = { total_credits: 100, total_usage: 10 };
it('warns, without failing, when the key has spent over 75% of its limit', async () => {
    keyAndCredits({ limit: 10, limit_remaining: 2 }, plenty);
    const response = await check('secret');
    expect(response.status).toBe(200);
    const body = await response.json() as { warning: string | null };
    expect(body.warning).toMatch(/spending limit/);
    expect(body.warning).not.toMatch(/\$\d|\d+\.\d/);
});
it('warns when the account balance is below $5', async () => {
    keyAndCredits({ limit: 10, limit_remaining: 9 }, { total_credits: 100, total_usage: 96 });
    expect((await (await check('secret')).json() as { warning: string | null }).warning).toMatch(/account balance/);
});
it('has no warning when money is fine, or when the balance lookup fails', async () => {
    keyAndCredits({ limit: 10, limit_remaining: 9 }, plenty);
    expect((await (await check('secret')).json() as { warning: string | null }).warning).toBeNull();
    vi.restoreAllMocks();
    keyAndCredits({ limit: null, limit_remaining: null }, new Response('', { status: 500 }));
    const response = await check('secret');
    expect(response.status).toBe(200);
    expect((await response.json() as { warning: string | null }).warning).toBeNull();
});

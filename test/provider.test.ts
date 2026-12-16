import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeLiveProvider } from '../src/enrich.ts';
import type { Vehicle } from '../src/domain.ts';

const vehicle: Vehicle = {
    id: 'synthetic', identifier: '1HGCM82633A004352', identifierType: 'vin',
    year: 2003, make: 'HONDA', model: 'ACCORD',
};

test('live provider retries transient HTTP failure with bounded backoff', async () => {
    let calls = 0;
    const delays: number[] = [];
    const provider = makeLiveProvider(async () => {
        calls++;
        return calls === 1 ? new Response(null, { status: 503 }) : Response.json({ Count: 1 });
    }, async ms => { delays.push(ms); });
    assert.equal((await provider(vehicle)).mode, 'live');
    assert.equal(calls, 2);
    assert.deepEqual(delays, [500]);
});

test('live provider does not retry permanent errors or long rate-limit windows', async () => {
    for (const status of [400, 429]) {
        let calls = 0;
        const provider = makeLiveProvider(async () => {
            calls++;
            return new Response(null, { status, headers: { 'retry-after': '60' } });
        }, async () => { throw Error('Unexpected retry'); });
        await assert.rejects(provider(vehicle), /NHTSA HTTP/);
        assert.equal(calls, 1);
    }
});

test('live provider rejects an oversized body', async () => {
    const provider = makeLiveProvider(async () => new Response('x'.repeat(1024 * 1024 + 1)));
    await assert.rejects(provider(vehicle), /exceeds 1 MiB/);
});

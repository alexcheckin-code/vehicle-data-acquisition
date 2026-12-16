import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { readFileSync } from 'node:fs';
import { empty, ingest, parseInput } from '../src/import.ts';
import type { Source } from '../src/domain.ts';
import { validateState } from '../src/state.ts';

const source: Source = { id: 'synthetic-scale', kind: 'dealer', format: 'json' };
const fixture = parseInput(readFileSync(new URL('../data/dealer-initial.json', import.meta.url), 'utf8'), 'json')[0];

for (const count of [1000, 10000, 25000]) {
    const state = empty();
    const rows = Array.from({length: count}, (_, index) => ({
        ...fixture, uid: 'bench-' + index,
    }));
    const start = performance.now();
    const first = ingest(state, rows, source, '2026-12-01');
    const firstMs = performance.now() - start;
    const replayStart = performance.now();
    const repeat = ingest(state, rows, source, '2026-12-02');
    const replayMs = performance.now() - replayStart;
    const serializeStart = performance.now();
    const serialized = JSON.stringify(state);
    validateState(JSON.parse(serialized));
    const storageMs = performance.now() - serializeStart;
    assert.equal(first.inserted, count);
    assert.equal(first.rejected.length, 0);
    assert.equal(repeat.unchanged, count);
    assert.equal(state.history.length, count);
    assert.equal(Object.keys(state.vehicles).length, 1);
    console.log('BENCHMARK ' + JSON.stringify({
        count, firstMs, replayMs, storageMs, bytes: Buffer.byteLength(serialized),
        rssBytes: process.memoryUsage().rss, node: process.version,
        scope: 'synthetic single-VIN in-memory import/replay and JSON round trip',
    }));
}

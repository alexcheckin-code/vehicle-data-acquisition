import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { empty, ingest, parseInput, parseCsv } from '../src/import.ts';
import type { Source, Row } from '../src/import.ts';
import { enrich } from '../src/enrich.ts';
const a: Source = { id: 'a', kind: 'auction', format: 'csv' }, d: Source = { id: 'd', kind: 'dealer', format: 'json' };
const load = (name: string, s: Source) => parseInput(readFileSync(new URL('../data/' + name, import.meta.url), 'utf8'), s.format);
const A = load('auction-initial.csv', a), D = load('dealer-initial.json', d);
const t = '2026-12-01';
const run = () => { const s = empty(); ingest(s, A, a, t); ingest(s, D, d, t); return s; };
const listing = (s: ReturnType<typeof empty>, uid: string) => Object.values(s.listings).find(l => l.uid === uid)!;
test('initial import: valid rows and separate vehicle/listing identities', () => { const s = run(); assert.equal(Object.keys(s.vehicles).length, 2); assert.equal(Object.keys(s.listings).length, 3); assert.equal(listing(s, 'A-1').vehicleId, listing(s, 'D-1').vehicleId); assert.notEqual(listing(s, 'A-1').id, listing(s, 'D-1').id); assert.equal(listing(s, 'A-2').highestBid, 35000); assert.equal(listing(s, 'A-2').soldPrice, null); assert.equal(listing(s, 'D-1').odometerUnit, 'km'); });
test('idempotent replay including history', () => { const s = run(); const before = structuredClone(s); assert.equal(ingest(s, A, a, t).unchanged, 2); assert.equal(ingest(s, D, d, t).unchanged, 1); assert.deepEqual(s, before); });
test('asking price change and repeat sale with distinct UID', () => { const s = run(); const report = ingest(s, load('dealer-update.json', d), d, t); assert.equal(report.updated, 1); assert.equal(report.inserted, 1); assert.equal(listing(s, 'D-1').askingPrice, 9500); assert.equal(listing(s, 'D-2').askingPrice, 11000); assert.equal(listing(s, 'D-2').soldPrice, 10500); assert.equal(listing(s, 'D-2').soldDate, '2026-12-04'); assert.equal(listing(s, 'D-2').vehicleId, listing(s, 'D-1').vehicleId); const h = s.history.find(h => h.before?.uid === 'D-1')!; assert.equal(h.before?.askingPrice, 10000); assert.equal(h.after.askingPrice, 9500); });
test('auction sold transition records price and status separately', () => { const s = run(); ingest(s, load('auction-update.csv', a), a, t); const l = listing(s, 'A-1'); assert.equal(l.status, 'sold'); assert.equal(l.soldPrice, 8500); assert.equal(l.highestBid, null); assert.equal(l.askingPrice, null); assert.equal(l.soldDate, '2026-12-03'); assert.equal(s.history.find(h => h.before?.uid === 'A-1')?.before?.status, 'available'); });
test('reject invalid record, no partial write', () => { const s = empty(); const r = ingest(s, [A[2]], a, t); assert.equal(r.rejected.length, 1); assert.deepEqual(s, empty()); });
test('historical chassis accepted but not merged across unrelated sources', () => { const s = run(); assert.equal(listing(s, 'A-2').identifierType, 'chassis'); ingest(s, [{ ...D[0], vin: 'CH-12345', year: 1963, make: 'Porsche', model: '356', uid: 'historic' }], d, t); assert.notEqual(listing(s, 'historic').vehicleId, listing(s, 'A-2').vehicleId); });
test('same UID across sources is safe; repeated UID in same snapshot rejected', () => { const s = run(); assert.equal(ingest(s, [{ ...D[0], uid: 'A-1' }], d, t).inserted, 1); const before = structuredClone(s); assert.equal(ingest(s, [D[0], { ...D[0], ask_price: 1 }], d, t).rejected.length, 2); assert.deepEqual(s, before); });
test('identity conflict and invalid date/price rejected', () => { const s = run(); for (const r of [{ ...D[0], model: 'Civic' }, { ...D[0], sold_date: '02/30/2026' }, { ...D[0], ask_price: -1 }, { ...D[0], vin: '1M8GDM9AXKP042788' }])
    assert.equal(ingest(s, [r], d, t).rejected.length, 1); assert.equal(Object.keys(s.vehicles).length, 2); });
test('unclassified auction price is not a sold price or bid', () => { const s = empty(); ingest(s, [{ ...A[0], price: 7500 }], a, t); const l = listing(s, 'A-1'); assert.equal(l.unclassifiedPrice, 7500); assert.equal(l.soldPrice, null); assert.equal(l.highestBid, null); });
test('CSV supports official template quirks and rejects malformed widths', () => { assert.deepEqual(parseCsv('uid,description,odometer\r\n1,"a, ""b""","\n64886"\r\n'), [{ uid: '1', description: 'a, "b"', odometer: '\n64886' }]); assert.throws(() => parseCsv('a,b\n1')); assert.throws(() => parseCsv('a,b\n1,"bad')); });
test('actual captured NHTSA response enrichment; outage preserves existing fields', async () => { const s = run(); const capture = JSON.parse(readFileSync(new URL('../evidence/nhtsa-honda.json', import.meta.url), 'utf8')); assert.deepEqual(await enrich(s, async () => capture), { enriched: 1, skipped: 1, failed: 0 }); const v = s.vehicles[listing(s, 'A-1').vehicleId]; assert.equal(v.enrichment?.fields.EngineHP, '240'); assert.equal(v.enrichment?.fields.EngineModel, 'J30A4'); assert.equal(v.enrichment?.mode, 'captured'); const previous = structuredClone(v.enrichment); assert.equal((await enrich(s, async () => { throw Error('Simulated network outage'); })).failed, 1); assert.deepEqual(v.enrichment, previous); assert.equal(Object.keys(s.listings).length, 3); });
test('NHTSA mismatch or error code cannot overwrite verified facts', async () => { const s = run(); const c = JSON.parse(readFileSync(new URL('../evidence/nhtsa-honda.json', import.meta.url), 'utf8')); c.response.Results[0].ErrorCode = '6'; assert.equal((await enrich(s, async () => c)).failed, 1); assert.equal(s.vehicles[listing(s, 'A-1').vehicleId].enrichment, undefined); });

test('older snapshot cannot overwrite newer data, including unchanged observation', () => {
    const state = empty();
    ingest(state, [D[0]], d, '2026-12-04');
    ingest(state, [D[0]], d, '2026-12-06');
    const previous = structuredClone(state);
    assert.equal(ingest(state, [{ ...D[0], ask_price: 1 }], d, '2026-12-05').rejected.length, 1);
    assert.deepEqual(state, previous);
});
test('conflicting new VIN identities are rejected regardless of row order', () => {
    const rows = [D[0], { ...D[0], uid: 'other', model: 'Civic' }];
    for (const input of [rows, [...rows].reverse()]) {
        const state = empty();
        assert.equal(ingest(state, input, d, t).rejected.length, 2);
        assert.deepEqual(state, empty());
    }
});
test('sold status requires sale evidence and dates in order', () => {
    const state = empty();
    assert.equal(ingest(state, [{ ...D[0], status: 'SOLD', sold_price: '', sold_date: '' }], d, t).rejected.length, 1);
    assert.equal(ingest(state, [{ ...D[0], status: 'SOLD', sold_price: 10, sold_date: '2026-01-01', in_stock_date: '2026-02-01' }], d, t).rejected.length, 1);
});
test('partial decode cannot erase existing enrichment', async () => {
    const state = run();
    const capture = JSON.parse(readFileSync(new URL('../evidence/nhtsa-honda.json', import.meta.url), 'utf8'));
    await enrich(state, async () => capture);
    const vehicle = state.vehicles[listing(state, 'A-1').vehicleId];
    const previous = structuredClone(vehicle.enrichment);
    delete capture.response.Results[0].EngineHP;
    assert.equal((await enrich(state, async () => capture)).failed, 1);
    assert.deepEqual(vehicle.enrichment, previous);
});

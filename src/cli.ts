import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { empty, ingest, parseInput } from './import.ts';
import type { Source } from './import.ts';
import { enrich, live } from './enrich.ts';
import type { Capture, Provider } from './enrich.ts';
const auction: Source = { id: 'synthetic-auction', kind: 'auction', format: 'csv' }, dealer: Source = { id: 'synthetic-dealer', kind: 'dealer', format: 'json' };
const load = async (file: string, s: Source) => parseInput(await readFile(new URL('../data/' + file, import.meta.url), 'utf8'), s.format);
const state = empty();
const reports = [];
const a = await load('auction-initial.csv', auction), d = await load('dealer-initial.json', dealer);
for (const [at, rows, s] of [['2026-12-01T00:00:00Z', a, auction], ['2026-12-01T00:00:00Z', d, dealer], ['2026-12-02T00:00:00Z', a, auction], ['2026-12-02T00:00:00Z', d, dealer], ['2026-12-03T00:00:00Z', await load('auction-update.csv', auction), auction], ['2026-12-04T00:00:00Z', await load('dealer-update.json', dealer), dealer]] as const)
    reports.push({ observedAt: at, ...ingest(state, rows, s, at) });
const capture: Capture = JSON.parse(await readFile(new URL('../evidence/nhtsa-honda.json', import.meta.url), 'utf8'));
const offline: Provider = async () => capture;
const output = new URL('../results/', import.meta.url);
await mkdir(output, { recursive: true });
const enrichment = await enrich(state, process.argv.includes('--live') ? async (v) => { const c = await live(v); await writeFile(new URL(`live-${v.identifier}.json`, output), JSON.stringify(c, null, 2) + '\n'); return c; } : offline);
const report = { mode: process.argv.includes('--live') ? 'live' : 'captured', imports: reports, enrichment, totals: { vehicles: Object.keys(state.vehicles).length, listings: Object.keys(state.listings).length, history: state.history.length }, issues: state.enrichmentIssues };
const suffix = process.argv.includes('--live') ? '-live' : '';
await writeFile(new URL(`dataset${suffix}.json`, output), JSON.stringify(state, null, 2) + '\n');
await writeFile(new URL(`report${suffix}.json`, output), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
if (process.argv.includes('--live') && enrichment.failed)
    process.exitCode = 1;

import { readFile, writeFile, rename } from 'node:fs/promises';
import { resolve } from 'node:path';
import { empty, ingest, parseInput } from './import.ts';
import type { Source, State } from './import.ts';
import { enrich, live } from './enrich.ts';
const [kind, format, sourceId, input, stateFile, ...flags] = process.argv.slice(2);
if (!['auction', 'dealer'].includes(kind) || !['csv', 'json'].includes(format) || !sourceId || !input || !stateFile || flags.some(f => f !== '--live')) {
    console.error('Usage: npm run ingest -- <auction|dealer> <csv|json> <source-id> <input-file> <state.json> [--live]');
    process.exit(2);
}
if (resolve(input) === resolve(stateFile))
    throw Error('Input and state paths must differ');
const source: Source = { id: sourceId, kind: kind as Source['kind'], format: format as Source['format'] };
let state: State;
try {
    state = JSON.parse(await readFile(stateFile, 'utf8'));
    if (!state.vehicles || !state.listings || !Array.isArray(state.history) || !Array.isArray(state.enrichmentIssues))
        throw Error('Invalid state file');
}
catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT')
        throw e;
    state = empty();
}
const rows = parseInput(await readFile(input, 'utf8'), source.format);
const report = ingest(state, rows, source, new Date().toISOString());
const enrichment = flags.includes('--live') ? await enrich(state, live) : null;
const tmp = stateFile + '.tmp-' + process.pid;
await writeFile(tmp, JSON.stringify(state, null, 2) + '\n', { flag: 'wx' });
await rename(tmp, stateFile);
console.log(JSON.stringify({ report, enrichment }, null, 2));
if (report.rejected.length || enrichment?.failed)
    process.exitCode = 1;

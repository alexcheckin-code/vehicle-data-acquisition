import { open, readFile, rename, unlink, stat, realpath } from 'node:fs/promises';
import { resolve, dirname, basename, join } from 'node:path';
import { empty, ingest, parseInput } from './import.ts';
import type { Source, State } from './import.ts';
import { enrich, live } from './enrich.ts';
import { validateState } from './state.ts';

const [kind, format, sourceId, input, requestedState, ...flags] = process.argv.slice(2);
const observedFlags = flags.filter(flag => flag.startsWith('--observed-at='));
if (!['auction', 'dealer'].includes(kind) || !['csv', 'json'].includes(format)
    || !sourceId || !input || !requestedState || observedFlags.length > 1
    || flags.some(flag => flag !== '--live' && !flag.startsWith('--observed-at='))) {
    console.error('Usage: npm run ingest -- <auction|dealer> <csv|json> <source-id> <input-file> <state.json> [--observed-at=ISO] [--live]');
    process.exit(2);
}
const source: Source = { id: sourceId, kind: kind as Source['kind'], format: format as Source['format'] };
const stateFile = join(await realpath(dirname(resolve(requestedState))), basename(requestedState));
if (await realpath(input) === stateFile) throw Error('Input and state paths must differ');

const limit = 64 * 1024 * 1024;
async function boundedRead(path: string) {
    if ((await stat(path)).size > limit) throw Error('File exceeds 64 MiB limit');
    const bytes = await readFile(path);
    if (bytes.length > limit) throw Error('File exceeds 64 MiB limit');
    return bytes.toString('utf8');
}

// The lock covers read, mutate and replace. An interrupted writer leaves a
// lock for operator inspection; never automatically steal a possibly live lock.
const lockPath = stateFile + '.lock';
const lock = await open(lockPath, 'wx', 0o600);
const tmp = stateFile + '.tmp-' + process.pid;
let ownsTemp = false;
try {
    let state: State;
    try {
        state = validateState(JSON.parse(await boundedRead(stateFile)));
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        state = empty();
    }
    const rows = parseInput(await boundedRead(input), source.format);
    const observedAt = observedFlags[0]?.slice('--observed-at='.length) ?? new Date().toISOString();
    const report = ingest(state, rows, source, observedAt);
    const enrichment = flags.includes('--live') ? await enrich(state, live) : null;
    const serialized = JSON.stringify(state, null, 2) + '\n';
    if (Buffer.byteLength(serialized) > limit) throw Error('State exceeds 64 MiB limit; no changes committed');
    const handle = await open(tmp, 'wx', 0o600);
    ownsTemp = true;
    try {
        await handle.writeFile(serialized);
        await handle.sync();
    } finally {
        await handle.close();
    }
    await rename(tmp, stateFile);
    ownsTemp = false;
    console.log(JSON.stringify({ report, enrichment }, null, 2));
    if (report.rejected.length || enrichment?.failed) process.exitCode = 1;
} finally {
    try {
        if (ownsTemp) await unlink(tmp);
    } finally {
        try { await lock.close(); } finally { await unlink(lockPath); }
    }
}

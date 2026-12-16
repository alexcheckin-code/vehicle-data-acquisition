import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('CLI refuses to mutate a locked state file', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'vehicle-test-'));
    try {
        const state = join(directory, 'state.json');
        const input = fileURLToPath(new URL('../data/dealer-initial.json', import.meta.url));
        await writeFile(state, 'unchanged');
        await writeFile(state + '.lock', '');
        const result = spawnSync(process.execPath, ['--experimental-strip-types', fileURLToPath(new URL('../src/ingest-file.ts', import.meta.url)), 'dealer', 'json', 'test', input, state], { encoding: 'utf8' });
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /EEXIST/);
        assert.equal(await readFile(state, 'utf8'), 'unchanged');
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateState } from '../src/state.ts';
import { empty } from '../src/import.ts';

test('valid empty state is accepted', () => assert.deepEqual(validateState(empty()), empty()));
test('malformed persisted state is rejected', () => {
    for (const bad of [null, [], {...empty(), vehicles: []}, {...empty(), listings: {bad: {}}}, {...empty(), history: [{}]}, {...empty(), sourceObservedAt: {a: 'bad'}}])
        assert.throws(() => validateState(bad), /Invalid state/);
});

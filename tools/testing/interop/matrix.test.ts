/** The CI shards must exercise exactly the same pairs as a full local run. */
import { it } from 'node:test';
import { expect } from '@std/expect';
import { cells } from '../../../tests/interop/cells.ts';
import { clients } from '../../../tests/interop/clients/mod.ts';
import { targets } from '../../../tests/interop/targets/mod.ts';
import { matrix } from './matrix.ts';

it('runs each compatible SQL pair once and respects serial server limits', () => {
	const shards = matrix();
	const actual = shards.flatMap((entry) => entry.clients.split(',').map((name) => [entry.target, name]));
	expect(actual).toEqual(cells(targets, clients).map(({ target, client }) => [target.name, client.name]));
	expect(new Set(actual.map((pair) => JSON.stringify(pair))).size).toBe(actual.length);
	expect(actual.length).toBeGreaterThan(300);
	for (const entry of shards) {
		const serial = /^(?:pgbouncer-|supavisor-|neon-proxy|yugabytedb)/.test(entry.target);
		expect(entry.concurrency).toBe(serial ? 1 : 4);
	}
});

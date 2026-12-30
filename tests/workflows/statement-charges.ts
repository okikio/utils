/** Exercise the scheduler's additive SQL against competing writers. @module */
import { it } from 'node:test';
import { expect } from '@std/expect';
import type { Sql } from 'postgres';
import { claim as fairClaim } from '../../packages/storage/workflow/postgres/statements/mod.ts';
import { exec, rows } from '../../packages/storage/workflow/postgres/queries.ts';

/** Check both activation and activity passes on the suite's migrated database. */
export function charges(client: Sql) {
	it('adds concurrent charges and refunds without lowering virtual time or crossing namespaces', async () => {
		const namespace = crypto.randomUUID();
		const other = crypto.randomUUID();
		await client`insert into utils_workflow.nodes (namespace, path, depth, pass, vtime)
			values (${namespace}, 'band:3', 1, 10, 7), (${namespace}, 'band:3/a', 2, 8, 1),
				(${other}, 'band:3', 1, 5, 2)`;
		try {
			await Promise.all([1, 2].map((delta) =>
				client.begin(async (transaction) => {
					await exec(
						transaction,
						fairClaim.activate(namespace, [
							{ path: 'band:3', pass: delta },
							{ path: 'band:3/a', pass: delta * 2 },
						]),
					);
					await exec(
						transaction,
						fairClaim.charge(namespace, [
							{ path: 'band:3', pass: delta, vtime: 5 },
							{ path: 'band:3/a', pass: delta, vtime: delta + 1 },
						]),
					);
				})
			));
			await client.begin(async (transaction) => {
				await exec(transaction, fairClaim.charge(namespace, [{ path: 'band:3', pass: -2 }]));
				const paths = ['band:3', 'band:3/a'];
				const charges = await rows(transaction, fairClaim.activations(namespace, paths));
				expect(charges.map((row) => row.pass).sort()).toEqual([3, 6]);
				expect((await rows(transaction, fairClaim.activations(other, paths)))[0]!.pass).toBe(0);
				const state = await rows(transaction, fairClaim.states(namespace, paths));
				expect(state.sort((a, b) => a.path.length - b.path.length)).toEqual([
					{ path: 'band:3', pass: 11, vtime: 7 },
					{ path: 'band:3/a', pass: 11, vtime: 3 },
				]);
				expect(await rows(transaction, fairClaim.states(other, paths))).toEqual([{
					path: 'band:3',
					pass: 5,
					vtime: 2,
				}]);
			});
		} finally {
			await client`delete from utils_workflow.nodes where namespace in (${namespace}, ${other})`;
		}
	});

	it('reads charged paths beyond the parameter limit without crossing namespaces', async () => {
		const namespace = crypto.randomUUID();
		const paths = Array.from({ length: 65_536 }, (_, index) => `band:3/t${index}`);
		const last = paths.at(-1)!;
		await client.begin(async (transaction) => {
			await transaction`insert into utils_workflow.nodes (namespace, path, depth, pass, vtime)
				values (${namespace}, ${last}, 2, 0, 7),
					(${namespace}, ${paths[0]!}, 2, 0, 0),
					(${namespace}, 'band:3/outside', 2, 10, 1),
					(${namespace + '-other'}, ${last}, 2, 5, 1)`;
			// A generic plan must parse the path set once even when many charged rows miss it.
			await transaction`set local plan_cache_mode = force_generic_plan`;
			await transaction`set local statement_timeout = '5000ms'`;
			await transaction`insert into utils_workflow.nodes (namespace, path, depth, pass, vtime)
				select ${namespace}, 'band:3/idle' || i, 2, 1, 0 from generate_series(1, 1000) as i`;
			const expected = [{ path: last, pass: 0, vtime: 7 }];
			expect(await rows(transaction, fairClaim.states(namespace, paths))).toEqual(expected);
			expect(await rows(transaction, fairClaim.states(namespace, [paths[0]!, last]))).toEqual(expected);
			await transaction`delete from utils_workflow.nodes where namespace in (${namespace}, ${namespace + '-other'})`;
		});
	});
}

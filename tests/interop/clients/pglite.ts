/** The `pglite` client. @module */
import type { CompiledType, Executor } from '@okikio/sql/postgres';
import { type ClientType, port } from './types.ts';

type Rows = readonly Record<string, unknown>[];

/** Configure the pglite client for the SQL interoperability cases. */
export const client: ClientType = {
	name: 'pglite',
	about: 'PGlite 0.6 in this process through `query(text, values)`.',
	reach: 'embedded',
	runtime: 'node',
	async open() {
		const { PGlite } = await import('@electric-sql/pglite');
		const db = await PGlite.create();
		type Target = {
			query(text: string, values: unknown[]): Promise<{ rows: unknown[] }>;
		};
		const run = (target: Target) => async (query: CompiledType) =>
			(await target.query(query.text, [...query.values])).rows as Rows;
		return {
			db: port(run(db), (work, options) =>
				db.transaction(async (transaction) => {
					if (options?.isolation) {
						await transaction.exec(
							`set transaction isolation level ${options.isolation}`,
						);
					}
					return await work({ run: run(transaction) } as Executor);
				})),
			close: () => db.close(),
		};
	},
};

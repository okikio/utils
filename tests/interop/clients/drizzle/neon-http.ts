/** The `drizzle-neon-http` client. @module */
import { neonDriver } from '../neon/mod.ts';
import { type ClientType } from '../types.ts';

/** Configure the drizzle neon-http client for the SQL interoperability cases. */
export const client: ClientType = {
	name: 'drizzle-neon-http',
	about: 'Drizzle on Neon over HTTP through the package binding.',
	reach: 'neon',
	runtime: 'node',
	async open(started) {
		const { neon, connection } = await neonDriver(started);
		const { drizzle } = await import('drizzle-orm/neon-http');
		const { sql: tag } = await import('drizzle-orm');
		const bridge = await import('@okikio/sql/postgres/drizzle');
		return {
			db: bridge.database(
				drizzle({ client: neon.neon(connection) }) as never,
				tag,
			),
			close: () => Promise.resolve(),
		};
	},
};

/** The `pg-by-hand` client. @module */
import { pgByHand } from './adapter.ts';
import { type ClientType } from '../types.ts';

/** Configure the pg hand client for the SQL interoperability cases. */
export const client: ClientType = pgByHand(
	'pg-by-hand',
	'node-postgres 8 through a hand-written adapter: `pool.query(text, values)`.',
	() => ({ max: 4 }),
);

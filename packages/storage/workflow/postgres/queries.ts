/** Run statements on a Postgres.js pool or transaction, and read the saved run rows. @module */
import * as telemetry from '@okikio/telemetry/instrument';
import type { Sql } from 'postgres';
import * as schema from '@okikio/schema';
import * as record from '@okikio/collection/record';
import { ExecutionError, placement } from '@okikio/workflow';
import {
	address,
	ControlSchema,
	OutcomeSchema,
	PolicySchema,
	ReferenceSchema,
	StateSchema,
} from '@okikio/workflow/execution';
import type { IdentityType, OutcomeType, PolicyType } from '@okikio/workflow';
import * as sql from '@okikio/sql/postgres';
import { executor, isClient } from '@okikio/sql/postgres/postgresjs';
import type { Temporal } from '@okikio/duration/temporal';
import * as tables from './schema/mod.ts';
import type { Database, Executor, Statement } from '@okikio/sql/postgres';
import { type Source } from './connection.ts';
import * as continuation from './continuation.ts';
import { type Transaction } from './store.ts';

/** The transaction a store hands domain SQL: native for a Postgres.js pool, an `Executor` for any other database. */
export type Tx = Transaction | Executor;

/** One executor per native pool or transaction, so statements run on exactly that connection. */
const executors = new WeakMap<object, Executor>();

/** The `@okikio/sql` executor of a native Postgres.js pool or transaction; an executor stays as it is. */
export function on(native: Native): Executor {
	if (!isClient(native)) return native as Executor;
	let found = executors.get(native);
	if (found === undefined) executors.set(native, found = executor(native));
	return found;
}

/** Run a statement and decode its rows. */
export function rows<Row>(native: Native, statement: Statement<Row>): Promise<Row[]> {
	return sql.rows(on(native), statement);
}

/** Run a statement and return its one row, if any. */
export function one<Row>(native: Native, statement: Statement<Row>): Promise<Row | undefined> {
	return sql.one(on(native), statement);
}

/**
 * Send a prerequisite and a single-row operation together on the caller's transaction.
 * PostgreSQL still runs them in order with distinct Read Committed snapshots. A lock
 * wait must finish before the second statement counts capacity. Never use this for
 * a guard whose returned rows decide whether the second statement may run.
 */
export async function after<Row>(
	transaction: Tx,
	prerequisite: Statement<unknown>,
	operation: Statement<Row>,
): Promise<Row | undefined> {
	return await afterCompiled(transaction, sql.toQuery(prerequisite), operation, sql.toQuery(operation));
}

/**
 * Reuse the two compiled statements for frequent queue polls. On a pool
 * the batch is a whole transaction. Only an explicit transaction can keep
 * its locks across subsequent statements. Executors always use that path.
 */
export async function afterCompiled<Row>(
	transaction: Native,
	first: sql.CompiledType,
	operation: Statement<Row>,
	second: sql.CompiledType,
): Promise<Row | undefined> {
	let result: readonly sql.RawRow[];
	if (typeof transaction === 'function' && typeof transaction.batch === 'function') {
		[, result] = await transaction.batch([
			transaction(first.strings, ...first.values as never[]),
			transaction(second.strings, ...second.values as never[]),
		]);
	} else {
		const executor = on(transaction);
		await executor.run(first);
		result = await executor.run(second);
	}
	if (result.length > 1) throw new RangeError('Expected at most one row after the prerequisite.');
	return result.length ? sql.decode(operation, result[0]!) : undefined;
}

/** Run a statement and ignore its rows. */
export function exec(native: Native, statement: Statement<unknown>): Promise<void> {
	return sql.execute(on(native), statement);
}

/** A saved time in the ISO form `Date.toISOString` writes, which replayed workflow code already received. */
export function iso(instant: Temporal.Instant): string {
	return instant.toString({ fractionalSecondDigits: 3, roundingMode: 'trunc' });
}

/** Tracks only transactions admitted through begin; query-shaped foreign objects cannot join. */
export const transactions = new WeakMap<object, {
	database: Source;
	active: boolean;
	/** A job transaction replays its saved answer before the callback. Only a new job may commit after it. */
	mode: 'join' | 'submit';
}>();

/**
 * Open a transaction that `client.in(tx)` can join.
 * Register its database and callback lifetime so job acceptance can share the business commit.
 * A transaction from another database, or one used after this callback exits, is rejected.
 * On a Postgres.js pool `tx` is the native transaction; on any other database it is an `Executor`.
 */
export function begin<Value>(database: Sql, callback: (transaction: Transaction) => Promise<Value>): Promise<Value>;

/** Open a transaction on any other database. `tx` is an `Executor` that `client.in(tx)` can join. */
export function begin<Value>(database: Database, callback: (transaction: Executor) => Promise<Value>): Promise<Value>;

/** Run the callback inside a transaction owned by the supplied database. */
export async function begin<Value>(database: Source, callback: (transaction: never) => Promise<Value>): Promise<Value> {
	return await transact(database, 'join', (transaction) => callback(transaction as never));
}

/** Both entry points register the identical native transaction for the callback lifetime. */
export async function transact<Value>(
	database: Source,
	mode: 'join' | 'submit',
	callback: (transaction: Tx) => Promise<Value>,
): Promise<Value> {
	const work = async (transaction: Tx) => {
		const lifetime = { database, active: true, mode };
		transactions.set(transaction, lifetime);
		try {
			return await callback(transaction);
		} finally {
			lifetime.active = false;
		}
	};
	return isClient(database) ? await database.begin(work) as Value : await database.begin(work);
}

/** Validate rows read from storage before using them as runtime values. */
export const RunSchema = schema.define((input) => {
	if (!record.is(input)) schema.reject('Saved workflow row must be an inert record.');
	if (!Object.hasOwn(input, 'input')) schema.reject('Saved workflow input is required.');
	if (typeof input.policyhash !== 'string') schema.reject('Saved workflow policy fingerprint is required.');
	const id = ReferenceSchema.parse({
		id: input.id,
		namespace: 'row',
		scope: input.scope,
		definition: { kind: input.kind, id: input.definition, version: input.version },
	});
	const integer = (value: unknown): number => {
		if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
			schema.reject('Expected a stored safe integer.');
		}
		return value;
	};
	const nullableText = (value: unknown): string | null => {
		if (value !== null && typeof value !== 'string') schema.reject('Expected stored text or null.');
		return value;
	};
	// Validate the family UUID with the same reference contract. Extra SQL columns stay outside the returned record.
	const family = ReferenceSchema.parse({ ...id, id: input.family }).id;
	return {
		id: id.id,
		location: input.location == null ? undefined : placement.StoredSelectionSchema.parse(input.location),
		trace: telemetry.saved(input.trace),
		scope: id.scope,
		kind: id.definition.kind,
		definition: id.definition.id,
		version: id.definition.version,
		input: input.input,
		policy: PolicySchema.parse(input.policy),
		policyhash: input.policyhash,
		state: StateSchema.parse(input.state),
		control: ControlSchema.parse({ paused: input.paused, revision: input.control_revision }),
		epoch: integer(input.epoch),
		generation: integer(input.generation),
		family,
		parent: nullableText(input.parent),
		outcome: input.outcome === null ? null : OutcomeSchema.parse(input.outcome),
		reason: nullableText(input.reason),
		successors: integer(input.successors),
		children: integer(input.children),
		chain_root: ReferenceSchema.parse({ ...id, id: input.chain_root }).id,
		chain_index: integer(input.chain_index),
		continued_to: nullableText(input.continued_to),
		continuation: input.continuation ?? null,
		/** Requested priority band, 1 to 5. A job's leaf may use a lower band, after the scope's `topBand`. */
		priority: band(input.priority),
	};
});

/** A stored band. Rows saved before revision 4 read as band 3. */
function band(value: unknown): 1 | 2 | 3 | 4 | 5 {
	if (value === undefined || value === null) return 3;
	if (value === 1 || value === 2 || value === 3 || value === 4 || value === 5) return value;
	schema.reject('Expected a stored priority band from 1 to 5.');
}

/** Validated representation of a stored workflow run. */
export type RunType = schema.Output<typeof RunSchema>;

/** Connection or transaction accepted by the query adapters. */
export type Native = Tx | Sql;

/** One saved job, decoded with the column types. */
export type JobRow = sql.RowOf<typeof tables.jobs.columns>;

/** Required order: registration share lock, run update lock, job update lock, then application domain locks. */
export type GuardType = { run: RunType; job: JobRow | undefined };

/** Identify a run state that cannot transition back to active work. */
export const terminal = ['completed', 'failed', 'cancelled', 'continued'];

/** The terminal run state an intended outcome ends in. */
export function terminalState(outcome: OutcomeType): 'completed' | 'cancelled' | 'failed' {
	if (outcome.type === 'success') return 'completed';
	return outcome.type === 'cancelled' ? 'cancelled' : 'failed';
}

/**
 * Count the finite follow-up work promised by a root command before accepting that command.
 * Add each permitted child's worst-case descendants. For alternative successors, use the largest cost per category.
 * This reserves enough space for already promised work even when new root commands fill their own queue limit.
 * Reject cycles because an unbounded promise cannot fit a finite reservation.
 */
export function reserve(
	policy: PolicyType,
	definition: IdentityType,
	ancestors = new Set<string>(),
): { successors: number; children: number; finalizers: number } {
	const key = address(definition);
	if (ancestors.has(key)) throw new ExecutionError('reservation_cycle');
	const next = new Set(ancestors).add(key);
	const needsFinalizer = policy.finalizers.some((entry) => entry.roots.some((root) => address(root) === key)) ||
		policy.workflows.some((entry) => address(entry.definition) === key && entry.requires.includes('workflow.cleanup'));
	const result = {
		successors: 0,
		children: 0,
		finalizers: needsFinalizer ? 1 : 0,
	};
	const children = policy.workflows.find((entry) => address(entry.definition) === key)?.children ?? [];
	for (const child of children) {
		const cost = reserve(policy, child.definition, next);
		result.children += child.maximum * (1 + cost.children);
		result.successors += child.maximum * cost.successors;
		result.finalizers += child.maximum * cost.finalizers;
	}
	const successor = policy.successors.find((entry) => address(entry.from) === key);
	if (successor) {
		const choices = successor.choices.map((choice) => reserve(policy, choice, next));
		result.successors += successor.maximum * (1 + Math.max(...choices.map((entry) => entry.successors)));
		result.children += successor.maximum * Math.max(...choices.map((entry) => entry.children));
		result.finalizers += successor.maximum * Math.max(...choices.map((entry) => entry.finalizers));
	}
	return ancestors.size === 0 ? continuation.reservation(policy, definition, result) : result;
}

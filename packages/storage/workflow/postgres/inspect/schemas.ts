/**
 * The schemas and types of the fairness views of the inspector: scope and key policies, capacity units, per-minute
 * claim aggregates and the reasons one job is not claimed.
 *
 * Every result is plain JSON with times as UTC text, so an admin route can return it as it is. A reader rejects
 * unknown fields, like the other inspection schemas.
 *
 * @module
 */
import * as schema from '@okikio/schema';
import { boolean, choice, integer, items, nullable, object, storedText, text, timestamp, uuid } from '../stored.ts';

/** A start rate: starts per second, and how many may start at once after an idle period. */
export interface RateType {
	/** Starts allowed per second. */
	readonly perSecond: number;
	/** Starts allowed at once after an idle period. */
	readonly burst: number;
}

/** One scope policy row with its live counts. */
export interface InspectedScopeType {
	/** The scope path; `''` is the namespace. */
	readonly path: string;
	/** Share among siblings in milli-units: 1000 is 1.0. */
	readonly weight: number;
	/** Most live claims at once, or `null` for no limit. */
	readonly maxActive: number | null;
	/** The start rate, or `null` for none. */
	readonly rate: RateType | null;
	/** The first band the scope may use, or `null` for the default (3). */
	readonly topBand: number | null;
	/** Whether every job here is held. */
	readonly paused: boolean;
	/** Grows with every policy change; pass it to a control to check that nothing changed since this read. */
	readonly revision: number;
	/** When the rate allows its next start, or `null` when the rate is idle or unset. */
	readonly nextStartAt: string | null;
	/** Ready jobs in the subtree, in every band. */
	readonly ready: number;
	/** Live claims in the subtree, in every band. */
	readonly claimed: number;
}

/** One page of scope policies. */
export interface InspectedScopesType {
	/** The database time of the snapshot. */
	readonly observedAt: string;
	/** The rows of this page. */
	readonly items: InspectedScopeType[];
	/** The cursor of the next page, or `null` at the end. */
	readonly next: string | null;
}

/** One constraint key row with its live claims. */
export interface InspectedKeyType {
	/** The constraint key, such as `host:example.com`. */
	readonly key: string;
	/** Most live claims at once, or `null` for no limit. */
	readonly maxActive: number | null;
	/** The start rate, or `null` for none. */
	readonly rate: RateType | null;
	/** Whether every job here is held. */
	readonly paused: boolean;
	/** Grows with every policy change. */
	readonly revision: number;
	/** When the rate allows its next start, or `null` when it is free now. */
	readonly nextStartAt: string | null;
	/** Live claims that count against this row. */
	readonly claimed: number;
}

/** One page of constraint keys. */
export interface InspectedKeysType {
	/** The database time of the snapshot. */
	readonly observedAt: string;
	/** The rows of this page. */
	readonly items: InspectedKeyType[];
	/** The cursor of the next page, or `null` at the end. */
	readonly next: string | null;
}

/** The units of one owner and dimension, such as `compute:gpu-1` and `slot`. */
export interface InspectedUnitsType {
	/** The owner: `compute:<id>` for a compute node or `session:<id>` for a session. */
	readonly owner: string;
	/** The kind of unit: `slot` or `borrow`. */
	readonly dimension: string;
	/** Units that exist. */
	readonly units: number;
	/** Units held by a live claim, an external allocation or both. */
	readonly held: number;
	/** Units available to a new claim. */
	readonly free: number;
}

/** One page of capacity owners. */
export interface InspectedCapacityType {
	/** The database time of the snapshot. */
	readonly observedAt: string;
	/** The rows of this page. */
	readonly items: InspectedUnitsType[];
	/** The cursor of the next page, or `null` at the end. */
	readonly next: string | null;
}

/** Claims of one scope in one minute. Waits run from a job's available time to its claim. */
export interface InspectedMinuteType {
	/** The start of the minute, in UTC. */
	readonly minute: string;
	/** Jobs claimed. */
	readonly dispatched: number;
	/** Cost charged for them. */
	readonly cost: number;
	/** Total and longest wait, in milliseconds. */
	readonly waitMs: { readonly total: number; readonly max: number };
}

/** One page of per-minute claim aggregates. */
export interface InspectedDispatchesType {
	/** The database time of the snapshot. */
	readonly observedAt: string;
	/** The scope prefix; `''` is the namespace. */
	readonly scope: string;
	/** The rows of this page. */
	readonly items: InspectedMinuteType[];
	/** The cursor of the next page, or `null` at the end. */
	readonly next: string | null;
}

/** The checks of {@link ExplanationType}, in the order a claim applies them. */
export const checks = ['available', 'paused', 'lane', 'scope', 'constraint', 'capacity', 'band', 'turn'] as const;

/** One check of why a job is or is not claimed now. */
export interface CheckType {
	/** Which test of the claim this is. */
	readonly check: (typeof checks)[number];
	/** Whether the test lets the job be claimed now. */
	readonly passed: boolean;
	/** A short reason for an operator, such as `scope acme/sales is at maxActive 4`. */
	readonly detail: string;
	/** When the check can pass next by itself, such as a rate's next start, or `null` when it cannot say. */
	readonly nextAt: string | null;
}

/** Why one job is or is not claimed now. */
export interface ExplanationType {
	/** The database time of the snapshot. */
	readonly observedAt: string;
	/** The job ID. */
	readonly job: string;
	/** The job state. */
	readonly state: 'ready' | 'claimed' | 'completed' | 'failed' | 'blocked';
	/** The leaf the job waits in, or `null`. */
	readonly leaf: string | null;
	/** Every test, in the order a claim applies them. */
	readonly checks: CheckType[];
}

function rate(input: unknown): RateType {
	const data = object(input, ['perSecond', 'burst']);
	if (typeof data.perSecond !== 'number' || !(data.perSecond > 0)) schema.reject('Invalid inspection rate.');
	return { perSecond: data.perSecond, burst: integer(data.burst) };
}

function page<Item>(input: unknown, read: (input: unknown) => Item) {
	const data = object(input, ['observedAt', 'items', 'next']);
	return { observedAt: timestamp(data.observedAt), items: items(data.items, read), next: nullable(data.next, text) };
}

/** A page of scope policies. */
export const ScopesSchema: schema.Reader<InspectedScopesType, unknown> = schema.define((input) =>
	page(input, (value) => {
		const row = object(value, [
			'path',
			'weight',
			'maxActive',
			'rate',
			'topBand',
			'paused',
			'revision',
			'nextStartAt',
			'ready',
			'claimed',
		]);
		return {
			path: storedText(row.path),
			weight: integer(row.weight),
			maxActive: nullable(row.maxActive, integer),
			rate: nullable(row.rate, rate),
			topBand: nullable(row.topBand, (band) => integer(band, 5)),
			paused: boolean(row.paused),
			revision: integer(row.revision),
			nextStartAt: nullable(row.nextStartAt, timestamp),
			ready: integer(row.ready),
			claimed: integer(row.claimed),
		};
	})
);

/** A page of constraint keys. */
export const KeysSchema: schema.Reader<InspectedKeysType, unknown> = schema.define((input) =>
	page(input, (value) => {
		const row = object(value, ['key', 'maxActive', 'rate', 'paused', 'revision', 'nextStartAt', 'claimed']);
		return {
			key: text(row.key, 256),
			maxActive: nullable(row.maxActive, integer),
			rate: nullable(row.rate, rate),
			paused: boolean(row.paused),
			revision: integer(row.revision),
			nextStartAt: nullable(row.nextStartAt, timestamp),
			claimed: integer(row.claimed),
		};
	})
);

/** A page of capacity owners. */
export const CapacitySchema: schema.Reader<InspectedCapacityType, unknown> = schema.define((input) =>
	page(input, (value) => {
		const row = object(value, ['owner', 'dimension', 'units', 'held', 'free']);
		return {
			owner: storedText(row.owner),
			dimension: storedText(row.dimension),
			units: integer(row.units),
			held: integer(row.held),
			free: integer(row.free),
		};
	})
);

/** A page of per-minute claim aggregates of one scope. */
export const DispatchesSchema: schema.Reader<InspectedDispatchesType, unknown> = schema.define((input) => {
	const data = object(input, ['observedAt', 'scope', 'items', 'next']);
	const { observedAt, items: rows, next } = page({ observedAt: data.observedAt, items: data.items, next: data.next }, (
		value,
	) => {
		const row = object(value, ['minute', 'dispatched', 'cost', 'waitMs']);
		const wait = object(row.waitMs, ['total', 'max']);
		return {
			minute: timestamp(row.minute),
			dispatched: integer(row.dispatched),
			cost: integer(row.cost),
			waitMs: { total: integer(wait.total), max: integer(wait.max) },
		};
	});
	return { observedAt, scope: storedText(data.scope), items: rows, next };
});

/** Why one job is or is not claimed now. */
export const ExplanationSchema: schema.Reader<ExplanationType, unknown> = schema.define((input) => {
	const data = object(input, ['observedAt', 'job', 'state', 'leaf', 'checks']);
	return {
		observedAt: timestamp(data.observedAt),
		job: uuid(data.job),
		state: choice(data.state, ['ready', 'claimed', 'completed', 'failed', 'blocked']),
		leaf: nullable(data.leaf, storedText),
		checks: items(data.checks, (value) => {
			const row = object(value, ['check', 'passed', 'detail', 'nextAt']);
			return {
				check: choice(row.check, checks),
				passed: boolean(row.passed),
				detail: text(row.detail, 512),
				nextAt: nullable(row.nextAt, timestamp),
			};
		}),
	};
});

/** Options of `scopes()`: a prefix (`''` is every scope) and one page. */
export const ScopesOptionsSchema: schema.Reader<{ prefix: string; limit: number; after?: string }, unknown> = schema
	.define((input) => {
		const data = object(input ?? {}, ['prefix', 'limit', 'after']);
		const limit = data.limit === undefined ? 25 : integer(data.limit, 100);
		if (limit === 0) schema.reject('Inspection limit must be 1..100.');
		return {
			prefix: data.prefix === undefined ? '' : text(data.prefix, 256, 0),
			limit,
			...(data.after === undefined ? {} : { after: text(data.after) }),
		};
	});

/** Options of `scopes()`. */
export type ScopesOptionsType = Partial<schema.Output<typeof ScopesOptionsSchema>>;

/** Options of `dispatches()`: one scope, a time range of at most 14 days, and one page. */
export const DispatchesOptionsSchema: schema.Reader<
	{ scope: string; from: string; to: string; limit: number; after?: string },
	unknown
> = schema.define((input) => {
	const data = object(input, ['scope', 'from', 'to', 'limit', 'after']);
	const limit = data.limit === undefined ? 60 : integer(data.limit, 100);
	if (limit === 0) schema.reject('Inspection limit must be 1..100.');
	return {
		scope: text(data.scope, 256, 0),
		from: timestamp(data.from),
		to: timestamp(data.to),
		limit,
		...(data.after === undefined ? {} : { after: text(data.after) }),
	};
});

/** Options of `dispatches()`. Times are UTC text with milliseconds, such as `2026-01-01T00:00:00.000Z`. */
export type DispatchesOptionsType =
	& Pick<schema.Output<typeof DispatchesOptionsSchema>, 'scope' | 'from' | 'to'>
	& Partial<Pick<schema.Output<typeof DispatchesOptionsSchema>, 'limit' | 'after'>>;

/**
 * Input schemas of the admin routes. A read route takes its input from the query string, so every value arrives as
 * text; a control route takes a JSON body. Each schema rejects unknown fields, so a typo fails with 400 instead of
 * being ignored.
 *
 * The actor of a control never comes from the input. The route handler asks the application, so a caller cannot claim
 * to be someone else.
 *
 * @module
 */
import * as schema from '@okikio/schema';
import * as record from '@okikio/collection/record';
import type { ReferenceType } from '@okikio/workflow/execution';
import type { KeyPolicyType, ScopePolicyType } from '../limits.ts';
import { type QueueOptions, QueueOptionsSchema } from '../inspection.ts';
import type { CancelFilterType } from '../controls.ts';

/** The fields a control route adds to its own input. */
export interface WhyType {
	/** Why, for the audit trail. 1 to 2048 characters. */
	readonly reason: string;
	/** The revision the operator read last; the control fails with 409 when it changed since. */
	readonly revision?: number;
}

function fields(input: unknown, keys: readonly string[]): Readonly<Record<string, unknown>> {
	if (!record.is(input)) schema.reject('Expected an object.');
	const unknown = Object.keys(input).filter((key) => !keys.includes(key));
	if (unknown.length > 0) schema.reject(`Unknown field: ${unknown[0]}.`);
	return input;
}

function text(input: unknown, name: string, maximum = 256, minimum = 1): string {
	if (typeof input !== 'string' || input.length < minimum || input.length > maximum) {
		schema.reject(`${name} must be text of ${minimum} to ${maximum} characters.`);
	}
	return input;
}

/** A whole number from JSON, or from query text when `query` is true. */
function whole(input: unknown, name: string, query = false): number {
	const numericQuery = query && typeof input === 'string' && /^\d+$/u.test(input);
	const value = numericQuery ? Number(input) : input;
	if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
		schema.reject(`${name} must be a whole number of 0 or more.`);
	}
	return value;
}

function optional<Value>(value: unknown, read: (value: unknown) => Value): Value | undefined {
	return value === undefined ? undefined : read(value);
}

/** Copy only the fields that are set, so the output has no `undefined` members. */
function defined<Value extends Record<string, unknown>>(value: Value): Value {
	return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as Value;
}

/** A query page: `limit` and `after`. */
export const PageSchema: schema.Reader<{ limit?: number; after?: string }, unknown> = schema.define((input) => {
	const data = fields(input, ['limit', 'after']);
	return defined({
		limit: optional(data.limit, (value) => whole(value, 'limit', true)),
		after: optional(data.after, (value) => text(value, 'after', 8192)),
	});
});

/** The query of `GET /scopes`: a prefix and a page. */
export const ScopesQuerySchema: schema.Reader<{ prefix?: string; limit?: number; after?: string }, unknown> = schema
	.define((input) => {
		const { prefix, ...page } = fields(input, ['prefix', 'limit', 'after']);
		return defined({ prefix: optional(prefix, (value) => text(value, 'prefix', 256, 0)), ...PageSchema.parse(page) });
	});

/** The query of `GET /queue`: a scope, states as a comma list, and a page. */
export const QueueQuerySchema: schema.Reader<QueueOptions, unknown> = schema.define((input) => {
	const { scope, states, ...page } = fields(input, ['scope', 'states', 'limit', 'after']);
	return QueueOptionsSchema.parse({
		scope: text(scope, 'scope'),
		states: optional(states, (value) => text(value, 'states', 128).split(',')),
		...PageSchema.parse(page),
	});
});

/** The query of `GET /dispatches`: a scope prefix, a time range and a page. */
export const DispatchesQuerySchema: schema.Reader<
	{ scope: string; from: string; to: string; limit?: number; after?: string },
	unknown
> = schema.define((input) => {
	const { scope, from, to, ...page } = fields(input, ['scope', 'from', 'to', 'limit', 'after']);
	return defined({
		scope: text(scope ?? '', 'scope', 256, 0),
		from: text(from, 'from', 32),
		to: text(to, 'to', 32),
		...PageSchema.parse(page),
	});
});

/** A run reference: as an object in a body, or as flat query fields. */
function reference(data: Readonly<Record<string, unknown>>, namespace: string): ReferenceType {
	const kind = text(data.kind, 'kind', 16);
	if (kind !== 'activity' && kind !== 'workflow') schema.reject('kind must be activity or workflow.');
	return {
		id: text(data.id, 'id', 64),
		namespace,
		scope: text(data.scope, 'scope'),
		definition: { kind, id: text(data.definition, 'definition', 512), version: text(data.version, 'version', 128) },
	};
}

const referenceKeys = ['id', 'scope', 'kind', 'definition', 'version'] as const;

/** The query of a run read: the reference as flat fields, with the job for `explain`. */
export function RunQuerySchema(namespace: string): schema.Reader<{ ref: ReferenceType; job?: string }, unknown> {
	return schema.define((input) => {
		const data = fields(input, [...referenceKeys, 'job']);
		return defined({ ref: reference(data, namespace), job: optional(data.job, (value) => text(value, 'job', 64)) });
	});
}

function why(data: Readonly<Record<string, unknown>>): WhyType {
	return defined({
		reason: text(data.reason, 'reason', 2048),
		revision: optional(data.revision, (value) => whole(value, 'revision')),
	});
}

function policy(input: unknown): ScopePolicyType {
	const data = fields(input, ['weight', 'maxActive', 'rate', 'paused', 'topBand']);
	return data as ScopePolicyType;
}

/** The body of `POST /scopes/configure`. */
export const ScopeBodySchema: schema.Reader<{ scope: string; policy: ScopePolicyType } & WhyType, unknown> = schema
	.define((input) => {
		const data = fields(input, ['scope', 'policy', 'reason', 'revision']);
		return { scope: text(data.scope, 'scope', 256, 0), policy: policy(data.policy ?? {}), ...why(data) };
	});

/** The body of `POST /constraints/configure`. */
export const KeyBodySchema: schema.Reader<{ key: string; policy: KeyPolicyType } & WhyType, unknown> = schema.define(
	(input) => {
		const data = fields(input, ['key', 'policy', 'reason', 'revision']);
		const limits = fields(data.policy ?? {}, ['maxActive', 'rate', 'paused']) as KeyPolicyType;
		return { key: text(data.key, 'key'), policy: limits, ...why(data) };
	},
);

/** The body of `POST /hosts/drain`. */
export const DrainBodySchema: schema.Reader<{ id: string } & WhyType, unknown> = schema.define((input) => {
	const data = fields(input, ['id', 'reason']);
	return { id: text(data.id, 'id'), ...why(data) };
});

/** The body of a control on one run: `rerun`, `pause`, `resume` and `promote`. */
export function RunBodySchema(
	namespace: string,
): schema.Reader<{ ref: ReferenceType; job?: string; band?: 1 | 2 | 3 | 4 | 5 } & WhyType, unknown> {
	return schema.define((input) => {
		const data = fields(input, ['ref', 'job', 'band', 'reason', 'revision']);
		const band = optional(data.band, (value) => whole(value, 'band'));
		if (band !== undefined && (band < 1 || band > 5)) schema.reject('band must be 1 to 5.');
		return defined({
			ref: reference(fields(data.ref, referenceKeys), namespace),
			job: optional(data.job, (value) => text(value, 'job', 64)),
			band: band as 1 | 2 | 3 | 4 | 5 | undefined,
			...why(data),
		});
	});
}

/** The body of `POST /runs/cancel`. */
export const CancelBodySchema: schema.Reader<
	{ filter: CancelFilterType; limit: number; dryRun?: boolean } & WhyType,
	unknown
> = schema.define((input) => {
	const data = fields(input, ['filter', 'limit', 'dryRun', 'reason']);
	const filter = fields(data.filter, ['scope', 'states', 'definition', 'before']) as unknown as CancelFilterType;
	if (data.dryRun !== undefined && typeof data.dryRun !== 'boolean') schema.reject('dryRun must be true or false.');
	return defined({
		filter,
		limit: whole(data.limit, 'limit'),
		dryRun: data.dryRun as boolean | undefined,
		...why(data),
	});
});

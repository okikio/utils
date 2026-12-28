import * as schema from '@okikio/schema';
import { choice, integer, list, object, text } from './validation.ts';
import { address, identity, type IdentityType } from './identity.ts';

/** Accept complete authored definitions, but save only their kind, name, and version. */
function definition(input: unknown): IdentityType {
	if (typeof input !== 'object' || input === null) schema.reject('Expected a workflow or activity definition.');
	return identity(input as IdentityType);
}
/** Validate the rules common to an ordinary attempt and an exit-recording attempt. */
function tries(data: Readonly<Record<string, unknown>>) {
	const delay = object(data.delay, ['initialMs', 'maximumMs']);
	const initialMs = integer(delay.initialMs, 1, 60_000), maximumMs = integer(delay.maximumMs, 1, 3_600_000);
	if (initialMs > maximumMs) schema.reject('Initial delay exceeds maximum delay.');
	return {
		/** Total tries, including attempts whose worker died before returning a result. */
		maxAttempts: integer(data.maxAttempts, 1, 1000),
		/** Maximum milliseconds for one try. Renewal cannot extend this deadline. */
		deadlineMs: integer(data.deadlineMs, 1, 86_400_000),
		/** Whether a classified transient failure may use another try. */
		retry: choice(data.retry, ['transient', 'never']),
		/** Millisecond delays double from initialMs up to maximumMs. The chosen due time is saved. */
		delay: { initialMs, maximumMs },
	};
}
/** Validate one activity's bounded retry rules. The caller checks its complete record keys. */
export function attempt(
	data: Readonly<Record<string, unknown>>,
): {
	recovery: 'retry' | 'reconcile';
	requires: string[];
	maxAttempts: number;
	deadlineMs: number;
	retry: 'transient' | 'never';
	delay: { initialMs: number; maximumMs: number };
} {
	return {
		...tries(data),
		/** Retry after worker loss only when the application says repetition is safe; otherwise block for inspection. */
		recovery: choice(data.recovery, ['retry', 'reconcile']),
		/** Storage or provider guarantees the actual worker must supply for this activity. */
		requires: list(data.requires, (input) => text(input, 1), 32),
	};
}
/** Attempt count, time limit, crash response, and required storage or provider guarantees. */
export type AttemptType = ReturnType<typeof attempt>;
/** Plain saved rules for queue limits, retry safety, child work, and finalization. It contains no live code or clients. */
export const PolicySchema: schema.Reader<{
	id: string;
	version: string;
	limits: {
		inputBytes: number;
		resultBytes: number;
		historyBytes: number;
		pendingRoots: number;
		reservedSuccessors: number;
		pendingChildren: number;
		pendingFinalizers: number;
	};
	claims: {
		leaseMs: number;
		renewEveryMs: number;
		recoverEveryMs: number;
	};
	failures: {
		definition: string;
		disposition: 'transient' | 'permanent';
	}[];
	activities: {
		definition: {
			kind: 'activity' | 'workflow';
			id: string;
			version: string;
		};
		recovery: 'retry' | 'reconcile';
		requires: string[];
		maxAttempts: number;
		deadlineMs: number;
		retry: 'transient' | 'never';
		delay: {
			initialMs: number;
			maximumMs: number;
		};
	}[];
	workflows: {
		maximumChildren: number;
		children: {
			definition: {
				kind: 'activity' | 'workflow';
				id: string;
				version: string;
			};
			maximum: number;
		}[];
		requires: string[];
		maxContinuations?: number | undefined;
		definition: {
			kind: 'activity' | 'workflow';
			id: string;
			version: string;
		};
		maxInstructions: number;
	}[];
	successors: {
		from: {
			kind: 'activity' | 'workflow';
			id: string;
			version: string;
		};
		maximum: number;
		choices: {
			kind: 'activity' | 'workflow';
			id: string;
			version: string;
		}[];
	}[];
	finalizers: {
		roots: {
			kind: 'activity' | 'workflow';
			id: string;
			version: string;
		}[];
		activity: {
			kind: 'activity' | 'workflow';
			id: string;
			version: string;
		};
		maxAttempts: number;
		deadlineMs: number;
		retry: 'transient' | 'never';
		delay: {
			initialMs: number;
			maximumMs: number;
		};
	}[];
	retention: {
		dedupeMs: number;
		resultsMs: number;
		auditMs: number;
	};
}, unknown> = schema.define((input) => {
	const data = object(input, [
		'id',
		'version',
		'limits',
		'claims',
		'failures',
		'activities',
		'workflows',
		'successors',
		'finalizers',
		'retention',
	]);
	const limits = object(data.limits, [
		'inputBytes',
		'resultBytes',
		'historyBytes',
		'pendingRoots',
		'reservedSuccessors',
		'pendingChildren',
		'pendingFinalizers',
	]);
	const claims = object(data.claims, ['leaseMs', 'renewEveryMs', 'recoverEveryMs']);
	const leaseMs = integer(claims.leaseMs, 100, 600_000), renewEveryMs = integer(claims.renewEveryMs, 10);
	if (renewEveryMs * 2 >= leaseMs) schema.reject('Renewal must leave room before claim expiry.');
	const retention = object(data.retention, ['dedupeMs', 'resultsMs', 'auditMs']);
	const policy = {
		id: text(data.id, 1, 256),
		version: text(data.version, 1, 128),
		limits: {
			/** Maximum bytes of one encoded input. Store large sources elsewhere and pass their references. */
			inputBytes: integer(limits.inputBytes, 1, 16_777_216),
			/** Maximum bytes of one encoded result. */
			resultBytes: integer(limits.resultBytes, 1, 16_777_216),
			/** Total bytes for requested steps and outcomes. Overflow blocks further progress. */
			historyBytes: integer(limits.historyBytes, 1, 268_435_456),
			/** Maximum externally accepted commands that still hold completion obligations. */
			pendingRoots: integer(limits.pendingRoots, 1, 1_000_000),
			/** Capacity reserved for promised follow-up runs. */
			reservedSuccessors: integer(limits.reservedSuccessors, 0, 1_000_000),
			/** Capacity reserved for promised child workflows. */
			pendingChildren: integer(limits.pendingChildren, 0, 1_000_000),
			/** Capacity reserved for exit-recording activities. */
			pendingFinalizers: integer(limits.pendingFinalizers, 0, 1_000_000),
		},
		claims: {
			/** Milliseconds an attempt retains permission without renewal. */
			leaseMs,
			/** Milliseconds between renewals. Leave room for database and event-loop delays. */
			renewEveryMs,
			/** Milliseconds between bounded recovery scans. */
			recoverEveryMs: integer(claims.recoverEveryMs, 10, 60_000),
		},
		failures: list(data.failures === undefined ? [] : data.failures, (input) => {
			const entry = object(input, ['definition', 'disposition']);
			const hasDefinition = typeof entry.definition === 'object' && entry.definition !== null;
			const id = hasDefinition ? (entry.definition as { id: unknown }).id : entry.definition;
			return { definition: text(id), disposition: choice(entry.disposition, ['transient', 'permanent']) };
		}),
		activities: list(data.activities, (input) => {
			const entry = object(input, [
				'maxAttempts',
				'deadlineMs',
				'recovery',
				'retry',
				'delay',
				'requires',
				'definition',
			]);
			return { ...attempt(entry), definition: definition(entry.definition) };
		}, 1000),
		workflows: list(data.workflows, (input) => {
			const entry = object(input, [
				'definition',
				'maxInstructions',
				'maxContinuations',
				'maximumChildren',
				'children',
				'requires',
			]);
			return {
				definition: definition(entry.definition),
				maxInstructions: integer(entry.maxInstructions, 1, 100_000),
				/** Maximum additional root-chain segments. Omission disables continuation and preserves existing policy identity. */
				...(entry.maxContinuations === undefined ? {} : { maxContinuations: integer(entry.maxContinuations, 0, 1000) }),
				maximumChildren: integer(entry.maximumChildren === undefined ? 0 : entry.maximumChildren, 0, 1000),
				children: list(entry.children === undefined ? [] : entry.children, (input) => {
					const child = object(input, ['definition', 'maximum']);
					return { definition: definition(child.definition), maximum: integer(child.maximum, 1, 1000) };
				}),
				requires: list(entry.requires, (input) => text(input), 32),
			};
		}, 1000),
		successors: list(data.successors, (input) => {
			const entry = object(input, ['from', 'maximum', 'choices']);
			return {
				from: definition(entry.from),
				maximum: integer(entry.maximum, 1, 1000),
				choices: list(entry.choices, definition, Infinity, 1),
			};
		}, 1000),
		finalizers: list(data.finalizers, (input) => {
			const entry = object(input, ['maxAttempts', 'deadlineMs', 'retry', 'delay', 'roots', 'activity']);
			return {
				...tries(entry),
				roots: list(entry.roots, definition, Infinity, 1),
				activity: definition(entry.activity),
			};
		}, 1000),
		/** Minimum preservation periods. This profile does not automatically delete these records. */
		retention: {
			dedupeMs: integer(retention.dedupeMs, 1),
			resultsMs: integer(retention.resultsMs, 1),
			auditMs: integer(retention.auditMs, 1),
		},
	};
	const seen = new Set<string>();
	for (const entry of [...policy.activities, ...policy.workflows]) {
		const key = address(entry.definition);
		if (seen.has(key)) schema.reject(`Duplicate policy definition ${key}.`);
		seen.add(key);
	}
	for (const entry of policy.activities) {
		if (entry.definition.kind !== 'activity') schema.reject('Activity policy requires an activity.');
	}
	for (const entry of policy.workflows) {
		if (entry.definition.kind !== 'workflow') schema.reject('Workflow policy requires a workflow.');
		if (entry.children.reduce((sum, child) => sum + child.maximum, 0) > entry.maximumChildren) {
			schema.reject('Child choices exceed maximumChildren.');
		}
	}
	for (const entry of policy.finalizers) {
		if (entry.activity.kind !== 'activity') schema.reject('Finalizer must be an activity.');
	}
	return policy;
});
/** Resolved JSON-safe policy stored with every admitted run. */
export type PolicyType = schema.Output<typeof PolicySchema>;

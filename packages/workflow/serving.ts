/**
 * The options and the handle of a running `serve()` loop.
 *
 * @module
 */
import type { ComputeType, EngineAffinityType } from './types.ts';
import type { EngineBinding } from './engines.ts';
import type { EffectDefinition, EffectEmitter } from '@okikio/capability/effect';
import * as telemetry from '@okikio/telemetry/instrument';
import type { ResourceCollection } from '@okikio/capability/resource';
import type { ExecutionStore, LocalActivity, PolicyType } from './execution.ts';
import type { WorkflowImplementation } from './types.ts';
/**
 * Start a worker with the local handlers it needs. Omit unused handler lists and
 * the collection when no clients are needed. Each capacity defaults to one.
 * Specify the full capacity when changing the allocation.
 */
export type ServeInput =
	& Omit<ServeOptions, 'workflows' | 'activities' | 'resources' | 'capacity'>
	& Partial<Pick<ServeOptions, 'workflows' | 'activities' | 'resources' | 'capacity'>>;

/** Full settings after serve supplies the empty lists, resource collection and one slot per lane. */
export interface ServeOptions {
	/**
	 * Maximum parked root generators retained by this worker. Zero disables reuse.
	 * Use only with immutable saved answers per repair epoch and consecutive claim
	 * generations. Eviction or handoff replays history. Each entry holds user locals.
	 */
	readonly liveRuns?: number;
	/** Trusted registered compute path. Register one executor per exact placement target. */
	readonly compute?: ComputeType;
	/** Scalar host facts required by authored activities. */
	readonly affinity?: EngineAffinityType;
	/** Borrowed diagnostic instrument propagated through every local execution context. */
	readonly instrument?: telemetry.Instrument;
	/** Exact effects saved as progress. Other effects need the supplied emitter. */
	readonly progress?: readonly EffectDefinition[];
	/** Borrowed owner for business effects. Progress never silently consumes them. */
	readonly effect?: EffectEmitter;
	/** Borrowed saved-work store. The application keeps it open until this worker closes. */
	readonly store: ExecutionStore;
	/** Workflow programs this worker can run. Other workers can supply their activities and child workflows. */
	readonly workflows: readonly WorkflowImplementation[];
	/** Activity implementations this worker can run. Each implementation must allow the selected engine. */
	readonly activities: readonly LocalActivity[];
	/** Explicit local engine; placement never infers a subprocess or remote transport. */
	readonly engine?: { readonly kind: 'activity-engine'; readonly id: string };
	/** Borrowed resource collection; the application joins the host before closing it. */
	readonly resources: ResourceCollection;
	/** Borrowed process, thread, or custom providers. Each binding has an independent dispatch budget. */
	readonly engines?: readonly EngineBinding[];
	/**
	 * Policies this worker accepts. Only locally supplied implementations need matching resources and
	 * capabilities.
	 */
	readonly policies: readonly PolicyType[];
	/**
	 * Bound ordinary work while reserving separate slots for workflow advances, recovery scans, and exit
	 * activities.
	 */
	readonly capacity: {
		/** Maximum workflow programs advancing at once. Waiting steps release this slot. */
		readonly activations: number;
		/** Maximum ordinary activity attempts, including their unfinished cleanup. */
		readonly activities: number;
		/** Recovery scan loops. This profile requires exactly one. */
		readonly control: number;
		/** Maximum exit-recording activities, separate from ordinary activity capacity. */
		readonly finalizers: number;
	};
	/** Application-supplied ID of this worker registration. Simultaneous workers need distinct IDs. */
	readonly hostId: string;
	/** Stop taking new jobs and wait for running code and cleanup. Saved business work remains accepted. */
	readonly shutdown: AbortSignal;
	/** Maximum wait for drain(), in milliseconds; expiry leaves closed pending until actual cleanup. */
	readonly drainTimeoutMs?: number;
	/**
	 * Maximum idle scan interval. Saved deadlines and notifications can wake the worker sooner. Default:
	 * 1000 ms.
	 */
	readonly pollIntervalMs?: number;
	/** Application assertions about concrete external bindings, such as recipient idempotency. */
	readonly capabilities?: readonly string[];
	/** Explicit driver/transport fault classification. Unclassified faults are permanent. */
	readonly classify?: (reason: unknown) => 'transient' | 'permanent' | 'unknown';
}
/** Observe and stop this worker. Closed means every running attempt and its cleanup has finished. */
export interface Serving extends AsyncDisposable {
	/**
	 * Local admission counts include preflight and unfinished cleanup. Durable waits occupy no activation
	 * slot.
	 */
	state(): {
		readonly phase: 'running' | 'draining' | 'closed';
		readonly active: number;
		/** Store acquisition whose result still needs local ownership; zero or one for this serialized host. */
		readonly pendingClaims: number;
		readonly slots: {
			readonly activations: { readonly active: number; readonly capacity: number };
			readonly activities: { readonly active: number; readonly capacity: number };
			readonly finalizers: { readonly active: number; readonly capacity: number };
		};
		readonly engines: readonly {
			readonly id: string;
			readonly active: number;
			readonly capacity: number;
			readonly reserved: number;
		}[];
		readonly fault?: unknown;
	};
	/**
	 * Check schema, database access, current worker registration, and recent scan health before reporting
	 * readiness.
	 */
	check(
		options: { readonly signal: AbortSignal },
	): Promise<
		{ readonly ready: boolean; readonly phase: string; readonly reasons: readonly string[]; readonly checkedAt: string }
	>;
	/** Stop claiming and join work; timeout rejects without reporting a clean close. */
	drain(): Promise<void>;
	/**
	 * Settles after pending claims, active work and all cleanup join; rejects on terminal scan or release
	 * failure.
	 */
	readonly closed: Promise<void>;
}

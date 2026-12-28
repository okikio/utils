import '@okikio/duration/polyfill';
import '@okikio/dispose/polyfill';
import * as activity from '@okikio/activity';
import * as engine from '@okikio/activity/engine';
import * as schema from '@okikio/schema';
import * as workflow from '@okikio/workflow';
import { encode, identity } from '../execution.ts';
import type { ExecutionStore, JobType } from '../execution.ts';

/** Engine identity selected for these activity tests. */
const Engine = engine.define({ id: 'coordinator.capacity' });

const TextSchema = schema.string();

/** Activity contract served by the fixture worker. */
const Work = activity.define({
	id: 'coordinator.work',
	version: '1',
	input: TextSchema,
	result: TextSchema,
	placement: engine.require(Engine),
});

/** Execution limits applied to the worker scenario. */
const Policy = workflow.PolicySchema.parse({
	id: 'coordinator',
	version: '1',
	limits: {
		inputBytes: 1024,
		resultBytes: 1024,
		historyBytes: 4096,
		pendingRoots: 4,
		reservedSuccessors: 0,
		pendingChildren: 0,
		pendingFinalizers: 0,
	},
	claims: { leaseMs: 1000, renewEveryMs: 100, recoverEveryMs: 25 },
	activities: [{
		definition: Work,
		maxAttempts: 1,
		deadlineMs: 5000,
		recovery: 'retry',
		retry: 'never',
		delay: { initialMs: 1, maximumMs: 1 },
		requires: [],
	}],
	workflows: [],
	successors: [],
	finalizers: [],
	retention: { dedupeMs: 1000, resultsMs: 1000, auditMs: 1000 },
});

/** The fake queue isolates local admission timing; PostgreSQL recovery is covered by the integration suites. */
function queue(jobs: JobType[], completed: string[]): ExecutionStore {
	const unused = async (): Promise<never> => {
		throw new Error('Unexpected workflow operation.');
	};
	return {
		namespace: 'capacity',
		capabilities: ['effects.progress'],
		accept: unused,
		get: unused,
		cancel: unused,
		repair: unused,
		instruction: unused,
		finish: unused,
		block: unused,
		async check() {},
		async register() {
			return { id: 'host', generation: 1 };
		},
		async renewHost() {},
		async leave() {},
		async activate() {
			return undefined;
		},
		async take(_host, definitions, finalizer) {
			if (finalizer || definitions.length === 0) return undefined;
			return jobs.shift();
		},
		async renew() {},
		async recover() {},
		async report() {},
		async complete(job) {
			completed.push(job.claim.jobId);
		},
		async [Symbol.asyncDispose]() {},
	};
}

/** Observe an actual asynchronous transition without choosing a fixed scheduler delay. */
async function until(read: () => boolean): Promise<void> {
	const deadline = Date.now() + 2000;
	while (!read()) {
		if (Date.now() >= deadline) throw new Error('Expected coordinator state did not appear.');
		await new Promise((resolve) => setTimeout(resolve, 1));
	}
}

/** A single already-claimed attempt lets barriers exercise shutdown independently of database timing. */
function claimed(): JobType {
	const run = crypto.randomUUID(), job = crypto.randomUUID();
	return {
		ref: { id: run, namespace: 'capacity', scope: 'test', definition: identity(Work) },
		claim: { runId: run, jobId: job, generation: 1, epoch: 1, sequence: 1, hostId: 'host', hostGeneration: 1 },
		input: encode('held', 1024),
		policy: Policy,
		definition: identity(Work),
		attempt: Policy.activities[0]!,
		path: 'root',
		fingerprint: 'saved',
	};
}
export { claimed, Engine, Policy, queue, until, Work };

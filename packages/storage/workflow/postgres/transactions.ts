/** Bind application writes to a single queued job and replay the committed answer. @module */
import { ExecutionError, partition } from '@okikio/workflow';
import type { Client, PolicyType, ReferenceType } from '@okikio/workflow';
import { decode, encode, fingerprint, policy, ValueSchema } from '@okikio/workflow/execution';
import { exec, one } from './queries.ts';
import type { Tx } from './queries.ts';
import * as runs from './statements/runs.ts';
import { keys, named } from './statements/shared.ts';
import type { StoreSession } from './session.ts';
import type { JobRequest, Jobs, JobTransaction } from './store.ts';

/** The callback can catch an error or forget to await submit. Neither may make a failed job commit. */
async function run<Input, Result>(
	transaction: Tx,
	jobs: Client,
	request: JobRequest<Input>,
	work: (context: JobTransaction<Tx, Input>) => Promise<Result>,
): Promise<{ result: Result; job: ReferenceType }> {
	const { input, ...options } = request;
	const bound = jobs.in(transaction);
	let pending: Promise<ReferenceType> | undefined;
	let duplicate = false;
	let active = true;
	const submit: JobTransaction<Tx, Input>['submit'] = (definition, data) => {
		if (!active) return Promise.reject(new ExecutionError('transaction_closed'));
		if (pending) {
			duplicate = true;
			const rejected = Promise.reject<ReferenceType>(new ExecutionError('duplicate_submission'));
			rejected.catch(() => {});
			return rejected;
		}
		pending = bound.submit(definition, data, options);
		// Observe immediately. The await below still propagates the original error.
		pending.catch(() => {});
		return pending;
	};
	let result: Result;
	try {
		result = await work({ tx: transaction, input, submit });
	} finally {
		active = false;
		// Do not release the connection while a submission is still using it.
		await pending?.catch(() => {});
	}
	if (!pending) throw new ExecutionError('submission_required');
	if (duplicate) throw new ExecutionError('duplicate_submission');
	return { result, job: await pending };
}

/** Keep plain submission available and reject legacy JavaScript calls before silently dropping a write. */
export function transactions(
	session: StoreSession,
	jobs: Client,
	limits: PolicyType,
): Pick<Jobs<Tx>, 'submit' | 'transaction'> {
	const rules = policy(limits);
	const namespace = session.namespace;
	return {
		async submit(definition, input, options) {
			if (arguments.length > 3) throw new TypeError('Use jobs.transaction to save a record with a job.');
			return await jobs.submit(definition, input, options);
		},
		async transaction<Input, Result>(
			request: JobRequest<Input>,
			work: (context: JobTransaction<Tx, Input>) => Promise<Result>,
		): Promise<Result> {
			session.assert();
			const scope = partition.scope(request.scope);
			const key = request.key;
			if (!key.trim() || key.length > 512) throw new ExecutionError('admission_key');
			const snapshot = encode(request, rules.limits.inputBytes);
			const digest = await fingerprint([snapshot, rules]);
			return await session.transaction(async (transaction) => {
				// Take the lock before the lookup. A concurrent retry sees either a committed
				// answer or no row after rollback, even if it arrived before the first insert.
				await exec(transaction, named(JSON.stringify([namespace, scope, key]), keys.request));
				const saved = await one(transaction, runs.request(namespace, scope, key));
				if (saved) {
					if (saved.fingerprint !== digest) throw new ExecutionError('admission_conflict');
					return decode(ValueSchema.parse(saved.value)) as Result;
				}
				const { result, job } = await run(transaction, jobs, decode(snapshot) as JobRequest<Input>, work);
				const value = encode(result, rules.limits.resultBytes);
				const recorded = await one(transaction, runs.remember(namespace, job.id, digest, value));
				if (!recorded) throw new ExecutionError('admission_conflict');
				return decode(value) as Result;
			}, 'submit');
		},
	};
}

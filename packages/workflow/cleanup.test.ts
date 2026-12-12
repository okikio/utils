import { expect } from '@std/expect';
import { describe, it } from 'node:test';
import * as failures from '@okikio/result/failure';
import * as workflow from './mod.ts';
import { expected, history, operation, runProgram } from './fixtures/program.ts';

describe('workflow cancellation and cleanup', () => {
	it('runs registered cleanups in reverse order after cancellation', async () => {
		const calls: string[] = [];
		await expect(runProgram(function* () {
			yield* workflow.defer(operation('cleanup:first'));
			yield* workflow.defer(operation('cleanup:second'));
			yield* operation('cancel');
			return 'unreachable';
		}, {
			activity: async (_ctx, attempt) => {
				if (attempt.input === 'cancel') return workflow.cancelled('cancelled by test');
				calls.push(String(attempt.input));
				return workflow.success(undefined);
			},
		})).rejects.toThrow(workflow.CancelledError);
		expect(calls).toEqual(['cleanup:second', 'cleanup:first']);
	});

	it('preserves primary and cleanup failures together', async () => {
		const primary = await expected({ phase: 'primary' }, 'primary');
		const cleanup = await expected({ phase: 'cleanup' }, 'cleanup');
		try {
			await runProgram(function* () {
				yield* workflow.defer(operation('cleanup'));
				yield* operation('primary');
				return 'unreachable';
			}, {
				activity: async (_ctx, attempt) =>
					attempt.input === 'primary' ? workflow.failed(primary) : workflow.failed(cleanup),
			});
			throw new Error('Expected workflow execution to fail.');
		} catch (error) {
			expect(error).toBeInstanceOf(workflow.CleanupFailureError);
			if (error instanceof workflow.CleanupFailureError) {
				expect(failures.isOccurrence(error.primary)).toBe(true);
				if (failures.isOccurrence(error.primary)) expect(error.primary.data).toEqual({ phase: 'primary' });
				expect(error.cleanupFailures).toHaveLength(1);
				const cleanupFailure = error.cleanupFailures[0];
				expect(failures.isOccurrence(cleanupFailure)).toBe(true);
				if (failures.isOccurrence(cleanupFailure)) expect(cleanupFailure.data).toEqual({ phase: 'cleanup' });
			}
		}
	});

	it('keeps faults, cancellation, and continue-as-new outside program catch blocks while running finally', async () => {
		for (const mode of ['fault', 'cancel', 'continue'] as const) {
			let caught = false;
			let finalized = false;
			const execution = runProgram(function* () {
				try {
					if (mode === 'continue') yield* workflow.continue({ cursor: 2 });
					else yield* operation(mode);
				} catch {
					caught = true;
				} finally {
					finalized = true;
				}
				return 'unreachable';
			}, {
				activity: async () => mode === 'fault' ? workflow.fault(new Error('fault')) : workflow.cancelled('cancelled'),
			});
			if (mode === 'fault') await expect(execution).rejects.toThrow(workflow.FaultError);
			else if (mode === 'cancel') await expect(execution).rejects.toThrow(workflow.CancelledError);
			else await expect(execution).rejects.toThrow(workflow.ContinueAsNewError);
			expect(caught).toBe(false);
			expect(finalized).toBe(true);
		}
	});

	it('persists cleanup registration before the workflow body advances', async () => {
		let bodyAdvanced = false;
		let sawRegistration = false;
		const calls: string[] = [];
		const output = await runProgram(function* () {
			yield* workflow.defer(operation('cleanup', 'cleanup-command'), { key: 'register-cleanup' });
			bodyAdvanced = true;
			return 'done';
		}, {
			history: history(async ({ instruction, next }) => {
				if (instruction.type === 'defer') sawRegistration = !bodyAdvanced;
				return await next();
			}),
			activity: async (_ctx, attempt) => {
				calls.push(String(attempt.input));
				return workflow.success(undefined);
			},
		});
		expect(output).toBe('done');
		expect(sawRegistration).toBe(true);
		expect(calls).toEqual(['cleanup']);
		expect(() => workflow.defer(workflow.sleep('PT1S'))).toThrow(TypeError);
	});
});

/** Each iterator owns its registrations, even when a retry reuses the operation. */
function branch(): workflow.WorkflowOperation<string> {
	return {
		*[Symbol.iterator]() {
			yield* workflow.defer(operation('first'));
			yield* workflow.defer(operation('second'));
			yield* operation('body');
			return 'done';
		},
	};
}

describe('local branch cleanup', () => {
	it('closes each retry attempt in a map and gives it distinct cleanup paths', async () => {
		const calls: string[] = [];
		const paths: string[] = [];
		const failure = await expected({}, 'retry');
		await runProgram(function* () {
			yield* workflow.map([1], () => workflow.retry(branch(), { maximumAttempts: 2 }), { concurrency: 1, key: String });
			return 'done';
		}, {
			activity: async (_ctx, attempt) => {
				calls.push(String(attempt.input));
				paths.push(attempt.origin.instructionPath);
				return calls.length === 1 ? workflow.failed(failure) : workflow.success(undefined);
			},
		});
		expect(calls).toEqual(['body', 'second', 'first', 'body', 'second', 'first']);
		expect(new Set(paths).size).toBe(6);
	});

	it('joins a cancelled race loser before returning the winner', async () => {
		const ready = Promise.withResolvers<void>();
		const calls: string[] = [];
		await runProgram(function* () {
			yield* workflow.race({ loser: branch(), winner: operation('win') });
			calls.push('returned');
			return 'done';
		}, {
			activity: async (ctx, attempt) => {
				if (attempt.input === 'win') await ready.promise;
				else if (attempt.input === 'body') {
					ready.resolve();
					if (!ctx.signal.aborted) {
						await new Promise<void>((resolve) => ctx.signal.addEventListener('abort', () => resolve(), { once: true }));
					}
					return workflow.cancelled(ctx.signal.reason);
				} else calls.push(String(attempt.input));
				return workflow.success(undefined);
			},
		});
		expect(calls).toEqual(['second', 'first', 'returned']);
	});

	it('reports the failed parallel branch and its cleanup together', async () => {
		const primary = await expected({ phase: 'body' }, 'body');
		const cleanup = await expected({ phase: 'second' }, 'second');
		const error = await runProgram(function* () {
			yield* workflow.parallel({ work: branch() });
			return 'unreachable';
		}, {
			activity: async (_ctx, attempt) => {
				if (attempt.input === 'body') return workflow.failed(primary);
				if (attempt.input === 'second') return workflow.failed(cleanup);
				return workflow.success(undefined);
			},
		}).catch((cause: unknown) => cause);
		if (!(error instanceof workflow.FaultError && error.fault instanceof workflow.CleanupFailureError)) {
			throw new Error('Expected the branch to report both failures.', { cause: error });
		}
		expect(error.fault.primary).toMatchObject({ data: { phase: 'body' } });
		expect(error.fault.cleanupFailures).toMatchObject([{ data: { phase: 'second' } }]);
	});

	it('keeps cleanup failure terminal even when the branch could retry', async () => {
		const calls: string[] = [];
		const cleanup = await expected({}, 'cleanup');
		await expect(runProgram(function* () {
			yield* workflow.retry(branch(), { maximumAttempts: 2 });
			return 'done';
		}, {
			activity: async (_ctx, attempt) => {
				calls.push(String(attempt.input));
				return attempt.input === 'second' ? workflow.failed(cleanup) : workflow.success(undefined);
			},
		})).rejects.toThrow(workflow.FaultError);
		expect(calls).toEqual(['body', 'second', 'first']);
	});
});

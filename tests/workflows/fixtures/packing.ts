/** Run the checkout's executable packing example without importing its private files into the tests. */
import { execFile, fork } from 'node:child_process';
import process from 'node:process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import * as context from '@okikio/context';

const run = promisify(execFile);
const example = new URL('../../../examples/process-thread-pool/', import.meta.url);

/** Run the drill that kills one role of the example, and check that the saved order still completes. */
export async function recover(url: string, scenario: 'orchestrator' | 'move') {
	const { stdout } = await run(process.execPath, [fileURLToPath(new URL('drill.ts', example)), scenario], {
		env: { UTILS_TEST_DATABASE_URL: url },
		timeout: 45_000,
	});
	console.log(stdout.trimEnd());
}

/** Execute one warm-worker handoff with no infrastructure beyond the provided test database. */
export async function handoff(url: string, mode: 'planned' | 'crash' | 'stale', path: 'compute' | 'database') {
	const { stdout } = await run(process.execPath, [fileURLToPath(new URL('handoff.ts', example))], {
		env: {
			UTILS_TEST_DATABASE_URL: url,
			PACKING_HANDOFF: mode,
			PACKING_HANDOFF_PATH: path,
			PACKING_ROUTE_DELAY_MS: '12',
		},
		timeout: 30_000,
	});
	console.log(stdout.trimEnd());
}

/** Hold the regional drill at the database cutover until the owning test has promoted its standby. */
export async function stagePacking(
	owner: AsyncDisposableStack,
	primary: string,
	standby: string,
	options: { readonly artifactEndpoint?: string; readonly linkDelayMs: number; readonly planned?: boolean },
) {
	const child = fork(fileURLToPath(new URL('relocation.ts', example)), [], {
		env: {
			PACKING_PRIMARY_URL: primary,
			PACKING_STANDBY_URL: standby,
			PACKING_ROUTE_DELAY_MS: String(options.linkDelayMs),
			PACKING_PLANNED_CUTOVER: options.planned ? '1' : '0',
			...(options.artifactEndpoint ? { PACKING_IPFS_RPC: options.artifactEndpoint } : {}),
		},
		stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
	});
	const stage = Promise.withResolvers<void>();
	const result = Promise.withResolvers<unknown>();
	const stopped = Promise.withResolvers<void>();
	void stage.promise.catch(() => {});
	void result.promise.catch(() => {});
	child.on('message', (message: { type: string; result?: unknown }) => {
		if (message.type === 'partitioned') stage.resolve();
		if (message.type === 'completed') result.resolve(message.result);
	});
	child.once('exit', (code, signal) => {
		const error = new Error(`Packing cutover process exited (${code ?? signal}).`);
		stage.reject(error);
		result.reject(error);
		stopped.resolve();
	});
	child.once('error', (error) => {
		stage.reject(error);
		result.reject(error);
		stopped.resolve();
	});
	owner.defer(async () => {
		child.kill('SIGTERM');
		await stopped.promise;
	});
	await context.observe(AbortSignal.timeout(30_000), stage.promise);
	return {
		async resume() {
			child.send('promoted');
			return await context.observe(AbortSignal.timeout(35_000), result.promise);
		},
	};
}

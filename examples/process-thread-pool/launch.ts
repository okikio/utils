/** Start and observe the short-lived Node processes owned by a packing drill. */
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as context from '@okikio/context';
import type { HostType } from '@okikio/workflow';

interface Event {
	readonly event: string;
	readonly pid?: number;
	readonly registration?: HostType;
	readonly thread?: number;
	readonly sequence?: number;
	readonly quote?: {
		readonly revision: string;
		readonly observedAt: string;
		readonly itemsPerBox: number;
		readonly artifact?: string;
	};
	readonly observedAt?: string;
	readonly workerItemsPerBox?: string;
	readonly artifactReadMs?: number;
}

/** A confirmed event or exit lets the drill stop the intended process without a timing guess. */
export function launch(
	url: string,
	namespace: string,
	role: string,
	placement = '',
	barrier = '',
	workerItemsPerBox?: string,
	artifactEndpoint?: string,
	drill?: { readonly packingEndpoint?: string; readonly sql?: (query: string) => void },
) {
	const child = fork(fileURLToPath(new URL('./role.ts', import.meta.url)), [role, placement, barrier], {
		env: {
			UTILS_TEST_DATABASE_URL: url,
			PACKING_NAMESPACE: namespace,
			...(workerItemsPerBox === undefined ? {} : { PACKING_ITEMS_PER_BOX: workerItemsPerBox }),
			...(artifactEndpoint === undefined ? {} : { PACKING_IPFS_RPC: artifactEndpoint }),
			...(drill?.packingEndpoint === undefined ? {} : { PACKING_ENDPOINT: drill.packingEndpoint }),
			...(drill?.sql === undefined ? {} : { PACKING_TRACE_SQL: '1' }),
		},
		stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
	});
	const events = new Map<string, PromiseWithResolvers<Event>>();
	function notification(name: string) {
		let entry = events.get(name);
		if (entry === undefined) {
			entry = Promise.withResolvers<Event>();
			events.set(name, entry);
		}
		return entry;
	}
	const exited = Promise.withResolvers<{ code: number | null; signal: string | null }>();
	child.once('error', exited.reject);
	child.once('exit', (code, signal) => exited.resolve({ code, signal }));
	void exited.promise.catch(() => {});
	child.on('message', (event: Event & { readonly query?: string }) => {
		if (event.event === 'sql' && event.query !== undefined) drill?.sql?.(event.query);
		else notification(event.event).resolve(event);
	});
	async function event(name: string): Promise<Event> {
		return await context.observe(
			AbortSignal.timeout(18_000),
			Promise.race([
				notification(name).promise,
				exited.promise.then(({ code, signal }) => {
					throw new Error(`${role}/${placement} exited (${code ?? signal}) before ${name}.`);
				}),
			]),
		);
	}
	async function kill() {
		child.kill('SIGKILL');
		return await exited.promise;
	}
	return {
		event,
		kill,
		exited: exited.promise,
		continue() {
			child.send('continue');
		},
		handoff() {
			child.send('handoff');
		},
		async [Symbol.asyncDispose]() {
			await kill();
		},
	};
}

import { env as hostEnv } from 'node:process';
import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Debugger } from 'node:inspector';
import type { ExitType, ResponseType } from './types.ts';

/** Absolute checkout owner for source inputs; installed consumers must live outside it. */
export const root = fileURLToPath(new URL('../../../', import.meta.url));
/** Child-only color policy keeps native diagnostic output machine-readable. */
export const policy = { ...hostEnv, NODE_DISABLE_COLORS: '1', NO_COLOR: '1', FORCE_COLOR: '0' };

/** Start sampling before resuming the actual fixture's initial script pause; earlier native startup is outside this scope. */
async function inspectedImport(args: string[], directory: string, timeoutMs: number) {
	const child = spawn('deno', args, { cwd: root, env: policy, stdio: ['ignore', 'pipe', 'pipe'] });
	let stdout = '', stderr = '', sequence = 0;
	let failure: string | undefined, websocket: WebSocket | undefined;
	let resolveUrl!: (value: string) => void,
		resolveReceipt!: (value: string) => void,
		resolvePause!: (value: Debugger.PausedEventDataType) => void;
	const published = new Promise<string>((settle) => {
		resolveUrl = settle;
	});
	const received = new Promise<string>((settle) => {
		resolveReceipt = settle;
	});
	const paused = new Promise<Debugger.PausedEventDataType>((settle) => {
		resolvePause = settle;
	});
	const pending = new Map<number, { settle(value: unknown): void; reject(reason: unknown): void }>();
	const scripts = new Map<string, string>();
	const terminal = new Promise<ExitType>((settle) => {
		child.once('error', (error) => {
			failure ??= error instanceof Error ? error.message : String(error);
		});
		child.once('close', (code, signal) => settle({ code, signal }));
	});
	const watchdog = setTimeout(() => {
		failure ??= 'Import inspector child exceeded its watchdog.';
		child.kill('SIGKILL');
	}, timeoutMs);
	const alive = <T>(promise: Promise<T>): Promise<T> =>
		Promise.race([
			promise,
			terminal.then((result) => {
				throw new Error(failure ?? `Inspected import closed ${result.code}/${result.signal} before its receipt.`);
			}),
		]);
	function disconnect() {
		for (const callback of pending.values()) callback.reject(new Error('Import inspector disconnected.'));
		pending.clear();
	}
	child.stdout.on('data', (chunk) => {
		stdout += chunk;
		if (stdout.includes('\n')) resolveReceipt(stdout);
		if (stdout.length > 8 * 1024 * 1024) {
			failure ??= 'Import stdout exceeded its retained budget.';
			child.kill('SIGKILL');
		}
	});
	child.stderr.on('data', (chunk) => {
		stderr += chunk;
		const url = stderr.match(/ws:\/\/127\.0\.0\.1:\d+\/[\w-]+/u)?.[0];
		if (url) resolveUrl(url);
		if (stderr.length > 8 * 1024 * 1024) {
			failure ??= 'Import stderr exceeded its retained budget.';
			child.kill('SIGKILL');
		}
	});
	async function post<K extends string>(
		method: K,
		params: object = {},
	): Promise<K extends keyof ResponseType ? ResponseType[K] : unknown> {
		const id = ++sequence;
		const response = new Promise<unknown>((settle, reject) => pending.set(id, { settle, reject }));
		try {
			websocket!.send(JSON.stringify({ id, method, params }));
		} catch (error) {
			pending.get(id)!.reject(error);
			pending.delete(id);
		}
		return await alive(response) as K extends keyof ResponseType ? ResponseType[K] : unknown;
	}
	let pause: Debugger.PausedEventDataType | undefined;
	try {
		websocket = new WebSocket(await alive(published));
		await alive(
			new Promise<Event>((settle, reject) => {
				websocket!.onopen = settle;
				websocket!.onerror = () => reject(new Error('Could not attach to owned import inspector.'));
			}),
		);
		websocket.onclose = disconnect;
		websocket.onmessage = ({ data }) => {
			try {
				const value = JSON.parse(data), callback = pending.get(value.id);
				if (callback) {
					pending.delete(value.id);
					if (value.error) callback.reject(new Error(value.error.message));
					else callback.settle(value.result);
				} else if (value.method === 'Debugger.paused') resolvePause(value.params);
				else if (value.method === 'Debugger.scriptParsed') scripts.set(value.params.scriptId, value.params.url);
			} catch (error) {
				failure ??= error instanceof Error ? error.message : String(error);
				disconnect();
				child.kill('SIGKILL');
			}
		};
		await post('Debugger.enable');
		await post('Profiler.enable');
		await post('Profiler.setSamplingInterval', { interval: 100 });
		await post('Runtime.runIfWaitingForDebugger');
		pause = await alive(paused);
		if (
			!pause.callFrames?.some((frame) =>
				(frame.url || scripts.get(frame.location?.scriptId)) ===
					pathToFileURL(resolve(root, 'bench/fixtures/import.ts')).href
			)
		) {
			throw new Error('Import inspector did not pause the actual source fixture.');
		}
		await post('Profiler.start');
		await post('Debugger.resume');
		await alive(received);
		const { profile } = await post('Profiler.stop');
		await writeFile(resolve(directory, 'startup.cpuprofile'), `${JSON.stringify(profile)}\n`);
		websocket.close();
		const result = await terminal;
		return { ...result, stdout, stderr, pause, ...(failure === undefined ? {} : { failure }) };
	} catch (error) {
		failure ??= error instanceof Error ? error.stack ?? error.message : String(error);
		return { code: null, signal: null, stdout, stderr, pause, failure };
	} finally {
		clearTimeout(watchdog);
		if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
		websocket?.close();
		disconnect();
		await terminal;
		await writeFile(resolve(directory, 'stdout.txt'), stdout);
		await writeFile(resolve(directory, 'stderr.txt'), stderr);
	}
}
export { inspectedImport };

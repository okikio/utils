/**
 * Paths of the hash WebAssembly workspace and its outputs, and the one way these programs run `cargo` and `rustc`:
 * from the workspace, with stderr passed through and a thrown error on any failure.
 *
 * @module
 */
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The repository root. */
export const root = fileURLToPath(new URL('../../../', import.meta.url));
/** The Rust workspace that is the source of every module. */
export const source = join(root, 'packages/hash/wasm');
/** Optimized modules, the `/wasm` entry. */
export const raw = join(root, 'packages/hash/_wasm/raw');
/** Generated TypeScript modules that carry each module as Base64 text. */
export const packed = join(root, 'packages/hash/_wasm/packed');
/** Cargo output for the wasm32 target. */
export const target = join(root, '.tmp/cargo/hash/wasm32-unknown-unknown/release');

/** Runs a command in the Rust workspace and returns its trimmed stdout. Throws when it cannot start or exits non-zero. */
export function run(command: string, args: string[]): string {
	const result = spawnSync(command, args, { cwd: source, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
	if (result.error) throw new Error(`${command} could not start: ${result.error.message}`);
	if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} exited with ${result.status}`);
	return result.stdout.trim();
}

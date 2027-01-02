// @benchmark deno
/** Real same-filesystem publication; sync policy is compared without implying power-loss certification. @module */
import { fileURLToPath } from 'node:url';
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import * as file from './file.ts';

const scratch = new URL('../../../.tmp/bench/file-policy/', import.meta.url);
await Deno.mkdir(scratch, { recursive: true });
const directory = await Deno.makeTempDir({ dir: fileURLToPath(scratch), prefix: 'run-' });

try {
	const sizes = [1024, 1024 * 1024];
	const inputs = new Map(sizes.map((size) => [size, Uint8Array.from({ length: size }, (_, index) => index % 251)]));
	const path = directory + '/value';
	// Both implementations replace a file, including the first sample.
	await Deno.writeFile(path, inputs.get(sizes[1])!);
	group('same-filesystem replace', () => {
		bench('owned file publication ($size bytes, sync $durability)', function* (state) {
			const bytes = inputs.get(state.get('size'))!;
			const durability = state.get('durability');
			yield async () => do_not_optimize(await file.write(path, bytes, { durability }));
		}).args({ durability: ['none', 'file', 'directory'], size: sizes });
	});
	group('native trusted rename reference, no sync', () => {
		bench('native write and rename, no cancellation or cleanup contract ($size bytes)', function* (state) {
			const bytes = inputs.get(state.get('size'))!;
			yield async () => {
				const temporary = directory + '/native';
				await Deno.writeFile(temporary, bytes);
				await Deno.rename(temporary, path);
			};
		}).args('size', sizes);
	});
	await run();
} finally {
	await Deno.remove(directory, { recursive: true });
}

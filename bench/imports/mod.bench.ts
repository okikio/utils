/** Measure selective source adoption in fresh processes with a matched process-only baseline. */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '#tools/bench/run.ts';
import { parse } from '@std/jsonc';
const root = new URL('../../', import.meta.url);
const fixture = new URL('../fixtures/import.ts', import.meta.url);
const entries: { name: string; url: URL }[] = [];
for await (const entry of Deno.readDir(new URL('packages/', root))) {
	if (!entry.isDirectory || entry.name.startsWith('.')) continue;
	const directory = new URL(`packages/${entry.name}/`, root);
	const manifest = parse(await Deno.readTextFile(new URL('deno.jsonc', directory))) as {
		name: string;
		exports: Record<string, string>;
	};
	if (manifest.exports['.'] === undefined) throw new Error(`${manifest.name} has no root export.`);
	entries.push({ name: manifest.name, url: new URL(manifest.exports['.'], directory) });
}
entries.sort((left, right) => left.name.localeCompare(right.name));
entries.push({ name: '@okikio/utils/all', url: new URL('packages/utils/all.ts', root) });
/** Each child starts without preloaded application modules. The OS and dependency caches may be warm. */
async function load(url?: URL): Promise<{ exports: number; milliseconds: number }> {
	const output = await new Deno.Command(Deno.execPath(), {
		args: [
			'run',
			'--no-check',
			'--allow-read',
			'--config',
			new URL('deno.jsonc', root).pathname,
			fixture.href,
			...(url === undefined ? [] : [url.href]),
		],
		stdout: 'piped',
		stderr: 'piped',
	}).output();
	if (!output.success) throw new Error(new TextDecoder().decode(output.stderr));
	return JSON.parse(new TextDecoder().decode(output.stdout)) as { exports: number; milliseconds: number };
}
group('fresh Deno source imports: process startup included', () => {
	bench('empty child: launch + exit baseline', async () => do_not_optimize(await load()));
	bench('$package', function* (state) {
		const name = state.get('package');
		const { url } = entries.find((entry) => entry.name === name)!;
		yield async () => do_not_optimize(await load(url));
	}).args('package', entries.map((entry) => entry.name)).gc('once');
});
await run();

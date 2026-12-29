/** Load the optional comparison SDK from the disposable install described in the benchmark guide. @module */
import { createRequire } from 'node:module';
import { plan, visit } from './site.ts';
import type { Workload } from './site.ts';

/** Only this adapter depends on the DBOS SDK. */
interface Sdk {
	registerWorkflow<T>(fn: (mode: Workload) => Promise<T>): (mode: Workload) => Promise<T>;
	runStep<T>(fn: () => Promise<T>, options: { name: string }): Promise<T>;
	setConfig(settings: Record<string, unknown>): void;
	launch(): Promise<void>;
	shutdown(): Promise<void>;
}

/** Use local checkpointed DBOS steps for each page. These do not acquire an independent worker lease. */
export async function dbos(url: string, origin: string, resources: AsyncDisposableStack) {
	const load = createRequire(new URL('../../../.tmp/live/package.json', import.meta.url));
	const { DBOS } = load('@dbos-inc/dbos-sdk') as { DBOS: Sdk };
	async function compare(mode: Workload) {
		const work = plan(mode);
		let next = work.next();
		while (!next.done) {
			const pages = await Promise.all(
				next.value.map((id) => DBOS.runStep(() => visit(origin, mode, id), { name: 'visit-' + id })),
			);
			next = work.next(pages);
		}
		return next.value;
	}
	const run = DBOS.registerWorkflow(compare);
	DBOS.setConfig({
		name: 'utils-comparison',
		systemDatabaseUrl: url,
		systemDatabaseSchemaName: 'compare_' + crypto.randomUUID().replaceAll('-', ''),
		enableOTLP: false,
		logLevel: 'error',
	});
	await DBOS.launch();
	resources.defer(() => DBOS.shutdown());
	return run;
}

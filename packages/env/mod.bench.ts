import { run } from '@okikio/tools/bench/package';
import { bench, do_not_optimize, group } from 'mitata';
import { z } from 'zod';

import * as env from '@okikio/env/zod';
import * as provenance from '@okikio/env/resolve';

const BenchmarkEnvironment = env.define({
	PORT: z.coerce.number().int().positive().meta({
		description: 'Benchmark HTTP port.',
	}),
	MODE: z.enum(['development', 'production']).meta({
		description: 'Benchmark runtime mode.',
	}),
});

const source = env.record({
	PORT: '8787',
	MODE: 'production',
});

const DirectSchema = z.object({
	PORT: z.coerce.number().int().positive(),
	MODE: z.enum(['development', 'production']),
});
const raw = { PORT: '8787', MODE: 'production' };

group('@okikio/env', () => {
	bench('parse two Zod-backed fields', () => {
		do_not_optimize(BenchmarkEnvironment.parseSync(source));
	}).gc('once');
});

group('direct npm Zod: no source diagnostics or environment metadata', () => {
	bench('parse the same two fields directly', () => do_not_optimize(DirectSchema.parse(raw))).gc('once');
});

const sources = [{ name: 'base', source: raw }, { name: 'override', source: { PORT: '443' } }];
group('environment snapshot plus validated key-only provenance', () => {
	bench('resolve two fields from two sources', async () => {
		do_not_optimize(await provenance.resolve(BenchmarkEnvironment, sources, { maximumKeys: 2, maximumSources: 2 }));
	});
});
await run();

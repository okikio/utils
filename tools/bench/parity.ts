/** Counterbalance six isolated parity measurements using the canonical report runner. @module */
import { compare, complete } from '#tools/bench/compare.ts';
import { measurements } from '#tools/bench/validate.ts';

const output = Deno.args[0] ?? `.tmp/artifacts/comparison/${new Date().toISOString().replaceAll(':', '-')}`;
await Deno.mkdir(output, { recursive: true });
let inputIdentity: string | undefined;
const rows = new Map<string, { utils: number[]; hono: number[] }>();
for (let trial = 0; trial < 6; trial += 1) {
	const directory = `${output}/trial-${trial}`;
	const args = [
		'run',
		'-A',
		new URL('./measure.ts', import.meta.url).href,
		directory,
		'--program=bench/http/parity.bench.ts',
		...(trial % 2 ? ['--reverse'] : []),
	];
	const result = await new Deno.Command(Deno.execPath(), { args, stdout: 'inherit', stderr: 'inherit' }).spawn().status;
	if (!result.success) throw new Error(`Comparison trial ${trial} failed.`);
	const metadata = JSON.parse(await Deno.readTextFile(`${directory}/meta.json`)) as {
		status: string;
		inputs: Record<string, string>;
	};
	const identity = JSON.stringify(metadata.inputs);
	if (metadata.status !== 'pass' || (inputIdentity !== undefined && inputIdentity !== identity)) {
		throw new Error('Comparison inputs changed between trials. Discard timings.');
	}
	inputIdentity = identity;
	const report: unknown = JSON.parse(await Deno.readTextFile(`${directory}/0.json`));
	const runs = measurements(report);
	complete(runs.map((run) => run.name));
	for (const run of runs) {
		const match = /^(Utils|Hono): (.+)$/u.exec(run.name);
		if (!match) throw new Error('Unexpected parity measurement.');
		const workload = match[2]!, row = rows.get(workload) ?? { utils: [], hono: [] };
		rows.set(workload, row);
		const values = match[1] === 'Utils' ? row.utils : row.hono;
		if (values.length !== trial) throw new Error('Parity workload missing from an earlier trial.');
		values.push(run.avg);
	}
}
const comparisons = [...rows].map(([name, row]) => compare(name, row.utils, row.hono));
if (comparisons.length === 0) throw new Error('No parity measurements to compare.');
await Deno.writeTextFile(
	`${output}/comparison.json`,
	`${
		JSON.stringify(
			{
				method:
					'Six fresh processes; alternating registration order; paired log mean-time ratios with 95% t intervals, df=5.',
				limits:
					'Approximate independent log-normal trial model, shared capped host. CI containing one is inconclusive, not equivalence. No timing gate.',
				comparisons,
			},
			null,
			2,
		)
	}\n`,
);
console.log(`Saved paired uncertainty in ${output}/comparison.json.`);

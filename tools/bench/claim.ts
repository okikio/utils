/**
 * Compare PostgreSQL workflow claim throughput between checkouts without adding a database requirement to ordinary
 * CI. Each sample is a fresh Node process that runs `bench/claim.bench.ts` once. Samples alternate between the
 * selected checkouts so a slow moment on the machine does not land on one side only.
 *
 * Output: one raw JSON report per sample, `report.json` with the summary, and `report.md`, a table a person can
 * paste into a pull request. There is no timing gate: a sample fails only when its claims are wrong.
 * @module
 */
import { cpus, release } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import type { ClaimBenchmarkReportType } from '../../bench/claim.bench.ts';
import { claimOutput } from '#tools/bench/output.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const { values, positionals } = parseArgs({
	args: Deno.args,
	allowPositionals: true,
	strict: true,
	options: {
		// Repeat to compare checkouts. The first is labelled "candidate" unless --label names it.
		'source-root': { type: 'string', multiple: true, default: [root] },
		label: { type: 'string', multiple: true, default: [] },
		jobs: { type: 'string', default: '400' },
		hosts: { type: 'string', default: '1,8' },
		topology: { type: 'string', default: 'flat,shared,split' },
		samples: { type: 'string', default: '3' },
		// Jobs per call: 1 measures take(); above 1 uses takeBatch() where the checkout has it.
		batch: { type: 'string', default: '1' },
		help: { type: 'boolean' },
	},
});
if (values.help) {
	console.log(
		'Usage: mise run bench:claim -- <fresh-output-directory> [--source-root=PATH --label=NAME]... [--jobs=400] [--hosts=1,8] [--topology=flat,shared,split] [--samples=3] [--batch=1]',
	);
	console.log('Requires explicit UTILS_TEST_DATABASE_URL for a disposable PostgreSQL database.');
	Deno.exit(0);
}
if (positionals.length !== 1) throw new TypeError('Select exactly one fresh benchmark output directory.');
const jobs = count(values.jobs!, 'jobs', 10_000);
const samples = count(values.samples!, 'samples', 20);
const batch = count(values.batch!, 'batch', 64);
const hostCounts = values.hosts!.split(',').map((value) => count(value, 'hosts', Math.min(jobs, 64)));
const topologies = values.topology!.split(',');
if (topologies.some((value) => !['flat', 'shared', 'split'].includes(value))) {
	throw new TypeError('Topology must be flat, shared or split.');
}
const sources = await Promise.all(values['source-root']!.map((path) => Deno.realPath(path)));
const labels = sources.map((_, index) => values.label![index] ?? (index === 0 ? 'candidate' : `source-${index}`));
const databaseUrl = Deno.env.get('UTILS_TEST_DATABASE_URL');
try {
	const url = new URL(databaseUrl ?? '');
	if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.pathname.length < 2) throw new Error();
} catch {
	throw new TypeError('UTILS_TEST_DATABASE_URL must explicitly select a disposable PostgreSQL database.');
}
const executable = Deno.env.get('UTILS_BENCH_NODE') ?? 'node';
const output = resolve(positionals[0]!);
await claimOutput(output);
// Two checkouts can have different workflow schema revisions, and a store refuses a database that a newer checkout
// migrated. Each checkout gets its own database next to the selected one.
const databases = await Promise.all(sources.map((_, index) => database(index)));

type CellType = {
	label: string;
	hosts: number;
	topology: string;
	sample: number;
	status: 'pass' | 'fail';
	claimsPerSecond?: number;
	latencyMilliseconds?: { p50: number; p95: number; p99: number };
	error?: string;
};
const cells: CellType[] = [];
const metadata = {
	createdAt: new Date().toISOString(),
	question: 'How many workflow jobs per second can concurrent hosts claim, and how long does one take() wait?',
	method:
		'Fresh Node process per sample; jobs admitted and hosts registered before timing; each host calls take() until empty; every claim verified unique. Checkouts alternate per sample.',
	configuration: { jobs, samples, hosts: hostCounts, topologies, batch },
	sources: sources.map((path, index) => ({ label: labels[index], path })),
	platform: { ...Deno.build, release: release(), cpu: cpus()[0]?.model, logicalCpus: cpus().length },
	cells,
};

for (const topology of topologies) {
	for (const hosts of hostCounts) {
		for (let sample = 0; sample < samples; sample += 1) {
			// Alternate which checkout goes first in each sample.
			const order = sources.map((_, index) => index);
			if (sample % 2 === 1) order.reverse();
			for (const index of order) {
				const namespace = `utils-bench-claim-${crypto.randomUUID()}`;
				const name = `${labels[index]}-${topology}-${hosts}-${sample}`;
				const result = await new Deno.Command(executable, {
					args: [
						resolve(root, 'bench/claim.bench.ts'),
						sources[index]!,
						String(jobs),
						String(hosts),
						topology,
						namespace,
						String(batch),
					],
					env: { UTILS_TEST_DATABASE_URL: databases[index]!, NO_COLOR: '1' },
					stdout: 'piped',
					stderr: 'piped',
				}).output();
				const text = new TextDecoder().decode(result.stdout);
				await Deno.writeTextFile(`${output}/${name}.json`, text);
				await Deno.writeFile(`${output}/${name}.stderr`, result.stderr);
				const cell: CellType = { label: labels[index]!, hosts, topology, sample, status: 'fail' };
				try {
					const report = JSON.parse(text) as ClaimBenchmarkReportType;
					if (!result.success || report.status !== 'pass' || report.claimed !== jobs) {
						throw new Error(report.errors?.[0]?.message ?? 'Claim sample failed.');
					}
					const claims = report.latencies.filter((entry) => entry.claimed).map((entry) => entry.milliseconds)
						.sort((a, b) => a - b);
					cell.claimsPerSecond = jobs * 1000 / report.wallMilliseconds!;
					cell.latencyMilliseconds = {
						p50: quantile(claims, 0.5),
						p95: quantile(claims, 0.95),
						p99: quantile(claims, 0.99),
					};
					cell.status = 'pass';
				} catch (error) {
					cell.error = error instanceof Error ? error.message : String(error);
				}
				cells.push(cell);
				await Deno.writeTextFile(`${output}/report.json`, JSON.stringify(metadata, null, '\t') + '\n');
			}
		}
	}
}
await Deno.writeTextFile(`${output}/report.md`, table());
console.log(table());
if (cells.some((cell) => cell.status === 'fail')) {
	throw new Error(`Some claim samples failed. Raw reports are in ${output}.`);
}

/** One row per checkout, topology and host count; the median of the samples. */
function table(): string {
	const lines = [
		`Claims of ${jobs} jobs, ${
			batch === 1 ? 'one take() per call' : `up to ${batch} per takeBatch() call`
		}, median of ${samples} fresh processes per row. Latency is per call.`,
		'',
		'| Source | Topology | Hosts | Passed | Claims/s | take() p50 ms | p95 ms | p99 ms |',
		'| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |',
	];
	for (const topology of topologies) {
		for (const hosts of hostCounts) {
			for (const label of labels) {
				const passed = cells.filter((cell) =>
					cell.label === label && cell.topology === topology && cell.hosts === hosts && cell.status === 'pass'
				);
				// A failed process can be the slowest one. Its peers cannot stand in for the full sample.
				const row = `| ${label} | ${topology} | ${hosts} | ${passed.length}/${samples} |`;
				if (passed.length !== samples) {
					lines.push(`${row} failed | | | |`);
					continue;
				}
				const median = (pick: (cell: CellType) => number) =>
					quantile(passed.map(pick).sort((a, b) => a - b), 0.5).toFixed(1);
				lines.push(
					`${row} ${median((cell) => cell.claimsPerSecond!)} | ${median((cell) => cell.latencyMilliseconds!.p50)} | ${
						median((cell) => cell.latencyMilliseconds!.p95)
					} | ${median((cell) => cell.latencyMilliseconds!.p99)} |`,
				);
			}
		}
	}
	return lines.join('\n') + '\n';
}

function count(value: string, label: string, maximum: number): number {
	const parsed = Number(value);
	if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) {
		throw new TypeError(`${label} must be an integer from 1 to ${maximum}.`);
	}
	return parsed;
}

function quantile(sorted: number[], probability: number): number {
	if (sorted.length === 0) return Number.NaN;
	return sorted[Math.min(sorted.length - 1, Math.ceil(probability * sorted.length) - 1)]!;
}

/**
 * The database URL for checkout `index`. A single checkout uses the selected database. With several, each one uses
 * `<selected>_<index>` on the same server, created when missing, so their schema revisions never meet.
 */
async function database(index: number): Promise<string> {
	if (sources.length === 1) return databaseUrl!;
	const url = new URL(databaseUrl!);
	const name = `${decodeURIComponent(url.pathname.slice(1))}_${index}`;
	if (!/^[a-z_][a-z0-9_]{0,62}$/.test(name)) throw new TypeError(`Cannot derive a database name from ${name}.`);
	// The bench already runs on Node with the `postgres` client, so use the same client to create the database.
	const script = [
		"import postgres from 'postgres';",
		'const sql = postgres(process.env.URL, { max: 1, onnotice() {} });',
		'const [row] = await sql`select 1 from pg_database where datname = ${process.env.NAME}`;',
		'if (!row) await sql.unsafe(`create database "${process.env.NAME}"`);',
		'await sql.end({ timeout: 5 });',
	].join('\n');
	const result = await new Deno.Command(executable, {
		args: ['--input-type=module', '--eval', script],
		cwd: root,
		env: { URL: databaseUrl!, NAME: name },
		stderr: 'piped',
	}).output();
	if (!result.success) {
		throw new Error(`Could not create database ${name}: ${new TextDecoder().decode(result.stderr)}`);
	}
	url.pathname = `/${name}`;
	return url.href;
}

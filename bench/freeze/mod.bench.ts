// @benchmark runner=freeze
/**
 * Measure targeted freeze costs while preserving each source function's other work.
 *
 * Each sample retains the last 1,024 produced values and reads a checksum. The
 * objects therefore escape their factory. A read-only case constructs its input
 * before timing. Plain variants intentionally weaken mutation guarantees; equal
 * successful output does not make those variants safe replacements.
 *
 * From the repository root, prepare with `mise run bench:freeze:prepare`.
 * Collect Node samples with `mise run bench:freeze:run -- --seed 101`.
 * See this folder's README for Deno/Bun commands and explicit output filenames.
 * Use --validate-only to check existing oracles without warmups or timed batches.
 */
import { writeFileSync } from 'node:fs';
import { arch, cpus, platform, release } from 'node:os';
import { resolve } from 'node:path';
import { provenance, retained, type Sample, validate, type Variant, verifyInputs, workloads } from './workloads.ts';

/** Sum across measured calls prevents silently dropping the returned checksums. */
let consumed = 0;

/** Read simple CLI flags without runtime-specific argument parsing dependencies. */
function option(name: string, fallback: string): string {
	const index = process.argv.indexOf(name);
	return index < 0 ? fallback : process.argv[index + 1] ?? fallback;
}
/** Reproducible order avoids always giving the second variant a warmed-up process. */
function random(seed: number): () => number {
	let value = seed >>> 0;
	return () => {
		value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
		return value / 4294967296;
	};
}
/** Time only workload execution, consuming the checksum after the interval ends. */
function measure(
	work: (iterations: number) => number,
	iterations: number,
): { milliseconds: number; checksum: number } {
	const start = performance.now(),
		checksum = work(iterations),
		milliseconds = performance.now() - start;
	consumed = (consumed + checksum) % Number.MAX_SAFE_INTEGER;
	if (!Number.isFinite(checksum)) {
		throw new Error('Non-finite correctness checksum.');
	}
	return { milliseconds, checksum };
}
/** Choose one shared count for each pair, targeting at least 25 ms in the faster variant. */
function calibrate(
	frozen: (n: number) => number,
	plain: (n: number) => number,
): number {
	let count = 1024;
	for (let i = 0; i < 24; i++) {
		const a = measure(frozen, count).milliseconds,
			b = measure(plain, count).milliseconds;
		if (Math.min(a, b) >= 25 || count >= 16_777_216) return count;
		count *= 2;
	}
	return count;
}

/** Every output file contains raw paired samples plus enough environment data to interpret them. */
const seed = Number(option('--seed', '101')),
	pairs = Number(option('--pairs', '12'));
if (
	!Number.isSafeInteger(seed) || !Number.isSafeInteger(pairs) || pairs < 6 ||
	pairs > 100
) {
	throw new Error(
		'Seed and pairs must be finite integers; pairs must be 6 through 100.',
	);
}
const rng = random(seed), samples: Sample[] = [], validation = validate();
// A relocated checkpoint can verify imports and mutation contracts without rerunning performance measurements.
if (process.argv.includes('--validate-only')) {
	console.log(
		JSON.stringify({ mode: 'validate-only', passed: true, timedSamples: samples.length, provenance, validation }),
	);
	process.exit(0);
}
const startTime = new Date().toISOString();
for (const workload of workloads) {
	const frozen = workload.build('frozen'), plain = workload.build('plain');
	const iterations = calibrate(frozen, plain);
	// Separate warmup from retained samples and warm both variants equally.
	for (let i = 0; i < 4; i++) {
		measure(i % 2 ? plain : frozen, iterations);
		measure(i % 2 ? frozen : plain, iterations);
	}
	for (let pair = 0; pair < pairs; pair++) {
		const order: readonly Variant[] = rng() < 0.5 ? ['frozen', 'plain'] : ['plain', 'frozen'];
		let pairedChecksum: number | undefined;
		for (let index = 0; index < order.length; index++) {
			const variant = order[index]!,
				measurement = measure(
					variant === 'frozen' ? frozen : plain,
					iterations,
				);
			if (
				pairedChecksum !== undefined && pairedChecksum !== measurement.checksum
			) throw new Error(`Paired checksum mismatch in ${workload.name}.`);
			pairedChecksum = measurement.checksum;
			samples.push({
				workload: workload.name,
				variant,
				pair,
				order: index,
				iterations,
				...measurement,
				nanosecondsPerOperation: measurement.milliseconds * 1e6 / iterations,
				operationsPerSecond: iterations / measurement.milliseconds * 1000,
			});
		}
	}
}
const output = resolve(
	option('--output', resolve(import.meta.dirname, '../../.tmp/artifacts/bench/freeze/freeze-samples.json')),
);
const runtimeGlobals = globalThis as typeof globalThis & {
	Deno?: { version: { deno: string; v8: string; typescript: string } };
	Bun?: { version: string };
};
const report = {
	schemaVersion: 2,
	provenance,
	question: 'What changes when only the inspected module Object.freeze calls are removed?',
	startTime,
	endTime: new Date().toISOString(),
	seed,
	pairs,
	environment: {
		processId: process.pid,
		arguments: process.argv.slice(2),
		node: process.version,
		versions: process.versions,
		deno: runtimeGlobals.Deno?.version,
		bun: runtimeGlobals.Bun?.version,
		platform: platform(),
		architecture: arch(),
		kernel: release(),
		cpuModel: cpus()[0]?.model,
		logicalCpus: cpus().length,
		execArgv: process.execArgv,
	},
	treatment:
		'AST-generated source copies: Object.freeze(expression) becomes expression in the plain variant; original source stays unchanged. ProgressEffect is omitted from both progress copies to avoid unused effect initialization.',
	scope:
		'Warm synchronous batches; read-only source variants; no I/O, scheduler, durable storage, memory-byte accounting, or production service tail-latency claims.',
	workloads: workloads.map(({ build: _, ...description }) => description),
	validation,
	samples,
	consumed,
	retainedCollections: retained.length,
};
verifyInputs();
writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(
	JSON.stringify({
		output,
		runtime: runtimeGlobals.Deno?.version.deno ?? runtimeGlobals.Bun?.version ??
			process.version,
		samples: samples.length,
		workloads: workloads.length,
		consumed,
	}),
);

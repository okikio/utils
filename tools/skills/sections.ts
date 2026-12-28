/** Assign descriptive filenames to public imports and the topics within them. @module */
import { topics } from './topics.ts';

/** Short entry points need a subject even when their import path has no subpath. */
const introductions: Readonly<Record<string, string>> = {
	authz: 'Permissions, roles and entitlements',
	capability: 'Resources, requirements and effects',
	dispose: 'Disposal stacks and cleanup',
	format: 'CSV and sitemap parsers',
	hash: 'Digests and content IDs',
	hono: 'Routes, Fetch and error handling',
	http: 'Requests, responses and webhooks',
	pool: 'Leases and acquisition limits',
	result: 'Handling success and failure',
	runtime: 'Runtime host contract',
	scheduler: 'Queues, capacity and concurrency',
	server: 'Endpoints, services and gateways',
	storage: 'Queues and execution stores',
	streams: 'Reading, batching and observing streams',
	task: 'Task lifecycle and progress',
	telemetry: 'Reporters, events and context fields',
	worker: 'Threads, processes and protocols',
};

/** Shared entry points expose a subset of the same declarations. Empty topics are omitted. */
const shared: Readonly<Record<string, string>> = {
	'activity/types': 'activity',
	'authz/permission/types': 'authz/permission',
	'capability/aggregation/types': 'capability/aggregation',
	'capability/effect/types': 'capability/effect',
	'capability/resource/session': 'capability/resource',
	'capability/resource/types': 'capability/resource',
	'collection/catalog': 'collection',
	'context/types': 'context',
	'env/standard': 'env',
	'env/zod': 'env',
	'env/valibot': 'env',
	'http/response/types': 'http/response',
	'input/types': 'input',
	'query/types': 'query',
	'server/endpoint/types': 'server/endpoint',
	'server/gateway/types': 'server/gateway',
	'server/middleware/types': 'server/middleware',
	'server/service/types': 'server/service',
	'sql/postgres': 'sql',
	'worker/thread/types': 'worker/thread',
	'workflow/types': 'workflow',
	'workflow/dispatch': 'workflow',
	'workflow/execution': 'workflow',
};

/** Some modules declare several related sets of types in a single file. */
function subject(file: string, name: string): string {
	switch (file) {
		case 'response/types':
			if (/Pagination|PageWindow/u.test(name)) return file + '/pagination';
			return file + (/Body|Chunk|Envelope|Schema|Input$|Output$/u.test(name) ? '/bodies' : '/results');
		case 'endpoint/types':
			if (/Group|Composition/u.test(name)) return file + '/groups';
			return file + (/EndpointInput|EndpointWireInputs|Validation|Schema/u.test(name) ? '/inputs' : '/operations');
		case 'gateway/types':
			if (/Compiled?|Manifest|Validation|Artifact/u.test(name)) return file + '/routes';
			return file + (/Request|Runtime|Headers|CreateGateway/u.test(name) ? '/requests' : '/policies');
		default:
			return file;
	}
}

/** Name the contracts behind a /types import even when it fits on one page. */
const contracts: Readonly<Record<string, string>> = {
	'authz/entitlement': 'Entitlement decisions and checks',
	'authz/role': 'Role catalogs and selections',
	authz: 'Catalogs, requirements and telemetry',
	'capability/attribute': 'Attribute inputs and values',
	'capability/effect/meter': 'Meter definitions and measurements',
	'capability/requirement': 'Requirements and resource paths',
	'capability/resilience': 'Timeouts, retries and limits',
	'collection/catalog': 'Catalog entries and selections',
	'collection/record': 'Record entries',
	dispose: 'Joined disposers',
	duration: 'Duration units and rounding',
	env: 'Environment fields and inference',
	'format/csv': 'CSV rows and diagnostics',
	format: 'Validation and cleanup',
	'http/problem': 'Problem definitions and retry policies',
	'http/request': 'Parsing limits and wire values',
	http: 'Catalogs and readers',
	pool: 'Leases, pool options and instrumentation',
	'result/failure': 'Failure definitions and occurrences',
	'result/fault': 'Fault values and options',
	result: 'Success and failure values',
	'runtime/deno': 'Permission grants and adapters',
	'scheduler/capacity': 'Capacity constraints and admission limits',
	'scheduler/fair': 'Fairness policies and leases',
	'scheduler/queue': 'Queue claims, retries and statistics',
	scheduler: 'Results, validation and observations',
	'schema/codec': 'Encoding and decoding objects',
	schema: 'Schema inputs, outputs and validation',
	'server/http': 'HTTP routes and middleware',
	streams: 'Batch and line limits',
	'worker/process/channel': 'Process messages and calls',
	'worker/process': 'Process launch and shutdown',
	'worker/stream': 'Stream ports and limits',
	worker: 'Codecs, context and instrumentation',
};

const spellings: Readonly<Record<string, string>> = {
	base64: 'Base64',
	blake: 'BLAKE',
	bun: 'Bun',
	css: 'CSS',
	csv: 'CSV',
	deno: 'Deno',
	drizzle: 'Drizzle',
	fifo: 'FIFO',
	fsb: 'FSB',
	hex: 'hexadecimal',
	hmac: 'HMAC',
	http: 'HTTP',
	id: 'ID',
	json: 'JSON',
	kysely: 'Kysely',
	logtape: 'LogTape',
	mac: 'MAC',
	node: 'Node.js',
	openapi: 'OpenAPI',
	otel: 'OpenTelemetry',
	pg: 'pg',
	postgres: 'PostgreSQL',
	postgresjs: 'Postgres.js',
	sha2: 'SHA-2',
	sha3: 'SHA-3',
	temporal: 'Temporal',
	url: 'URL',
	uuid: 'UUID',
	valibot: 'Valibot',
	wasm: 'WebAssembly',
	zod: 'Zod',
};

/** Keep a short, descriptive subpath as the name for a single page. */
function subpath(entry: string): string {
	const words = entry.split('/').slice(1).flatMap((part) => part.split('-'));
	return words.map((word, index) => spellings[word] ?? (index === 0 ? word[0]!.toUpperCase() + word.slice(1) : word))
		.join(' ');
}

/** Keep filenames stable across symbol insertions. Never create an anonymous overflow page. */
export function sections<T extends { name: string }>(entry: string, items: readonly T[], origin: (item: T) => string) {
	const rules = topics[shared[entry] ?? entry];
	const stem = entry.split('/').slice(1).join('/');
	if (!rules) {
		const title = entry.endsWith('/types') ? contracts[entry.slice(0, -6)] : introductions[entry];
		const label = title ?? subpath(entry);
		if (!label || items.length > 32) {
			throw new Error('Name the reference topics for ' + entry + ' in tools/skills/topics.ts');
		}
		return [{ slug: stem || 'overview', title: label, items }];
	}
	const groups = Object.entries(rules).map(([title, { slug, sources }]) => ({
		title,
		slug: [stem, slug].filter(Boolean).join('/'),
		sources,
		items: [] as T[],
	}));
	const paths = groups.flatMap((group) => group.sources.map((source) => ({ source, group }))).sort((a, b) =>
		b.source.length - a.source.length
	);
	for (const item of items) {
		const file = subject(origin(item), item.name);
		const match = paths.find(({ source }) => file === source || file.startsWith(source + '/'));
		if (!match) throw new Error('Assign ' + file + ' to a topic for ' + entry + ' in tools/skills/topics.ts');
		match.group.items.push(item);
	}
	return groups.filter((group) => group.items.length);
}

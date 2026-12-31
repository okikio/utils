/** Editorial names for the concepts behind public imports. @module */

/** A title owns one or more declaration sources, relative to the package. @ names refer to other packages. */
type Topics = Readonly<Record<string, ReturnType<typeof page>>>;

/** A short file stem stays independent of wording changes in the reader-facing title. */
function page(slug: string, ...sources: string[]) {
	return { slug, sources };
}

/** Several entry points expose the same contracts. Use the same language wherever readers find them. */
const validation = {
	'Schema validation and codecs': page('codecs', '@schema'),
	'Catalogs and records': page('catalogs', '@collection'),
};
const resources = {
	'Resource providers and sessions': page('resources', '@capability/resource'),
	'Resilience policies': page('resilience', '@capability/resilience'),
	'Effects and requirements': page('effects', '@capability'),
};
const execution = {
	'Workflow definitions and placement': page('placement', '@workflow/types/definition', '@workflow/placement'),
	'Execution state and controls': page('controls', '@workflow/execution', '@workflow/identity'),
	'Workflow jobs and persistence': page('jobs', '@workflow'),
};
const workers = {
	'Worker threads and messages': page('threads', '@worker/thread'),
	'Processes and channels': page('processes', '@worker', 'process', 'transport'),
};
const inputs = {
	'Devices and input sources': page(
		'devices',
		'commands',
		'keys',
		'pointer',
		'gestures',
		'text',
		'forms',
		'files',
		'clipboard',
		'gamepad',
		'feedback',
	),
	'Input targets and feedback cues': page('feedback', 'types', 'targets', 'cues', '@context', '@duration'),
	...validation,
};
const contracts = {
	'Contract definitions and profiles': page(
		'profiles',
		'contract/define',
		'contract/profile',
		'contract/types',
		'marks',
	),
	'Bundles and fingerprints': page('bundles', 'contract/canonical', 'contract/bundle'),
	'Derivation and compatibility checks': page('compatibility', 'contract/derive', 'contract/fixtures', 'contract/diff'),
	'Validation rules': page('rules', 'contract/rules'),
};
const queries = {
	'Fields and filters': page('filters', 'fields', 'filters', '@schema', '@duration'),
	'Conditions and expressions': page('conditions', 'expression'),
	'Comparison operators': page('comparisons', 'operators'),
	'Sort order and pagination': page('sorting', 'sort', 'pagination', 'cursor'),
	'Record selection': page('selection', 'selection'),
	'Query definitions and adapters': page('adapters', 'definition', 'description', 'authoring'),
	'Parsing and validation': page('validation', 'parse', 'validation', 'normalize', 'url'),
};
const sql = {
	'Dialects and SQL fragments': page('fragments', 'dialect', 'type', 'fragment', 'postgres/dialect', 'postgres/types'),
	'Expressions and operands': page('operands', 'expression'),
	'Conditions and functions': page('functions', 'logic', 'functions', 'postgres/functions'),
	'Tables and constraints': page('tables', 'table'),
	'Statements and compilation': page('compile', 'statement'),
	'Execution and row decoding': page('decoding', 'run', 'verify'),
	'Schema changes and transactions': page('migrations', 'postgres/ddl', 'postgres/trigger'),
	'PostgreSQL reads and writes': page('queries', 'postgres'),
};
const workflows = {
	'Definitions and placement': page('placement', 'types/definition', 'placement'),
	'Commands and completion': page('commands', 'types/commands'),
	'Programs and parallel operations': page('parallel', 'types/instructions'),
	'Activity dispatch and leases': page('leases', 'types/dispatch', 'dispatch', 'affinity'),
	'History and replay': page('recording', 'types/history'),
	'Schedulers and executors': page('executors', 'types', 'executor-core', 'engines', 'jobs'),
	'Clients and serving': page('serving', 'client', 'serve', 'serving'),
	'Saved state and execution policies': page('state', 'execution', 'identity', 'policies'),
	'Persistence and continuation': page('continuation', 'persistence'),
	'Steps and event waits': page('steps', 'step', 'instructions', 'trigger', 'events'),
	'Outcomes and errors': page('errors', 'outcomes', 'errors'),
	'Defining and running workflows': page(
		'running',
		'mod',
		'interpreter',
		'describe',
		'operation-identity',
		'context',
		'partition',
	),
	...resources,
	...validation,
	'Permissions and context': page('access', '@authz', '@context'),
	'Environment settings': page('environment', '@env'),
	'Failures and telemetry': page('failures', '@result', '@telemetry'),
};

/**
 * Group large imports by what callers use together. A specific source wins over its parent.
 * A new export in an existing source stays with its peers even when its alphabetical position changes.
 */
export const topics: Readonly<Record<string, Topics>> = {
	activity: {
		'Definition and invocation': page('invoke', 'mod', 'errors'),
		'Activity contracts': page('contracts', 'types'),
		...workers,
		...execution,
		...resources,
		...validation,
		'Permissions and context': page('access', '@authz', '@context', '@pool'),
		'Environment settings': page('environment', '@env'),
		'Results and telemetry': page('telemetry', '@result', '@telemetry'),
	},
	'authz/entitlement': {
		'Entitlement definitions': page('define', 'entitlement/definition'),
		'Checking entitlements': page('checks', 'entitlement/types', 'entitlement'),
		'Decisions and catalogs': page('decisions', 'decisions', '@collection', '@context', '@capability'),
	},
	'authz/permission': {
		'Permission definitions': page('define', 'permission/definition'),
		'Checks and errors': page('errors', 'permission/errors', 'permission'),
		'Expressions and targets': page('targets', 'permission/types'),
		'Decisions and requirements': page('permissions', 'decisions', '@collection', '@context', '@capability'),
	},
	'capability/aggregation': {
		'Measures and quantities': page('quantities', 'aggregation/measure', 'aggregation/quantity'),
		'Reducers and evaluation': page(
			'reducers',
			'aggregation/reduce',
			'aggregation/evaluate',
			'aggregation/definition',
			'aggregation/types',
		),
		'Time windows and sequences': page('windows', 'aggregation/window', 'aggregation/sequence', '@duration'),
		'Record selection': page('selection', '@query/selection'),
		'Query fields and predicates': page('predicates', '@query'),
	},
	'capability/effect': {
		'Emitting and observing effects': page('emit', 'effect/core', 'effect/observe', 'effect/outbox', 'effect/errors'),
		'Definitions and handlers': page('handlers', 'effect/types'),
		'Context and event data': page('events', '@schema', '@context', '@collection', '@telemetry', '@scheduler'),
	},
	'capability/effect/export': {
		'Exporting effect definitions': page('export', 'effect/export', '@collection'),
		...Object.fromEntries(
			Object.entries(contracts).map((
				[title, { slug, sources }],
			) => [title, { slug, sources: sources.map((path) => '@schema/' + path) }]),
		),
	},
	'capability/effect/meter': {
		'Meter definitions and readings': page('readings', 'effect/meter'),
		'Measurement schemas and units': page(
			'units',
			'effect/meter/schema',
			'effect/meter/types',
			'effect/meter/value',
			'effect/meter/attributes',
		),
	},
	'capability/requirement': {
		'Declaring and checking requirements': page('check', 'requirement/definition', 'requirement'),
		'Requirements and interpreters': page('interpreters', 'requirement/types'),
	},
	'capability/resilience': {
		'Attempts and polling': page('attempts', 'resilience/attempt', 'resilience/poll', 'resilience'),
		'Policy options': page('options', 'resilience/policy', 'resilience/types'),
	},
	'capability/resource': {
		'Opening and inspecting resources': page(
			'open',
			'resource/open',
			'resource/inspect',
			'resource/errors',
			'resource/dependencies',
			'resource',
		),
		'Providers and dependencies': page('providers', 'resource/types'),
		'Session ownership': page('ownership', 'resource/session/owner', 'resource/session/open', 'resource/session/store'),
		'Session schemas': page('schemas', 'resource/session/schema'),
		'Configuration and context': page('config', '@env', '@context', '@schema', '@collection'),
	},
	'capability/types': {
		...validation,
		'Scheduling capacity': page('capacity', '@scheduler'),
		'Environment settings': page('environment', '@env'),
		'Context and reporting': page('reporting', '@context', '@telemetry', '@result'),
	},
	collection: {
		'Lookup and entries': page('lookup', 'catalog/entries', 'catalog', 'record'),
		'Entry types and selections': page('entries', 'catalog/types'),
	},
	context: {
		'Creating and closing contexts': page('lifetime', 'core', 'types'),
		'Clocks and cancellation': page('cancellation', 'clock', 'delay', 'signal', 'waiting', '@dispose'),
		'State and snapshots': page('snapshots', 'state', 'events', 'snapshot', '@collection', '@telemetry'),
		'Schema validation': page('validation', '@schema'),
	},
	duration: {
		'Time units and constructors': page('constructors', 'units'),
		'Conversion and instants': page('instants', 'conversion', 'instant', 'types'),
	},
	env: {
		'Sources and variable definitions': page(
			'variables',
			'source',
			'definition',
			'group',
			'value',
			'projection',
			'error',
			'valibot',
			'zod',
		),
		'Configuration contracts': page('contracts', 'types'),
	},
	'hash/types': {
		'WebAssembly engines and algorithms': page('engines', 'wasm', 'blake'),
		'Worker execution and telemetry': page('workers', '@context', '@worker', '@telemetry', '@schema'),
	},
	'hono/types': {
		'Routes and HTTP responses': page('routes', 'external', '@server', '@http'),
		'Request context and telemetry': page('telemetry', '@capability', '@context', '@telemetry'),
		'Environment settings': page('environment', '@env'),
		...validation,
	},
	'http/problem': {
		'Creating problem documents': page('documents', 'problem/document', 'problem'),
		'Problem contracts': page('contracts', 'problem/types'),
	},
	'http/request': {
		'Body parsing and size limits': page(
			'parsing',
			'request/body',
			'request/content',
			'request/length',
			'request/limits',
			'request/memo',
		),
		'Headers and credentials': page(
			'credentials',
			'request/authorization',
			'request/cookies',
			'request/credentials',
			'request/forwarded',
			'request/headers',
		),
		'Query and route parameters': page('parameters', 'request/parameters', 'request/query'),
		'Tracing and diagnostics': page('tracing', 'request/trace', 'request/issues'),
		'Request contracts': page('contracts', 'request/types'),
	},
	'http/response': {
		'Response definitions': page('define', 'response/definition'),
		'Bodies and streaming': page(
			'streams',
			'response/body',
			'response/plain',
			'response/jsonl',
			'response/completion',
			'response/discard',
			'@streams',
		),
		'Headers and preconditions': page(
			'preconditions',
			'response/headers',
			'response/preconditions',
			'response/filename',
			'response/http',
		),
		'Status codes': page('codes', 'response/status'),
		'Results and pagination': page('pagination', 'response/result', 'response/pagination'),
		'Page windows and links': page('links', 'response/types/pagination'),
		'Body and envelope types': page('envelopes', 'response/types/bodies'),
		'Response status and results': page('results', 'response/types/results'),
		...validation,
	},
	input: inputs,
	'input/feedback': {
		'Audio and feedback cues': page('cues', 'audio', 'cues'),
		'Feedback playback': page('playback', 'feedback-core'),
	},
	query: queries,
	'query/selection': {
		'Building and evaluating selections': page('evaluate', 'selection', 'definition', 'expression'),
		'Selection contracts': page('contracts', 'selection/types'),
	},
	'runtime/types': {
		...workers,
		'Context and diagnostics': page('diagnostics', '@context', '@telemetry', '@result', '@schema'),
	},
	'scheduler/capacity': {
		'Admission and capacity limits': page('admission', 'capacity/admission', 'capacity/standard'),
		'Capacity contracts': page('constraints', 'capacity/types'),
	},
	'scheduler/fair': {
		'Cost and scheduling trees': page('costs', 'fair/tree', 'fair/cost', 'fair'),
		'Scheduling scopes': page('scopes', 'fair/scope'),
		'Fairness contracts': page('policies', 'fair/types'),
	},
	'scheduler/queue': {
		'Queue operations and errors': page(
			'operations',
			'queue',
			'queue/fifo',
			'queue/errors',
			'@context',
			'@result',
			'@telemetry',
		),
		'Jobs and claims': page('claims', 'queue/types'),
	},
	schema: {
		'Parsing and validation': page('validation', 'validation', 'inspect'),
		'Schema inputs and outputs': page('values', 'types', 'external', '@collection'),
		'Objects and collections': page('objects', 'author', 'collections', 'wrappers'),
		'Scalar values and coercion': page('scalars', 'scalars'),
		'Object fields and policies': page('fields', 'shapes'),
	},
	'schema/codec': {
		'Reading and writing values': page('read-write', 'codec', 'codec/composites'),
		'Encoded and application types': page('values', 'codec/types', 'external'),
	},
	'schema/contract': contracts,
	'server/endpoint': {
		'Definitions and composition': page(
			'definitions',
			'endpoint/definition',
			'endpoint/composition',
			'endpoint/construction',
			'endpoint/path',
		),
		'Request handlers': page('handlers', 'endpoint/handler', 'endpoint/handlers'),
		'Documentation and OpenAPI': page('documentation', 'endpoint/openapi', 'endpoint/document'),
		'Input slots and validation': page('inputs', 'endpoint/types/inputs'),
		'Groups and composition': page('groups', 'endpoint/types/groups'),
		'Operation and resource types': page('operations', 'endpoint/types/operations'),
		'Request context and dependencies': page('dependencies', '@collection', '@context', '@capability', '@http'),
	},
	'server/gateway': {
		'Compiling and running gateways': page(
			'compile',
			'gateway/definition',
			'gateway/compile',
			'gateway/runtime',
			'gateway/problems',
		),
		'Artifacts and OpenAPI': page('artifacts', 'gateway/artifact', 'gateway/openapi'),
		'Origins and policies': page('origins', 'gateway/types/policies'),
		'Compiled routes and validation': page('routes', 'gateway/types/routes'),
		'Preparing requests at runtime': page('prepare', 'gateway/types/requests'),
		'HTTP and telemetry': page('telemetry', '@telemetry', '@http', '@collection'),
	},
	'server/http': {
		'Routing and paths': page('routing', 'http/app', 'http/path', 'http/router'),
		'Headers and access control': page('access', 'http/headers', 'http/access', 'http/cors', 'http/correlation'),
		'Request and response handling': page(
			'requests',
			'http/request',
			'http/response',
			'http/json',
			'http/errors',
			'http/health',
			'http/timing',
		),
		'Handler contracts': page('handlers', 'http/types'),
	},
	'server/middleware': {
		'Middleware and validation': page('validate', 'middleware', 'middleware/validation'),
		'Middleware contracts': page('contracts', 'middleware/types'),
		'Request context and dependencies': page('dependencies', '@http', '@capability', '@collection', '@context'),
	},
	'server/service': {
		'Definition and routing': page(
			'routing',
			'service/definition',
			'service/route',
			'endpoint/path',
			'service/openapi',
		),
		'Compilation and lifecycle': page(
			'lifecycle',
			'service',
			'service/compile',
			'service/implementation',
			'service/runtime',
			'service/resources',
			'service/resilience',
		),
		'Service contracts': page('services', 'service/types'),
		'Request contracts': page('contracts', 'service/request-types'),
		'Context and telemetry': page('telemetry', '@context', '@telemetry', '@env', '@collection', '@workflow', '@http'),
		...resources,
	},
	'server/types': {
		'HTTP clients and responses': page('clients', '@http', 'client'),
		...resources,
		...validation,
		'Environment settings': page('environment', '@env'),
		'Workflow and request context': page('context', '@workflow', '@context', '@telemetry', '@result'),
	},
	sql,
	'sql/types': {
		'SQL fragments and statements': page(
			'fragments',
			'dialect',
			'fragment',
			'expression',
			'logic',
			'statement',
			'table',
		),
		'PostgreSQL queries and adapters': page('adapters', 'postgres'),
	},
	'storage/outbox/postgres': {
		'Outbox records and delivery': page('delivery', 'outbox/postgres', 'outbox/schema'),
		'Retry and retirement policies': page('retry', 'outbox/errors', 'outbox/policy', 'outbox/retire', '@sql'),
	},
	'storage/types': {
		...execution,
		...resources,
		...validation,
		'Queue jobs and reporting': page('queues', '@scheduler', '@context', '@telemetry', '@result'),
		'SQL statements and execution': page(
			'queries',
			'@sql/run',
			'@sql/expression',
			'@sql/fragment',
			'@sql/dialect',
			'@sql/type',
			'@sql/postgres',
		),
		'SQL tables and indexes': page('tables', '@sql/table'),
		'Outbox and administration': page('admin', 'outbox', 'workflow'),
		'HTTP responses': page('responses', '@http'),
		'Server endpoints': page('endpoints', '@server'),
	},
	'storage/workflow/postgres': {
		'Migrations and connections': page(
			'migrations',
			'workflow/postgres/queries',
			'workflow/postgres/migrations',
			'workflow/postgres/postgresjs',
			'workflow/postgres/connection',
		),
		'Workflow store and controls': page(
			'controls',
			'workflow/postgres/store',
			'workflow/postgres/limits',
			'workflow/postgres/controls',
			'workflow/postgres/fanout',
		),
		'History and inspection': page(
			'history',
			'workflow/postgres/history-schema',
			'workflow/postgres/inspect',
			'workflow/postgres/inspection',
		),
		'Inspection schemas': page('schemas', 'workflow/postgres/inspect/schemas'),
	},
	'task/types': {
		'Task progress and context': page('progress', 'types', 'progress', '@context', '@telemetry'),
		'Environment settings': page('environment', '@env'),
		...validation,
		...resources,
	},
	'telemetry/types': {
		'Reporting and instrumentation': page('instrumentation', 'types', 'instrument'),
		'Results and event data': page('events', 'external', '@result', '@schema', '@collection'),
	},
	'worker/process/channel': {
		'Channel lifecycle and errors': page(
			'lifecycle',
			'process/channel',
			'process/channel/server',
			'process/channel/errors',
		),
		'Channel messages': page('messages', 'process/channel/types', '@telemetry', '@result', '@context'),
	},
	'worker/thread': {
		'Opening and serving threads': page('serve', 'thread', 'thread/server', 'thread/values', 'thread/errors'),
		'Thread messages and lifecycle': page('messages', 'thread/types'),
		'Context and reporting': page('reporting', '@context', '@result', '@telemetry'),
	},
	workflow: workflows,
};

/**
 * The reviewed scope of each preserved Hono suite: which local package or API it applies to, or what is missing.
 *
 * @module
 */
import type { ScopeType } from './types.ts';

/** Every preserved suite is explicitly assigned; unknown source topology stops capture. */
export function scope(path: string): ScopeType {
	if (path.startsWith('build/')) {
		return {
			category: 'build-contract',
			target: 'tools/packages/check.ts; tools/packages/npm/mod.ts',
			reason:
				'Hono build transforms and export validation use Hono manifests; review equivalent Utils artifact guarantees independently.',
		};
	}
	if (path.startsWith('runtime-tests/') || path.startsWith('src/adapter/')) {
		return {
			category: 'host-integration',
			target: 'packages/server; packages/runtime; packages/worker',
			reason:
				'Host bindings, connection metadata, websocket and streaming callbacks need the named host. Generic Fetch tests do not test these adapters.',
		};
	}
	if (path.startsWith('src/router/')) {
		return {
			category: 'router-contract',
			target: 'packages/server/http/router.ts',
			reason:
				'Public method/path/parameter and registration-order cases are applicable; private trie and compiled-regexp representations are Hono-specific. Common cases are instantiated by router wrappers.',
		};
	}
	if (path === 'src/helper/proxy/index.test.ts') {
		return {
			category: 'proxy-contract',
			target: 'packages/server/gateway',
			reason:
				'Forwarded request/response bodies, cookies, aborts and hop-by-hop headers are applicable; strict Gateway policy differences require named outcomes.',
		};
	}
	if (/^src\/(hono|request|context|compose|http-exception)\.test\.ts$/.test(path)) {
		return {
			category: 'core-fetch-contract',
			target: 'packages/server/http; packages/http/request; packages/http/response',
			reason:
				'Request inputs and observable Fetch outputs are applicable. Hono Context properties and composition API need explicit translation rather than a whole-suite compatibility claim.',
		};
	}
	if (path.endsWith('/types.test.ts') || path === 'src/types.test.ts') {
		return {
			category: 'type-contract',
			target: 'packages/server/service; packages/server/endpoint; packages/http/response',
			reason:
				'Compile-time input/output inference must be tested against each public programming model; preserved expectTypeOf expressions are not runtime tests.',
		};
	}
	if (path.startsWith('src/jsx/') || path.startsWith('src/client/') || path.startsWith('src/preset/')) {
		return {
			category: 'framework-programming-model',
			target: 'no Hono-compatible JSX/client/preset API',
			reason:
				'These suites specify Hono JSX renderers, typed clients or bundled router presets. Utils has no equivalent named API; shared HTTP assertions can still be translated separately.',
		};
	}
	if (path.startsWith('src/middleware/') || path.startsWith('src/utils/') || path.startsWith('src/validator/')) {
		return {
			category: 'http-component',
			target: 'packages/http; packages/server; packages/query; packages/encoding; packages/markup',
			reason:
				'Inspect matching parsing, header, body, security and streaming components. Some auth, JWT, JWK, compression, logging or platform-cache behavior has no corresponding Utils middleware.',
		};
	}
	if (path.startsWith('src/helper/')) {
		return {
			category: 'helper-component',
			target: 'packages/http; packages/server; packages/capability/resource; packages/markup',
			reason:
				'HTTP cookie, accepts, route, streaming and HTML outcomes may translate; Hono factory, dev, testing, SSG and websocket APIs require separate capability decisions.',
		};
	}
	throw new Error(`Unclassified Hono test source: ${path}`);
}

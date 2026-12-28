import type { OpenApiDocument, OpenApiSecurityScheme } from '../endpoint/openapi.ts';
import { type GatewayArtifactRoute, type MountGatewayArtifactOptions } from './artifact.ts';

/** HTTP methods recognized when projecting an artifact route. */
const methods = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);

/** Reject dangling or remote JSON pointers rather than load another authority. @internal */
export function assertReferences(document: unknown): void {
	visit(document, (record) => {
		if ('$id' in record) throw new TypeError('Artifact schema $id scopes require owner inlining before composition.');
		for (const keyword of ['$dynamicRef', '$recursiveRef']) {
			if (keyword in record) {
				throw new TypeError(`Artifact ${keyword} is unsupported; owner must qualify static references.`);
			}
		}
		if ('$ref' in record) resolve(document, record.$ref);
	});
}

/**
 * Snapshot own enumerable JSON data without invoking accessors. Reject cycles and excessive nesting;
 * repeated aliases are copied. This does not bound total nodes or prevent Proxy descriptor traps.
 */
function data(value: unknown, ancestors = new Set<object>(), depth = 0): unknown {
	if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
	if (typeof value === 'number' && Number.isFinite(value)) return value;
	if (typeof value !== 'object' || depth > 128 || ancestors.has(value)) {
		throw new TypeError('Artifact must contain finite acyclic JSON data.');
	}
	if (Object.getOwnPropertySymbols(value).length) throw new TypeError('Artifact JSON cannot contain symbols.');
	if (
		!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null
	) throw new TypeError('Artifact must contain plain records.');
	ancestors.add(value);
	try {
		const descriptors = Object.getOwnPropertyDescriptors(value);
		const output: Record<string, unknown> | unknown[] = Array.isArray(value) ? [] : Object.create(null);
		for (const [key, descriptor] of Object.entries(descriptors)) {
			if (Array.isArray(value) && key === 'length') continue;
			if (!('value' in descriptor) || !descriptor.enumerable) {
				throw new TypeError('Artifact must use enumerable data properties.');
			}
			if (Array.isArray(value) && !/^(0|[1-9]\d*)$/.test(key)) {
				throw new TypeError('Artifact arrays must use index properties.');
			}
			Object.defineProperty(output, key, { value: data(descriptor.value, ancestors, depth + 1), enumerable: true });
		}
		if (Array.isArray(value) && Object.keys(output).length !== value.length) {
			throw new TypeError('Artifact arrays must be dense.');
		}
		return Object.freeze(output);
	} finally {
		ancestors.delete(value);
	}
}

/** Assert exact declared path parameters, including path-item inheritance. */
function assertParameters(
	path: string,
	item: unknown,
	operation: Readonly<Record<string, unknown>>,
	document: unknown,
): void {
	const expected = [...path.matchAll(/:([A-Za-z0-9_]+)/g)].map((match) => match[1]!);
	const names = new Set<string>();
	const inherited = isRecord(item) ? item.parameters : undefined;
	const parameters = [
		...(Array.isArray(inherited) ? inherited : []),
		...(Array.isArray(operation.parameters) ? operation.parameters : []),
	];
	for (const input of parameters) {
		const isReference = isRecord(input) && '$ref' in input;
		const parameter = isReference ? resolve(document, input.$ref) : input;
		if (!isRecord(parameter)) throw new TypeError('Artifact parameters must be records.');
		if (parameter.in !== 'path') continue;
		if (typeof parameter.name !== 'string' || parameter.required !== true || !expected.includes(parameter.name)) {
			throw new TypeError('Artifact path parameter declaration drifts from its route.');
		}
		names.add(parameter.name);
	}
	if (names.size !== expected.length) throw new TypeError('Artifact omits a required route parameter.');
}

/** Copy admitted operations, qualify component namespaces, and replace downstream credential documentation. */
function project(
	source: Readonly<Record<string, unknown>>,
	serviceId: string,
	routes: readonly GatewayArtifactRoute[],
	mappings: MountGatewayArtifactOptions['security'],
): OpenApiDocument {
	const components = isRecord(source.components) ? source.components : {};
	const available = isRecord(components.securitySchemes) ? components.securitySchemes : {};
	const securitySchemes: Record<string, unknown> = Object.create(null);
	const used = new Set<string>();
	const paths: Record<string, unknown> = Object.create(null);
	for (const route of routes) {
		const path = openApiPath(route.path);
		const item = (source.paths as Readonly<Record<string, Readonly<Record<string, unknown>>>>)[path]!;
		const original = item[route.method.toLowerCase()] as Readonly<Record<string, unknown>>;
		if ('callbacks' in original || 'webhooks' in source) {
			throw new TypeError('Artifact callback/webhook admission requires a separate host contract.');
		}
		const declared = original.security ?? source.security ?? [];
		if (!Array.isArray(declared)) throw new TypeError('Artifact security must be an array of alternatives.');
		const security = declared.map((alternative) => {
			if (!isRecord(alternative)) throw new TypeError('Artifact security alternatives must be records.');
			const mapped: Record<string, readonly string[]> = Object.create(null);
			for (const [name, scopes] of Object.entries(alternative)) {
				if (!strings(scopes) || !Object.hasOwn(available, name) || !Object.hasOwn(mappings, name)) {
					throw new TypeError(`Unresolved artifact caller security mapping ${JSON.stringify(name)}.`);
				}
				const mapping = mappings[name]!;
				if (!identifier(mapping.name)) throw new TypeError('Artifact caller scheme requires a stable name.');
				const scheme = data(mapping.scheme);
				assertScheme(scheme);
				if (scopes.length && scheme.type !== 'oauth2' && scheme.type !== 'openIdConnect') {
					throw new TypeError('Artifact caller scopes require an OAuth/OpenID scheme.');
				}
				if (scheme.type === 'oauth2' && isRecord(scheme.flows)) {
					const declaredScopes = new Set(
						Object.values(scheme.flows).flatMap((flow) => {
							if (!isRecord(flow) || !isRecord(flow.scopes)) return [];
							return Object.keys(flow.scopes);
						}),
					);
					if (scopes.some((scope) => !declaredScopes.has(scope))) {
						throw new TypeError('Artifact caller mapping references undeclared OAuth scopes.');
					}
				}
				if (Object.hasOwn(mapped, mapping.name)) {
					throw new TypeError('Artifact scheme mapping collapses distinct requirements.');
				}
				if (
					Object.hasOwn(securitySchemes, mapping.name) &&
					JSON.stringify(securitySchemes[mapping.name]) !== JSON.stringify(scheme)
				) throw new TypeError('Artifact caller scheme definitions conflict.');
				mapped[mapping.name] = scopes;
				securitySchemes[mapping.name] = scheme;
				used.add(name);
			}
			if (route.authentication.length > 0 && Object.keys(mapped).length === 0) {
				throw new TypeError('Authenticated artifact route cannot advertise anonymous caller access.');
			}
			return mapped;
		});
		if (
			(route.authentication.length > 0) !==
				(security.length > 0 && security.some((entry) => Object.keys(entry).length > 0))
		) throw new TypeError('Artifact manifest/document authentication drifts.');
		const { servers: _servers, security: _security, ...operation } = original;
		const { servers: _pathServers, ...pathFields } = item;
		const projected = rewrite(
			{ ...pathFields, [route.method.toLowerCase()]: { ...operation, security } },
			serviceId,
			mappings,
		);
		const current = isRecord(paths[path]) ? paths[path] : {};
		// Other owner methods are never copied from a path item as implicit admission.
		const inherited = Object.fromEntries(
			Object.entries(projected as Readonly<Record<string, unknown>>).filter(([name]) =>
				!methods.has(name.toUpperCase())
			),
		);
		paths[path] = {
			...current,
			...inherited,
			[route.method.toLowerCase()]: (projected as Readonly<Record<string, unknown>>)[route.method.toLowerCase()],
		};
	}
	for (const name of Object.keys(mappings)) {
		if (!used.has(name)) throw new TypeError(`Unknown artifact caller security mapping ${JSON.stringify(name)}.`);
	}
	const rewritten: Record<string, unknown> = Object.create(null);
	for (const [group, entries] of Object.entries(components)) {
		if (group === 'securitySchemes') continue;
		if (!isRecord(entries)) throw new TypeError('Artifact components must be named records.');
		rewritten[group] = Object.fromEntries(
			Object.entries(entries).map(([name, value]) => [`${serviceId}:${name}`, rewrite(value, serviceId, mappings)]),
		);
	}
	if (Object.keys(securitySchemes).length) rewritten.securitySchemes = securitySchemes;
	const projected = data({
		openapi: source.openapi === '3.2.0' ? '3.2.0' : '3.1.2',
		info: source.info,
		paths,
		...(Object.keys(rewritten).length ? { components: rewritten } : {}),
	});
	assertReferences(projected);
	return projected as OpenApiDocument;
}

/** Namespace local component pointers; never resolve a network or file reference. */
function rewrite(value: unknown, serviceId: string, mappings: MountGatewayArtifactOptions['security']): unknown {
	if (Array.isArray(value)) return value.map((entry) => rewrite(entry, serviceId, mappings));
	if (!isRecord(value)) return value;
	return Object.fromEntries(
		Object.entries(value).map(([key, entry]) => {
			if (key !== '$ref' || typeof entry !== 'string' || !entry.startsWith('#/components/')) {
				return [key, rewrite(entry, serviceId, mappings)];
			}
			const parts = entry.slice(2).split('/').map(unescapePointer);
			const name = parts[2]!;
			const renamed = parts[1] === 'securitySchemes' ? mappings[name]?.name : `${serviceId}:${name}`;
			if (!renamed) {
				throw new TypeError('Artifact component security reference has no caller mapping.');
			}
			parts[2] = renamed;
			return [key, `#/${parts.map(escapePointer).join('/')}`];
		}),
	);
}

/** Follow an own-property JSON Pointer without executing objects or fetching references. */
function resolve(document: unknown, reference: unknown): unknown {
	if (typeof reference !== 'string' || !reference.startsWith('#/')) {
		throw new TypeError('Artifact references must be qualified local JSON pointers.');
	}
	let current: unknown = document;
	for (const part of reference.slice(2).split('/').map(unescapePointer)) {
		if (Array.isArray(current) && !/^(0|[1-9]\d*)$/.test(part)) {
			throw new TypeError('Artifact array pointers must address JSON elements.');
		}
		if (typeof current !== 'object' || current === null || !Object.hasOwn(current, part)) {
			throw new TypeError(`Unresolved artifact reference ${JSON.stringify(reference)}.`);
		}
		current = (current as Readonly<Record<string, unknown>>)[part];
	}
	return current;
}

/** Inspect already-snapshotted data recursively. */
function visit(value: unknown, accept: (value: Readonly<Record<string, unknown>>) => void): void {
	if (Array.isArray(value)) {
		for (const entry of value) visit(entry, accept);
		return;
	}
	if (!isRecord(value)) return;
	accept(value);
	for (const entry of Object.values(value)) visit(entry, accept);
}

/** Reject unusable caller mechanisms; scheme names alone are not an authentication contract. */
function assertScheme(value: unknown): asserts value is OpenApiSecurityScheme {
	if (!isRecord(value)) throw new TypeError('Artifact caller scheme must be a record.');
	if (value.type === 'http') {
		if (typeof value.scheme !== 'string' || !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(value.scheme)) {
			throw new TypeError('Artifact HTTP caller scheme requires an authentication token.');
		}
	} else if (value.type === 'apiKey') {
		if (
			typeof value.name !== 'string' || !value.name.trim() || !['header', 'query', 'cookie'].includes(String(value.in))
		) throw new TypeError('Artifact API-key caller scheme requires a name and header/query/cookie location.');
	} else if (value.type === 'openIdConnect') {
		if (!absoluteHttp(value.openIdConnectUrl)) {
			throw new TypeError('Artifact OpenID caller scheme requires an absolute discovery URL.');
		}
	} else if (value.type === 'oauth2') {
		if (!isRecord(value.flows) || Object.keys(value.flows).length === 0) {
			throw new TypeError('Artifact OAuth caller scheme requires explicit flows.');
		}
		for (const [name, flow] of Object.entries(value.flows)) {
			if (
				!['implicit', 'password', 'clientCredentials', 'authorizationCode'].includes(name) || !isRecord(flow) ||
				!isRecord(flow.scopes) || Object.values(flow.scopes).some((scope) => typeof scope !== 'string')
			) throw new TypeError('Artifact OAuth flow requires declared scopes and a supported flow type.');
			if (['implicit', 'authorizationCode'].includes(name) && !absoluteHttp(flow.authorizationUrl)) {
				throw new TypeError('Artifact OAuth flow requires an absolute authorization URL.');
			}
			if (name !== 'implicit' && !absoluteHttp(flow.tokenUrl)) {
				throw new TypeError('Artifact OAuth flow requires an absolute token URL.');
			}
			if (flow.refreshUrl !== undefined && !absoluteHttp(flow.refreshUrl)) {
				throw new TypeError('Artifact OAuth refresh URL must be absolute.');
			}
		}
	} else throw new TypeError('Artifact caller scheme requires a declared OpenAPI authentication type.');
}

/**
 * Check URL syntax and an HTTP(S) scheme without network access. A valid URL is not evidence that an
 * identity provider or endpoint is trustworthy.
 */
function absoluteHttp(value: unknown): boolean {
	if (typeof value !== 'string') return false;
	try {
		const url = new URL(value);
		return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password;
	} catch {
		return false;
	}
}

/** Recognize object-shaped data after the inert snapshot boundary; arrays are handled separately. */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}
/** Require a nonempty portable catalog identifier without introducing a new normalization rule. */
function identifier(value: unknown): value is string {
	return typeof value === 'string' && /^[a-z0-9][a-z0-9._:-]*$/i.test(value);
}
/** Accept an array whose every element is a string; semantic membership is checked by its caller. */
function strings(value: unknown): value is readonly string[] {
	return Array.isArray(value) && value.every((entry) => typeof entry === 'string' && entry.length > 0) &&
		new Set(value).size === value.length;
}
/** Accept an absolute colon-parameter route template with no query or fragment. */
function template(value: unknown): value is string {
	return typeof value === 'string' && !value.split('/').some((part) => part === '.' || part === '..') &&
		(value === '/' || /^\/(?:[A-Za-z0-9._~-]+|:[A-Za-z0-9_]+)(?:\/(?:[A-Za-z0-9._~-]+|:[A-Za-z0-9_]+))*$/.test(value));
}
/** Convert colon parameters to OpenAPI braces after route-template validation. */
function openApiPath(path: string): string {
	return path.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
}
/** Escape one component name as a JSON Pointer token before qualifying a local reference. */
function escapePointer(value: string): string {
	return value.replace(/~/g, '~0').replace(/\//g, '~1');
}
/** Decode one JSON Pointer token in the required order so an escaped tilde cannot create a second escape. */
function unescapePointer(value: string): string {
	if (/~(?![01])/.test(value)) throw new TypeError('Artifact JSON pointer has invalid escaping.');
	return value.replace(/~1/g, '/').replace(/~0/g, '~');
}
export { assertParameters, data, identifier, isRecord, methods, openApiPath, project, strings, template };

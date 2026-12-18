import { Temporal } from '@okikio/duration/temporal';
import { elapsed } from '@okikio/duration';
import * as catalog from '@okikio/collection/catalog';
import type { CatalogEntryIdentity, DefinitionInput } from '@okikio/collection/catalog';
import type { EndpointMethod } from '../endpoint/types.ts';
import type { OpenApiDocument, OpenApiSecurityScheme } from '../endpoint/openapi.ts';
import { normalizePathTemplate } from '../endpoint/path.ts';
import { normalizeOrigin } from './origin.ts';
import type { GatewayCachePolicy, GatewayCredentialPolicy, GatewayOrigin, GatewayRedirectPolicy } from './types.ts';
import {
	assertParameters,
	assertReferences,
	data,
	identifier,
	isRecord,
	methods,
	openApiPath,
	project,
	strings,
	template,
} from './projection.ts';

/** The owner-normalized routing portion of a serialized service contract. */
export interface GatewayArtifactRoute {
	/** Stable service route ID; admission uses this exact value. */
	readonly id: string;
	/** Uppercase HTTP method projected by the service owner. */
	readonly method: Uppercase<EndpointMethod>;
	/** Canonical service template with colon-prefixed parameter names. */
	readonly path: string;
	/** Owner's stable operation identifier. */
	readonly operationId: string;
	/** Owner's stable endpoint identifier. */
	readonly endpointId: string;
	/** Foreign authentication IDs that require explicit host bindings. */
	readonly authentication: readonly string[];
}

/** Minimal serialized manifest envelope; domain schemas remain in the owner document. */
export interface GatewayArtifactManifest {
	/** Owner service identity, also used to namespace reusable components. */
	readonly id: string;
	/** Canonical service prefix. */
	readonly path: string;
	/** All owner-projected routes, before the host's explicit admission. */
	readonly routes: readonly GatewayArtifactRoute[];
}

/** Host-owned caller scheme replacing one downstream documentation scheme. */
export interface GatewayArtifactSecurityMapping {
	/** Caller-facing scheme name; never inferred from a foreign authentication ID. */
	readonly name: string;
	/** Actual caller authentication mechanism declared by the composition root. */
	readonly scheme: OpenApiSecurityScheme;
}

/** Additive host transport controls for all explicitly admitted artifact routes. */
export interface GatewayArtifactPolicy {
	/** Extra host assertions, enforced by the existing gateway assertion adapter. */
	readonly assertion?: DefinitionInput<CatalogEntryIdentity>;
	/** Deadline for the forwarded request and response body lifetime. */
	readonly timeout?: Temporal.Duration;
	/** Maximum accepted request body bytes. */
	readonly bodyLimit?: number;
	/** Explicit response caching treatment. */
	readonly cache?: GatewayCachePolicy;
	/** Explicit treatment of reusable caller credentials and response cookies. */
	readonly credentials?: GatewayCredentialPolicy;
	/** Explicit upstream redirect treatment. */
	readonly redirects?: GatewayRedirectPolicy;
}

/** Host admission and security bindings for portable owner artifacts. */
export interface MountGatewayArtifactOptions extends GatewayArtifactPolicy {
	/** Host-resolved upstream origin; no document server is used for forwarding. */
	readonly origin: GatewayOrigin;
	/** Exact admitted route IDs. Neither a manifest nor a document proves public visibility. */
	readonly routes: readonly string[];
	/** Every admitted foreign authentication ID must bind to nonempty host definitions. */
	readonly authentication: Readonly<Record<string, DefinitionInput<CatalogEntryIdentity>>>;
	/** Explicit downstream scheme-name to caller scheme mapping, including an empty mapping for public operations. */
	readonly security: Readonly<Record<string, GatewayArtifactSecurityMapping>>;
}

/** Validated immutable data contract mounted independently of any live Definition catalog. */
export interface GatewayArtifactMount {
	/** Distinct mount discriminator; this value never impersonates a local service definition. */
	readonly kind: 'gateway-artifact-mount';
	/** Copied owner routing manifest. */
	readonly manifest: GatewayArtifactManifest;
	/** Copied, reference-qualified owner document with only explicitly admitted paths. */
	readonly document: OpenApiDocument;
	/** Host-resolved origin used by the existing forwarding runtime. */
	readonly origin: string;
	/** Admitted owner routes in original manifest order. */
	readonly routes: readonly GatewayArtifactRoute[];
	/** Host definition identities retained without serialization or reconstruction. */
	readonly authentication: Readonly<Record<string, readonly CatalogEntryIdentity[]>>;
	/** Validated additive transport policy. */
	readonly policy: GatewayArtifactPolicy;
}
const mounts = new WeakSet<object>();

/** Only this package's checked, snapshotted artifacts may supply routing authority. @internal */
export function isArtifactMount(value: unknown): value is GatewayArtifactMount {
	return typeof value === 'object' && value !== null && mounts.has(value);
}

/**
 * Admit portable owner-projected artifacts without importing or casting foreign
 * catalogs. Inputs are snapshotted before validation; private visibility, auth,
 * upstream location and caller credential choices remain host-owned decisions.
 */
export function mountArtifact(
	input: Readonly<{ readonly manifest: unknown; readonly document: unknown }>,
	options: MountGatewayArtifactOptions,
): GatewayArtifactMount {
	const manifest = data(input.manifest);
	const document = data(input.document);
	if (!isRecord(manifest) || !identifier(manifest.id) || !template(manifest.path) || !Array.isArray(manifest.routes)) {
		throw new TypeError('Artifact requires a canonical owner manifest.');
	}
	if (
		!isRecord(document) || !['3.1.0', '3.1.1', '3.1.2', '3.2.0'].includes(String(document.openapi)) ||
		!isRecord(document.info) ||
		typeof document.info.title !== 'string' || !document.info.title.trim() ||
		typeof document.info.version !== 'string' || !document.info.version.trim() || !isRecord(document.paths)
	) {
		throw new TypeError('Artifact requires an OpenAPI 3.1 owner document.');
	}
	assertDefinitionOnly(manifest);
	assertReferences(document);
	const routes: GatewayArtifactRoute[] = [];
	const ids = new Set<string>();
	const operations = new Set<string>();
	const templates = new Map<string, string>();
	const keys = new Set<string>();
	for (const value of manifest.routes) {
		if (
			!isRecord(value) || !identifier(value.id) || !identifier(value.endpointId) || !identifier(value.operationId) ||
			!template(value.path) || typeof value.method !== 'string' || !methods.has(value.method) ||
			!strings(value.authentication) || !value.authentication.every(identifier)
		) throw new TypeError('Artifact manifest contains a malformed route.');
		assertDefinitionOnly(value);
		if (value.path !== manifest.path && !value.path.startsWith(`${manifest.path === '/' ? '' : manifest.path}/`)) {
			throw new TypeError('Artifact route is outside its service prefix.');
		}
		const key = `${value.method} ${normalizePathTemplate(value.path)}`;
		const shape = normalizePathTemplate(value.path);
		if (ids.has(value.id) || operations.has(value.operationId) || keys.has(key)) {
			throw new TypeError('Artifact contains duplicate route or operation identities.');
		}
		if (templates.has(shape) && templates.get(shape) !== value.path) {
			throw new TypeError('Artifact path templates disagree on parameter names.');
		}
		ids.add(value.id);
		operations.add(value.operationId);
		keys.add(key);
		templates.set(shape, value.path);
		const path = openApiPath(value.path);
		const item = document.paths[path];
		const operation = isRecord(item) ? item[value.method.toLowerCase()] : undefined;
		if (!isRecord(operation) || operation.operationId !== value.operationId || !isRecord(operation.responses)) {
			throw new TypeError(`Artifact manifest/document drift for ${value.id}.`);
		}
		assertParameters(value.path, item, operation, document);
		routes.push(value as unknown as GatewayArtifactRoute);
	}
	let count = 0;
	for (const [path, item] of Object.entries(document.paths)) {
		if (!isRecord(item) || '$ref' in item) throw new TypeError('Artifact path items must be explicit owner data.');
		for (const method of Object.keys(item)) {
			if (!methods.has(method.toUpperCase())) {
				if (!['summary', 'description', 'parameters', 'servers'].includes(method) && !method.startsWith('x-')) {
					throw new TypeError(`Unsupported artifact path field ${JSON.stringify(method)}.`);
				}
				continue;
			}
			count++;
			if (!routes.some((route) => openApiPath(route.path) === path && route.method.toLowerCase() === method)) {
				throw new TypeError('Artifact document contains an operation absent from its manifest.');
			}
		}
	}
	if (count !== routes.length) throw new TypeError('Artifact manifest/document route counts disagree.');
	if (!strings(options.routes) || options.routes.length === 0) {
		throw new TypeError('Artifact admission requires a nonempty unique route-ID allowlist.');
	}
	for (const id of options.routes) {
		if (!ids.has(id)) throw new TypeError(`Unknown admitted artifact route ${JSON.stringify(id)}.`);
	}
	const admitted = routes.filter((route) => options.routes.includes(route.id));
	const required = new Set(admitted.flatMap((route) => route.authentication));
	const authentication: Record<string, readonly CatalogEntryIdentity[]> = Object.create(null);
	for (const id of required) {
		if (!Object.hasOwn(options.authentication, id)) {
			throw new TypeError(`Missing host authentication binding for ${JSON.stringify(id)}.`);
		}
		const definitions = catalog.values(options.authentication[id]!);
		if (definitions.length === 0) throw new TypeError(`Empty host authentication binding for ${JSON.stringify(id)}.`);
		authentication[id] = Object.freeze([...definitions]);
	}
	for (const id of Object.keys(options.authentication)) {
		if (!required.has(id)) throw new TypeError(`Unknown host authentication binding ${JSON.stringify(id)}.`);
	}
	const projected = project(document, manifest.id, admitted, options.security);
	const mount: GatewayArtifactMount = Object.freeze({
		kind: 'gateway-artifact-mount',
		manifest: manifest as unknown as GatewayArtifactManifest,
		document: projected,
		origin: normalizeOrigin(options.origin),
		routes: Object.freeze(admitted),
		authentication: Object.freeze(authentication),
		policy: artifactPolicy(options),
	});
	mounts.add(mount);
	return mount;
}

/** Snapshot normalized transport fields while retaining host definition identity. */
function artifactPolicy(options: MountGatewayArtifactOptions): GatewayArtifactPolicy {
	if (options.bodyLimit !== undefined && (!Number.isSafeInteger(options.bodyLimit) || options.bodyLimit < 1)) {
		throw new TypeError('Artifact bodyLimit must be a positive safe integer.');
	}
	const timeout = options.timeout === undefined ? undefined : Temporal.Duration.from(options.timeout);
	if (timeout && elapsed(timeout) <= 0) {
		throw new TypeError('Artifact timeout must be positive.');
	}
	return Object.freeze({
		...(options.assertion === undefined ? {} : { assertion: Object.freeze([...catalog.values(options.assertion)]) }),
		...(timeout === undefined ? {} : { timeout }),
		...(options.bodyLimit === undefined ? {} : { bodyLimit: options.bodyLimit }),
		...(options.cache === undefined ? {} : { cache: Object.freeze({ ...options.cache }) }),
		...(options.credentials === undefined ? {} : { credentials: Object.freeze({ ...options.credentials }) }),
		...(options.redirects === undefined ? {} : {
			redirects: Object.freeze({
				...options.redirects,
				allowedOrigins: Object.freeze([...options.redirects.allowedOrigins]),
			}),
		}),
	});
}

/** Unbound domain/resource requirements cannot be converted into an edge authorization decision. */
function assertDefinitionOnly(value: Readonly<Record<string, unknown>>): void {
	for (const key of ['requirements', 'reachableRequirements', 'resources', 'resourceGraph', 'workflows']) {
		if (value[key] !== undefined && (!Array.isArray(value[key]) || value[key].length > 0)) {
			throw new TypeError(
				`Artifact ${key} requires an explicit host capability binding; unsupported by this data boundary.`,
			);
		}
	}
}
export { assertReferences } from './projection.ts';

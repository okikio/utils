/**
 * The OpenAPI document shapes that `openapi()` writes, and the options that select its version, servers and schema projection.
 *
 * @module
 */
import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { EndpointDefinition, EndpointGroup } from './types.ts';
/** OpenAPI document versions that this projector can emit. */
export type OpenApiSpecVersion = '3.1.0' | '3.1.1' | '3.1.2' | '3.2.0';
/** Context supplied when OpenAPI needs a schema-library-specific projection. */
export interface OpenApiSchemaProjectionContext {
	/** Whether this schema projection describes request input or response output. */
	readonly purpose: 'request' | 'response';
	/** OpenAPI document version selected by the projection owner. */
	readonly specVersion: OpenApiSpecVersion;
	/** JSON Schema draft requested from this schema-library adapter. */
	readonly target: 'draft-2020-12';
}
/** Optional adapter used when a Standard Schema does not expose Standard JSON Schema directly. */
export type OpenApiSchemaProjector = (
	schema: StandardSchemaV1,
	context: OpenApiSchemaProjectionContext,
) => unknown | undefined | Promise<unknown | undefined>;
/** One server origin advertised by an OpenAPI document. */
export interface OpenApiServer {
	/** Explicit URL used by this contract; transport owners validate origins separately. */
	readonly url: string;
	/** Purpose and behavior of this contract, supplied by its author. */
	readonly description?: string;
}
/** One host-authored authentication scheme; validated at the portable artifact boundary. */
export type OpenApiSecurityScheme = Readonly<Record<string, unknown>>;
/** Schemes in one object are required together; separate objects are alternatives. */
export type OpenApiSecurityRequirement = Readonly<Record<string, readonly string[]>>;
/** Reusable owner components, grouped by the OpenAPI component category. */
export interface OpenApiComponents {
	/** Named groups such as schemas, responses and parameters. */
	readonly [group: string]: Readonly<Record<string, unknown>> | undefined;
	/** Host-authored authentication mechanisms referenced by operations. */
	readonly securitySchemes?: Readonly<Record<string, OpenApiSecurityScheme>>;
}
/** OpenAPI 3.1 document generated from one endpoint composition. */
export interface OpenApiDocument {
	/** Reusable local components. All references are data, never network fetches. */
	readonly components?: OpenApiComponents;
	/** OpenAPI document version emitted by this projection. */
	readonly openapi: OpenApiSpecVersion;
	/** API title, application version and description for generated clients and references. */
	readonly info: Readonly<{
		readonly title: string;
		readonly version: string;
		readonly description?: string;
	}>;
	/** Projected endpoint paths and method-operation descriptions. */
	readonly paths: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
	/** Advertised server origins; this projection does not open connections. */
	readonly servers?: readonly OpenApiServer[];
}
/** Options for the endpoint-only OpenAPI projection. */
export interface OpenApiOptions {
	/** API title shown in generated references. */
	readonly title: string;
	/** Application API version shown in generated references. */
	readonly version: string;
	/** Purpose and behavior of this contract, supplied by its author. */
	readonly description?: string;
	/** Include internal operations in this explicitly requested documentation projection. */
	readonly includeInternal?: boolean;
	/** OpenAPI document version. Defaults to 3.1.2. Selecting 3.2.0 does not synthesize features that only exist in 3.2. */
	readonly specVersion?: OpenApiSpecVersion;
	/** Controls whether a configured projector is a fallback or replaces the validator's Standard JSON Schema projection. */
	readonly schemaProjectorMode?: 'fallback' | 'override';
	/** Server origins advertised to generated clients and API reference tooling. */
	readonly servers?: readonly OpenApiServer[];
	/** Optional projection for validators that do not expose Standard JSON Schema directly. */
	readonly schemaProjector?: OpenApiSchemaProjector;
}
/** Fully normalized options used by the OpenAPI projection after validation. */
export type NormalizedOpenApiOptions =
	& Omit<OpenApiOptions, 'specVersion'>
	& Readonly<{
		readonly specVersion: OpenApiSpecVersion;
	}>;
/** Endpoint and traversal context supplied to a document visitor. */
export interface EndpointVisit {
	readonly endpoint: EndpointDefinition;
	readonly path: string;
	readonly groups: readonly EndpointGroup[];
}

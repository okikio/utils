/** Fetch-compatible HTTP handler used by framework-neutral server composition. */
export type Handler = (request: Request) => Response | Promise<Response>;

/** Onion-style continuation used by framework-neutral HTTP middleware. */
export type Next = Handler;

/** Fetch-compatible middleware that can inspect or replace the request and response. */
export type Middleware = (request: Request, next: Next) => Response | Promise<Response>;

/** Exact method/path route owned by one framework-neutral HTTP application. @internal */
export interface ExactRouteType {
	/** Discriminant: always `'route'`. */
	readonly kind: 'route';
	/** The HTTP method of this exact route. */
	readonly method: string;
	/** The path of this exact route. */
	readonly path: string;
	/** The handler that answers this exact route. */
	readonly handler: Handler;
}

/** Controls which pathname a mounted child Fetch handler receives. */
export interface MountOptions {
	/** Whether a prefix mount preserves the request pathname or strips its matched prefix. */
	readonly requestPath?: 'preserve' | 'strip-prefix';
}

/** Prefix-mounted Fetch handler owned by one framework-neutral HTTP application. @internal */
export interface MountRouteType {
	/** Discriminant: always `'mount'`. */
	readonly kind: 'mount';
	/** The path of this mount route. */
	readonly path: string;
	/** The handler that answers this mount route. */
	readonly handler: Handler;
	/** The request path of this mount route. */
	readonly requestPath: 'preserve' | 'strip-prefix';
}

/** Route or mounted handler owned by one framework-neutral HTTP application. */
export type RouteType = ExactRouteType | MountRouteType;

/** Handler-free route description retained by a compiler or deployment artifact. */
export type RoutePlanInput =
	| Readonly<{ readonly kind: 'route'; readonly method: string; readonly path: string }>
	| Readonly<{ readonly kind: 'mount'; readonly path: string }>;

/** Immutable handler-free route plan prepared before request dispatch. */
export interface RoutePlan {
	/** Discriminant used to recognize this contract without inspecting its other fields. */
	readonly kind: 'http-route-plan';
	/** Authored or compiled route entries retained by this application or manifest. */
	readonly routes: readonly RoutePlanInput[];
}

/** Options used to create one framework-neutral HTTP application. */
export interface CreateOptions {
	/** Authored or compiled route entries retained by this application or manifest. */
	readonly routes?: readonly RouteType[];
	/** Declared middleware contributions or their compiled placement plan. */
	readonly middleware?: readonly Middleware[];
	/** Fetch-compatible handler used when no route matches the request. */
	readonly notFound?: Handler;
	/** Optional compiler-produced plan. Every authored route must bind to it exactly. */
	readonly plan?: RoutePlan;
}

/** Fetch-compatible HTTP application assembled from explicit routes and middleware. */
export interface App {
	/** Authored or compiled route entries retained by this application or manifest. */
	readonly routes: readonly RouteType[];
	/** Fetch-compatible request entry; its host owns listeners and transport shutdown. */
	readonly fetch: Handler;
}

/** Outcome returned by a readiness probe. */
export interface ReadinessType {
	/** Whether the probe reports that this application can accept useful work. */
	readonly ready: boolean;
	/** Human-readable explanation of this occurrence or readiness result. */
	readonly detail?: string;
	/** Named readiness outcomes returned by the explicit probe. */
	readonly checks?: Readonly<Record<string, boolean>>;
}

/** Request metadata common to access observation events. @internal */
export interface AccessBaseType {
	/** The request that this access base handles. */
	readonly request: Request;
	/** The HTTP method of this access base. */
	readonly method: string;
	/** The URL path of the request. */
	readonly pathname: string;
}

/** Request-start observation. @internal */
export interface AccessStartType extends AccessBaseType {
	/** Discriminant: always `'start'`. */
	readonly kind: 'start';
}

/** Response-created observation. This does not mean a streamed body finished delivery. @internal */
export interface AccessResponseType extends AccessBaseType {
	/** Discriminant: always `'response'`. */
	readonly kind: 'response';
	/** The duration ms of this access response. */
	readonly durationMs: number;
	/** The status of this access response. */
	readonly status: number;
}

/** Request failure observed before a Response was created. @internal */
export interface AccessFailureType extends AccessBaseType {
	/** Discriminant: always `'failed'`. */
	readonly kind: 'failed';
	/** The duration ms of this access failure. */
	readonly durationMs: number;
	/** The error of this access failure. */
	readonly error: Error;
}

/** Structured event emitted by access observation middleware. */
export type AccessEventType = AccessStartType | AccessResponseType | AccessFailureType;
export type { HeaderInput } from '@okikio/http/response/types';
export type { ProblemResult } from '@okikio/http/problem/types';
export type { RequestCorrelationOptions } from '@okikio/http/request';
export type { RequestCorrelation } from '@okikio/http/request';
export type { ProblemDefinition } from '@okikio/http/problem/types';

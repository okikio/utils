import { type ClientProblem } from './mod.ts';

/** A transport failure before a usable HTTP response, without credential values. */
export class ClientTransportError extends Error {
	/** Create a client transport error. */
	constructor(message = 'The service could not be reached.', options?: ErrorOptions) {
		super(message, options);
		this.name = 'ClientTransportError';
	}
}

/** A response or request that does not satisfy its declared wire contract. */
export class ClientContractError extends Error {
	/** Number of schema issues without retaining credential-bearing payloads. */
	readonly issueCount: number;
	/** Create a client contract error. */
	constructor(issueCount: number, message = 'The service response did not satisfy its contract.') {
		super(message);
		this.name = 'ClientContractError';
		this.issueCount = issueCount;
	}
}

/** An HTTP failure is distinct from cancellation, transport failure, and invalid payloads. */
export class ClientResponseError extends Error {
	/** The status of this client response error. */
	readonly status: number;
	/** The request id of this client response error. */
	readonly requestId?: string;
	/** The problem type of this client response error. */
	readonly problemType?: string;
	/** The retry after ms of this client response error. */
	readonly retryAfterMs?: number;
	/** The problem of this client response error. */
	readonly problem?: ClientProblem;
	/** Create a client response error. */
	constructor(response: Response, problem?: ClientProblem) {
		super(problem?.detail ?? problem?.title ?? `Service request failed with HTTP ${response.status}.`);
		this.name = 'ClientResponseError';
		this.status = response.status;
		this.requestId = response.headers.get('x-request-id') ?? undefined;
		this.problem = problem;
		this.problemType = problem?.type;
		this.retryAfterMs = retryAfterMilliseconds(response.headers.get('retry-after'));
	}
}

/** Interpret standard Retry-After delta seconds or an HTTP date without automatic retries. */
export function retryAfterMilliseconds(value: string | null, now = Date.now()): number | undefined {
	if (value === null) return undefined;
	if (/^\d+$/u.test(value)) {
		const delay = Number(value) * 1000;
		return Number.isSafeInteger(delay) ? delay : undefined;
	}
	const date = Date.parse(value);
	return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}

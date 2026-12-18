import { expect } from '@std/expect';
import * as request from '../mod.ts';

/** Assert stable transport identity and issue code without coupling to diagnostic prose. */
function assertIssue(error: unknown, code: request.RequestIssueCode): void {
	expect(error).toBeInstanceOf(request.RequestTransportError);
	expect((error as request.RequestTransportError).issues.map((issue) => issue.code)).toContain(code);
}

/** Assert that synchronous parsing reports the expected request issue. */
function expectIssue(action: () => unknown, code: request.RequestIssueCode): void {
	let failure: unknown;
	try {
		action();
	} catch (error) {
		failure = error;
	}
	assertIssue(failure, code);
}

/** Assert that asynchronous parsing reports the expected request issue. */
async function expectAsyncIssue(value: Promise<unknown>, code: request.RequestIssueCode): Promise<void> {
	let failure: unknown;
	try {
		await value;
	} catch (error) {
		failure = error;
	}
	assertIssue(failure, code);
}
export { assertIssue, expectAsyncIssue, expectIssue };

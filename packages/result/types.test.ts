import * as result from './mod.ts';

const success: result.Result<() => number, Error> = result.ok(() => 1);
const failure: result.Result<() => number, Error> = result.fail(new Error('missing'));

const stored: () => number = result.unwrapOr(success, () => 2);
const lazy: () => number = result.unwrapOrElse(failure, () => () => 3);

void stored;
void lazy;

function checkFallbackTypes(value: result.Result<() => number, Error>): void {
	// A lazy factory for a function-valued result must be explicit.
	// @ts-expect-error `unwrapOr` accepts the fallback value itself, not a factory that returns it.
	result.unwrapOr(value, () => () => 4);

	// @ts-expect-error `unwrapOrElse` must create the same value type carried by the result.
	result.unwrapOrElse(value, () => 4);
}

void checkFallbackTypes;

function compositionTypes(value: result.Result<number, 'missing'>): void {
	const composed = result.flatMap(
		value,
		(number) => number > 0 ? result.ok(String(number)) : result.fail('invalid' as const),
	);
	const exact: result.Result<string, 'missing' | 'invalid'> = composed;
	void exact;
	// @ts-expect-error The second operation's failure cannot disappear.
	const erased: result.Result<string, 'missing'> = composed;
	void erased;
	// @ts-expect-error Capture invokes the callback with no arguments.
	result.capture((required: string) => required.length);
	const asynchronous: Promise<result.Result<number, unknown>> = result.captureAsync(() => Promise.resolve(1));
	void asynchronous;
}
void compositionTypes;

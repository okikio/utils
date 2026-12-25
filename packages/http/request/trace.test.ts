import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import { parseTraceParent } from '@okikio/http/request';

const trace = '4bf92f3577b34da6a3ce929d0e0e4736';
const span = '00f067aa0ba902b7';

describe('traceparent parsing', () => {
	it('reads the three identities and accepts uppercase input', () => {
		const expected = { traceId: trace, parentSpanId: span, flags: '01' };
		expect(parseTraceParent(`00-${trace}-${span}-01`)).toEqual(expected);
		expect(parseTraceParent(`00-${trace}-${span}-01`.toUpperCase())).toEqual(expected);
	});
	it('refuses missing, malformed, future-version and all-zero values', () => {
		for (
			const value of [
				null,
				'',
				`00-${trace}-${span}-01-extra`,
				`01-${trace}-${span}-01`,
				`00-${trace.replace('4', 'g')}-${span}-01`,
				`00-${'0'.repeat(32)}-${span}-01`,
				`00-${trace}-${'0'.repeat(16)}-01`,
			]
		) expect(parseTraceParent(value)).toBeUndefined();
	});
});

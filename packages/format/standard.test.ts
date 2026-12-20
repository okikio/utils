import { it } from 'node:test';
import { expect } from '@std/expect';
import * as csv from '@okikio/format/csv/std';
import * as json from '@okikio/format/json';
import * as jsonc from '@okikio/format/jsonc';
import * as jsonl from '@okikio/format/jsonl';
import * as stream from '@okikio/format/stream';
import * as xml from '@okikio/format/xml';
import * as yaml from '@okikio/format/yaml';

function chunks(...values: string[]): ReadableStream<string> {
	return new ReadableStream({
		start(controller) {
			for (const value of values) controller.enqueue(value);
			controller.close();
		},
	});
}

it('loads each standard format through a focused subpath', () => {
	expect(csv.parse('id,amount\ninv-42,3')).toEqual([['id', 'amount'], ['inv-42', '3']]);
	expect(json.canonicalize({ b: 2, a: 1 })).toBe('{"a":1,"b":2}');
	expect(jsonc.parse('{ "retries": 2, } // fallback')).toEqual({ retries: 2 });
	expect(yaml.parse('retries: 2')).toEqual({ retries: 2 });
	expect(typeof xml.parse).toBe('function');
});

it('parses split JSON lines and writes one newline after each value', async () => {
	const records = jsonl.parse(chunks('{"id":', '1}\r\n', '\n{"id":2}'));
	const lines = records.pipeThrough(new jsonl.JsonStringifyStream());
	expect(await stream.toText(lines)).toBe('{"id":1}\n{"id":2}\n');
	await expect(Array.fromAsync(jsonl.parse(chunks('{"id":1}\n{invalid')))).rejects.toThrow();
});

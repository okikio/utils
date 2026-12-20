import { it } from 'node:test';
import { expect } from '@std/expect';
import * as csv from '@okikio/format/csv/std';
import * as frontmatter from '@okikio/format/front-matter';
import * as msgpack from '@okikio/format/msgpack';
import * as toml from '@okikio/format/toml';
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

it('reads TOML config, separates document metadata, and round-trips MessagePack bytes', () => {
	const config = { http: { port: 8080 } };
	expect(toml.parse(toml.stringify(config))).toEqual(config);
	const document = frontmatter.extractYaml('---\ntitle: Release\n---\nHello world');
	expect(document.attrs).toEqual({ title: 'Release' });
	expect(document.body).toBe('Hello world');
	const payload = { name: 'archive', bytes: Uint8Array.of(0, 255), count: 2 };
	expect(msgpack.decode(msgpack.encode(payload))).toEqual(payload);
});

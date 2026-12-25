import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import { frames } from './frame.ts';

/** Give the reader exactly these pipe chunks. */
function chunked(bytes: Uint8Array, size: number): ReadableStream<Uint8Array> {
	return new ReadableStream({
		start(controller) {
			for (let start = 0; start < bytes.length; start += size) controller.enqueue(bytes.slice(start, start + size));
			controller.close();
		},
	});
}

const values = [{ id: 1, text: '雪🙂' }, { id: 2, text: 'x'.repeat(40) }, { id: 3, text: '' }];
const bytes = new TextEncoder().encode(values.map((value) => JSON.stringify(value)).join('\n\n') + '\n');

describe('process channel frames', () => {
	for (const size of [1, 7, bytes.length]) {
		it(`joins frames from ${size}-byte pipe chunks and skips blank lines`, async () => {
			expect(await Array.fromAsync(frames(chunked(bytes, size), 80))).toEqual(values);
		});
	}
	it('counts the bytes of one frame over all its chunks', async () => {
		for (const size of [1, bytes.length]) {
			await expect(Array.fromAsync(frames(chunked(bytes, size), 40))).rejects.toThrow('exceeds 40 bytes');
		}
	});
	it('refuses a last frame without its newline', async () => {
		await expect(Array.fromAsync(frames(chunked(bytes.slice(0, -1), 7), 80))).rejects.toThrow('unterminated');
	});
});

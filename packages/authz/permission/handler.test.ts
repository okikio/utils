import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import * as context from '@okikio/context';
import * as schema from '@okikio/schema';
import * as permission from './mod.ts';

describe('single permission handler', () => {
	it('checks a single validated target and refuses other declarations', async () => {
		const Read = permission.define({ id: 'photo.read', target: schema.object({ id: schema.string() }) });
		const Write = permission.define({ id: 'photo.write', target: schema.string() });
		const seen: string[] = [];
		const policy = permission.handler(Read, (_ctx, photo) => {
			seen.push(photo.id);
			return photo.id === 'mine';
		});
		await using owner = context.create({ id: 'reader' });
		const reader = permission.scope(owner, policy);
		expect(await permission.check(reader, Read, { id: 'mine' })).toBe(true);
		expect(await permission.check(reader, Read, { id: 'other' })).toBe(false);
		await expect(permission.check(reader, Write, 'mine')).rejects.toThrow();
		await expect(permission.check(reader, Read, { id: 12 } as never)).rejects.toThrow();
		expect(seen).toEqual(['mine', 'other']);
	});

	it('keeps provider errors distinct from a negative decision', async () => {
		await using owner = context.create({ id: 'unavailable' });
		const Read = permission.define({ id: 'note.read', target: schema.string() });
		const failure = new Error('Grant lookup failed');
		const reader = permission.scope(
			owner,
			permission.handler(Read, async () => {
				throw failure;
			}),
		);
		await expect(permission.check(reader, Read, 'note')).rejects.toBe(failure);
	});
});

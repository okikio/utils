import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import * as context from '@okikio/context';
import * as schema from '@okikio/schema';
import { effect, requirement, resource, scope } from './mod.ts';

describe('borrowed capability composition', () => {
	it('extends a borrowed view without changing siblings or replacing a handler', async () => {
		await using owner = context.create({ id: 'notes' });
		const Record = resource.define<string>({ id: 'note', description: 'Current note' });
		const Read = requirement.define({ family: 'notes', action: 'read', definition: Record });
		const Write = requirement.define({ family: 'notes', action: 'write', definition: Record });
		const Saved = effect.define({ id: 'note.saved', value: schema.string() });
		const Sent = effect.define({ id: 'note.sent', value: schema.string() });
		const seen: string[] = [];
		const read = requirement.handler(Read, () => true);
		const write = requirement.handler(Write, () => false);
		const save = effect.handler(Saved, (_ctx, event) => {
			seen.push(event.value);
		});
		const send = effect.handler(Sent, (_ctx, event) => {
			seen.push(event.value);
		});
		const reader = requirement.add(context.view(owner, { account: 'Ada' }), read);
		const writer = requirement.add(reader, write);
		const first = effect.add(writer, save);
		const both = effect.add(first, send);
		expect(both.account).toBe('Ada');
		expect(both.signal).toBe(owner.signal);
		await both.check(Read);
		await expect(both.check(Write)).rejects.toBeInstanceOf(requirement.RequirementDeniedError);
		await expect(requirement.check(reader, Write)).rejects.toBeInstanceOf(requirement.UnsupportedRequirementError);
		await expect(effect.emit(first, Sent, 'absent', { key: 'x' })).rejects.toBeInstanceOf(effect.UndeclaredEffectError);
		await effect.emit(both, Saved, 'saved', { key: 'a' });
		await both.emit(Sent, 'sent', { key: 'b' });
		expect(seen).toEqual(['saved', 'sent']);
		expect(() => effect.add(both, save)).toThrow(effect.DuplicateEffectHandlerError);
		expect(() => requirement.add(reader, read)).toThrow(TypeError);
		const external = requirement.scope(owner, {
			interpreters: {
				notes: {
					async apply() {
						throw new Error('denied');
					},
				},
			},
		});
		expect(() => requirement.add(external, read)).toThrow(TypeError);
	});

	it('shares the same bindings between independent and combined scopes without leaking access', async () => {
		await using owner = context.create({ id: 'writer' });
		const Store = resource.define<string>({ id: 'store', description: 'Read a saved label.' });
		const Read = requirement.define({ family: 'notes', action: 'read', definition: Store });
		const Save = requirement.define({ family: 'notes', action: 'save', definition: Store });
		const Saved = effect.define({ id: 'note.saved', value: schema.string() });
		const Other = effect.define({ id: 'note.other', value: schema.string() });
		const seen: string[] = [];
		let allow = false;
		const requirements = requirement.handlers(
			requirement.handler(Read, (_ctx, rule) => {
				seen.push(rule.action);
				return true;
			}),
			requirement.handler(Save, async (_ctx, rule) => {
				seen.push(rule.action);
				return allow;
			}),
		);
		const remember = effect.handler(Saved, (_ctx, event) => {
			const label: string = event.value;
			seen.push(label);
		});
		const effects = effect.handlers(remember);
		const reader = requirement.scope(owner, requirements);
		const listener = effect.scope(owner, effects);
		expect(seen).toEqual([]);
		await requirement.check(reader, Read);
		await expect(requirement.check(reader, Save)).rejects.toBeInstanceOf(requirement.RequirementDeniedError);
		await expect(requirement.check(listener, Read)).rejects.toBeInstanceOf(requirement.UnsupportedRequirementError);
		await effect.emit(listener, Saved, 'first', { key: 'one' });
		await expect(effect.emit(listener, Other, 'wrong', { key: 'two' })).rejects.toBeInstanceOf(
			effect.UndeclaredEffectError,
		);
		expect(() => effect.handlers(remember, remember)).toThrow(effect.DuplicateEffectHandlerError);
		allow = true;
		const request = scope(owner, { requirements, effects });
		await request.check([Read, Save, Read]);
		await request.emit(Saved, 'second', { key: 'three' });
		expect(request.signal).toBe(owner.signal);
		expect(seen).toEqual(['read', 'save', 'first', 'read', 'save', 'second']);
	});

	it('applies the borrower policy and effect recipient while one collection owns the client', async () => {
		const Store = resource.define<Map<string, string>>()({ id: 'notes', description: 'Saved notes.' });
		const Other = resource.define<number>()({ id: 'other', description: 'Not declared by this operation.' });
		const Saved = effect.define({ id: 'note.saved', value: schema.object({ id: schema.string() }) });
		const CanSave = requirement.define({ family: 'notes', action: 'save', definition: Store });
		const accepted: string[] = [];
		let checks = 0;
		let cleanup = 0;
		await using owner = context.create({ id: 'save-note' });
		const enriched = context.view(owner, { requestPath: '/notes' });
		const live = resource.implement(Store, {
			create({ ctx }) {
				ctx.defer(() => {
					cleanup++;
				});
				return new Map<string, string>();
			},
		});
		{
			await using clients = resource.create(resource.implementations(live), { ctx: owner, host: {} });
			const ctx = scope(enriched, {
				resources: { collection: clients, allowed: [Store] },
				requirements: {
					interpreters: {
						notes: {
							async apply() {
								checks++;
							},
						},
					},
				},
				effects: {
					effects: [Saved],
					emitter: {
						async emit(_ctx, occurrence) {
							accepted.push(occurrence.key);
						},
					},
				},
			});
			await requirement.check(ctx, [CanSave]);
			const store = await ctx.get(Store);
			store.set('1', 'Remember the photo');
			await effect.emit(ctx, Saved, { id: '1' }, { key: 'save:1' });
			expect(ctx.requestPath).toBe('/notes');
			expect(ctx.signal).toBe(owner.signal);
			expect(store.get('1')).toBe('Remember the photo');
			expect(checks).toBe(1);
			expect(accepted).toEqual(['save:1']);
			expect(ctx.has(Other as unknown as typeof Store)).toBe(false);
			await expect(ctx.get(Other as unknown as typeof Store)).rejects.toBeInstanceOf(
				resource.MissingImplementationError,
			);
			expect(cleanup).toBe(0);
			const inspection = scope(ctx);
			await requirement.check(inspection, [CanSave]);
			await effect.emit(inspection, Saved, { id: '2' }, { key: 'save:2' });
			expect(checks).toBe(2);
			expect(accepted).toEqual(['save:1', 'save:2']);
			expect(inspection.has(Store as never)).toBe(false);
		}
		expect(cleanup).toBe(1);
		expect(owner.signal.aborted).toBe(false);
	});

	it('retains fail-closed requirements and cleanup failures without adding an owner', async () => {
		const denied = requirement.define({ family: 'upload', action: 'admit', definition: { id: 'small', kind: 'rule' } });
		const owner = context.create({ id: 'plain-capabilities' });
		const ctx = scope(owner);
		const cleanup = new Error('Cleanup failed.');
		ctx.defer(() => {
			throw cleanup;
		});
		await expect(requirement.check(ctx, [denied])).rejects.toBeInstanceOf(requirement.UnsupportedRequirementError);
		await expect(owner[Symbol.asyncDispose]()).rejects.toBe(cleanup);
		await expect(ctx[Symbol.asyncDispose]()).rejects.toBe(cleanup);
	});
});

it('keeps detached checks and deliveries with the request that supplied their handlers', async () => {
	await using editor = context.create({ id: 'editor' });
	await using viewer = context.create({ id: 'viewer' });
	const Save = requirement.define({ family: 'notes', action: 'save', definition: { id: 'notes', kind: 'store' } });
	const Saved = effect.define({ id: 'note.saved', value: schema.string() });
	const delivered: string[] = [];
	const first = scope(editor, {
		requirements: requirement.handlers(requirement.handler(Save, () => true)),
		effects: effect.handlers(effect.handler(Saved, (ctx) => {
			delivered.push('first:' + ctx.id);
		})),
	});
	const { check, emit } = first;
	const second = scope(viewer, {
		requirements: requirement.handlers(requirement.handler(Save, () => false)),
		effects: effect.handlers(effect.handler(Saved, (ctx) => {
			delivered.push('second:' + ctx.id);
		})),
	});
	await expect(second.check(Save)).rejects.toBeInstanceOf(requirement.RequirementDeniedError);
	await check(Save);
	await emit(Saved, 'a', { key: 'one' });
	await second.emit(Saved, 'b', { key: 'two' });
	expect(delivered).toEqual(['first:editor', 'second:viewer']);
});

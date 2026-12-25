import { expect } from '@std/expect';
import { describe, it } from 'node:test';
import type { Context } from '@okikio/context';
import { attach, check, define as defineRequirement, scope as requirementScope } from '@okikio/capability/requirement';
import * as schema from '@okikio/schema';
import * as permission from './mod.ts';
/** Supply only the context shape used by permission checks; these inert instants cannot test clock arithmetic. */
function baseContext(id: string): Context {
	return Object.freeze({
		id,
		startedAt: Object.freeze({}) as Temporal.Instant,
		signal: new AbortController().signal,
		clock: Object.freeze({
			now: () => Object.freeze({}) as Temporal.Instant,
			sleep: () => Promise.resolve(),
		}),
	});
}

const TargetSchema = Object.freeze({
	'~standard': Object.freeze({
		version: 1 as const,
		vendor: 'utility-test',
		validate(value: unknown) {
			if (typeof value !== 'object' || value === null || typeof (value as { id?: unknown }).id !== 'string') {
				return { issues: [{ message: 'Expected a target id.' }] };
			}
			return { value: Object.freeze({ id: (value as { id: string }).id.toLowerCase() }) };
		},
	}),
});

const WorkspaceAccess = permission.define({ id: 'workspace.access', description: 'Access one workspace.' });
const ReadAsset = permission.define({ id: 'asset.read', description: 'Read one asset.', target: TargetSchema });
const WriteAsset = permission.define({ id: 'asset.write', description: 'Write one asset.', target: TargetSchema });
const WriteFolder = permission.define({ id: 'folder.write', description: 'Write one folder.', target: TargetSchema });
const ReadOrigin = permission.define({ id: 'origin.read', description: 'Read one origin.', target: TargetSchema });
const UseCredential = permission.define({
	id: 'credential.use',
	description: 'Use one credential.',
	target: TargetSchema,
});
const ReplaceAsset = permission.define({
	id: 'asset.replace',
	description: 'Replace one asset.',
	target: TargetSchema,
});

describe('@okikio/authz/permission definitions', () => {
	it('defines stable metadata and reuses one requirement object per definition', () => {
		const definition = permission.define({ id: 'example', description: 'Example.' });
		expect(definition.kind).toBe('permission');
		expect(permission.require(definition)).toBe(permission.require(definition));
		expect(permission.require(definition)).toMatchObject({ family: 'permission', action: 'require', definition });
	});

	it('derives identifiers and complete requirement catalogs from canonical permissions', () => {
		const read = permission.define({ id: 'reports:read' });
		const write = permission.define({ id: 'reports:write' });
		const definitions = permission.catalog('reports', { Read: read, Write: write });
		const ids = permission.ids(definitions);
		const requirements = permission.requirements(definitions);

		expect(ids).toEqual({ Read: 'reports:read', Write: 'reports:write' });
		expect(requirements.Read).toBe(permission.require(read));
		expect(requirements.Write).toBe(permission.require(write));
		expect(permission.has(definitions, read)).toBe(true);
		expect(permission.get(definitions, write.id)).toBe(write);
		expect(permission.get(definitions, 'missing')).toBeUndefined();
		const selected = permission.select(definitions, ['Write'] as const);
		expect(permission.ids(selected)).toEqual({ Write: 'reports:write' });
		expect(permission.requirements(selected).Write).toBe(requirements.Write);
	});

	it('creates immutable all/any expressions without evaluating them', () => {
		const read = permission.on(ReadAsset, { id: 'A' });
		const write = permission.on(WriteAsset, { id: 'A' });
		const expression = permission.any(permission.all(WorkspaceAccess, read), write);
		expect(expression.kind).toBe('permission-any');
		expect(Object.isFrozen(expression)).toBe(true);
		expect(() => permission.all()).toThrow(TypeError);
		expect(() => permission.any()).toThrow(TypeError);
	});
});

describe('@okikio/authz/permission runtime checks', () => {
	it('rebinds an exact declared permission subset without caching borrower decisions', async () => {
		const observed: string[] = [];
		const checker: permission.PermissionChecker = {
			maximumChecks: 8,
			async check(ctx, requests) {
				observed.push(ctx.id);
				return requests.map(() => ({ allowed: ctx.id === 'alice' }));
			},
		};
		const full = [permission.require(WorkspaceAccess), permission.require(ReadAsset)];
		const subset = [permission.require(WorkspaceAccess)];
		const owner = (actor: string) =>
			requirementScope(baseContext(actor), {
				interpreters: { permission: permission.interpreter(checker) },
				unknown: 'reject',
			});
		const alice = attach(owner('alice'), full);
		expect(attach(alice, full)).toBe(alice);
		expect(attach(alice, subset)).toBe(alice);
		await check(attach(alice, subset), subset);
		await check(attach(alice, full), subset);
		// Subset binding preserves the original reachable target declaration.
		expect(await permission.check(alice, ReadAsset, { id: 'asset' })).toBe(true);
		const bob = attach(owner('bob'), full);
		expect(bob).not.toBe(alice);
		expect(bob.signal).not.toBe(alice.signal);
		await expect(check(attach(bob, subset), subset)).rejects.toBeInstanceOf(permission.PermissionDeniedError);
		expect(observed).toEqual(['alice', 'alice', 'alice', 'bob']);
	});

	it('rejects permission rebinding that expands exact declarations or replaces the evaluator', () => {
		const checker: permission.PermissionChecker = {
			maximumChecks: 8,
			async check(_ctx, requests) {
				return requests.map(() => ({ allowed: true }));
			},
		};
		const replacement: permission.PermissionChecker = {
			maximumChecks: 8,
			async check(_ctx, requests) {
				return requests.map(() => ({ allowed: true }));
			},
		};
		const family = permission.interpreter(checker);
		const ctx = permission.scope(baseContext('rebind'), { permissions: [WorkspaceAccess], checker });
		const Foreign = permission.define({ id: WorkspaceAccess.id, description: 'Same ID, different exact declaration.' });
		const Additional = permission.define({ id: 'rebind.additional', description: 'Undeclared extra authority.' });
		expect(() => family.scope!(ctx, [permission.require(Foreign)])).toThrow(TypeError);
		expect(() => family.scope!(ctx, [permission.require(WorkspaceAccess), permission.require(Additional)])).toThrow(
			TypeError,
		);
		expect(() => permission.interpreter(replacement).scope!(ctx, [permission.require(WorkspaceAccess)])).toThrow(
			TypeError,
		);
		// The explicit public scope operation still forbids nesting/replacement.
		expect(() => permission.scope(ctx, { permissions: [WorkspaceAccess], checker })).toThrow(TypeError);
		expect(family.scope!(ctx, [permission.require(WorkspaceAccess)])).toBe(ctx);
	});

	it('refuses a requirement that carries a copied permission object', () => {
		const family = permission.interpreter();
		const copy = defineRequirement({ family: 'permission', action: 'require', definition: { ...WorkspaceAccess } });
		expect(() => family.scope!(baseContext('lookalike'), [copy])).toThrow(/Invalid permission requirement/);
	});

	it('validates targets and evaluates a composite expression with one provider call', async () => {
		const base = baseContext('permission-composite');
		let calls = 0;
		let received: readonly permission.PermissionRequest[] = [];
		const ctx = permission.scope(base, {
			permissions: [WorkspaceAccess, ReadAsset, WriteAsset],
			checker: {
				maximumChecks: 20,
				async check(_ctx, requests) {
					calls++;
					received = requests;
					return requests.map((request) =>
						Object.freeze({
							allowed: request.definition !== WriteAsset,
						})
					);
				},
			},
		});

		const allowed = await permission.check(
			ctx,
			permission.all(
				WorkspaceAccess,
				permission.any(
					permission.on(ReadAsset, { id: 'ASSET-1' }),
					permission.on(WriteAsset, { id: 'ASSET-1' }),
				),
			),
		);

		expect(allowed).toBe(true);
		expect(calls).toBe(1);
		expect(received).toHaveLength(3);
		expect(received[1]?.target).toEqual({ id: 'asset-1' });
	});

	it('supports direct check and assert calls with schema-inferred targets', async () => {
		const base = baseContext('permission-direct');
		const ctx = permission.scope(base, {
			permissions: [ReadAsset, WriteAsset],
			checker: {
				maximumChecks: 10,
				async check(_ctx, requests) {
					return requests.map((request) => ({ allowed: request.definition === ReadAsset }));
				},
			},
		});

		expect(await permission.check(ctx, ReadAsset, { id: 'ASSET-2' })).toBe(true);
		expect(await permission.check(ctx, WriteAsset, { id: 'ASSET-2' })).toBe(false);
		await expect(permission.assert(ctx, ReadAsset, { id: 'ASSET-2' })).resolves.toBeUndefined();
		await expect(permission.assert(ctx, WriteAsset, { id: 'ASSET-2' })).rejects.toMatchObject({
			name: 'PermissionDeniedError',
			denied: [WriteAsset],
		});
	});

	it('evaluates a realistic media import permission set in one logical provider call', async () => {
		const base = baseContext('permission-media-import');
		let calls = 0;
		let count = 0;
		const ctx = permission.scope(base, {
			permissions: [WorkspaceAccess, WriteFolder, ReadOrigin, UseCredential, ReplaceAsset],
			checker: {
				maximumChecks: 100,
				async check(_ctx, requests) {
					calls++;
					count = requests.length;
					return requests.map(() => ({ allowed: true }));
				},
			},
		});

		const access = permission.all(
			WorkspaceAccess,
			permission.on(WriteFolder, { id: 'downloads' }),
			...Array.from({ length: 6 }, (_, index) => permission.on(ReadOrigin, { id: `origin-${index}` })),
			...Array.from({ length: 3 }, (_, index) => permission.on(UseCredential, { id: `credential-${index}` })),
			...Array.from({ length: 9 }, (_, index) => permission.on(ReplaceAsset, { id: `asset-${index}` })),
		);

		await expect(permission.assert(ctx, access)).resolves.toBeUndefined();
		expect(calls).toBe(1);
		expect(count).toBe(20);
	});

	it('batches leaves from several composite expressions in one provider call', async () => {
		const base = baseContext('permission-composite-batch');
		let calls = 0;
		const ctx = permission.scope(base, {
			permissions: [WorkspaceAccess, ReadAsset, WriteAsset],
			checker: {
				maximumChecks: 20,
				async check(_ctx, requests) {
					calls++;
					return requests.map((request) => ({ allowed: request.definition !== WriteAsset }));
				},
			},
		});

		const decisions = await permission.batch(ctx, [
			permission.all(
				permission.on(ReadAsset, { id: 'ASSET-1' }),
				WorkspaceAccess,
			),
			permission.any(
				permission.on(WriteAsset, { id: 'ASSET-2' }),
				permission.on(ReadAsset, { id: 'ASSET-2' }),
			),
		]);

		expect(calls).toBe(1);
		expect(decisions).toEqual([true, true]);
	});

	it('evaluates hundreds of independent checks in one logical batch', async () => {
		const base = baseContext('permission-bulk');
		let calls = 0;
		const ctx = permission.scope(base, {
			permissions: [ReadAsset],
			checker: {
				maximumChecks: 1_000,
				async check(_ctx, requests) {
					calls++;
					return requests.map((request) => ({
						allowed: Number((request.target as { id: string }).id.split('-').at(-1)) % 2 === 0,
					}));
				},
			},
		});
		const checks = Array.from({ length: 200 }, (_, index) => permission.on(ReadAsset, { id: `ASSET-${index}` }));
		const decisions = await permission.batch(ctx, checks);

		expect(calls).toBe(1);
		expect(decisions).toHaveLength(200);
		expect(decisions[0]).toBe(true);
		expect(decisions[1]).toBe(false);
		expect(decisions[198]).toBe(true);
		expect(decisions[199]).toBe(false);
	});

	it('supports a realistic 1,000-object authorization batch without serial provider calls', async () => {
		const base = baseContext('permission-thousand');
		let calls = 0;
		const ctx = permission.scope(base, {
			permissions: [ReadAsset],
			checker: {
				maximumChecks: 1_000,
				async check(_ctx, requests) {
					calls++;
					return requests.map(() => ({ allowed: true }));
				},
			},
		});
		const checks = Array.from({ length: 1_000 }, (_, index) => permission.on(ReadAsset, { id: `asset-${index}` }));

		const decisions = await permission.batch(ctx, checks);
		expect(calls).toBe(1);
		expect(decisions).toHaveLength(1_000);
		expect(decisions.every(Boolean)).toBe(true);
	});

	it('fails before provider work for undeclared permissions and invalid targets', async () => {
		const base = baseContext('permission-guard');
		let calls = 0;
		const checker: permission.PermissionChecker = {
			maximumChecks: 10,
			async check(_ctx, requests) {
				calls++;
				return requests.map(() => ({ allowed: true }));
			},
		};
		const ctx = permission.scope(base, { permissions: [ReadAsset], checker });

		await expect(permission.check(ctx, WriteAsset, { id: 'asset-1' })).rejects.toBeInstanceOf(
			permission.UndeclaredPermissionError,
		);
		await expect(permission.check(ctx, ReadAsset, { id: 42 } as never)).rejects.toThrow();
		expect(calls).toBe(0);
	});

	it('enforces the explicit logical batch limit', async () => {
		const base = baseContext('permission-limit');
		const ctx = permission.scope(base, {
			permissions: [ReadAsset],
			checker: {
				maximumChecks: 2,
				async check(_ctx, requests) {
					return requests.map(() => ({ allowed: true }));
				},
			},
		});
		await expect(permission.batch(ctx, [
			permission.on(ReadAsset, { id: '1' }),
			permission.on(ReadAsset, { id: '2' }),
			permission.on(ReadAsset, { id: '3' }),
		])).rejects.toMatchObject({ name: 'PermissionCheckLimitError', count: 3, maximum: 2 });
	});

	it('combines per-check provider errors without weakening explicit allow or deny branches', async () => {
		const base = baseContext('permission-partial-errors');
		const providerError = new Error('one policy shard unavailable');
		const ctx = permission.scope(base, {
			permissions: [WorkspaceAccess, ReadAsset],
			checker: {
				maximumChecks: 4,
				async check(_ctx, requests) {
					return requests.map((request) =>
						request.definition === WorkspaceAccess
							? { error: providerError }
							: { allowed: (request.target as { id: string }).id !== 'deny' }
					);
				},
			},
		});

		expect(
			await permission.check(
				ctx,
				permission.any(
					WorkspaceAccess,
					permission.on(ReadAsset, { id: 'allow' }),
				),
			),
		).toBe(true);
		expect(
			await permission.check(
				ctx,
				permission.all(
					WorkspaceAccess,
					permission.on(ReadAsset, { id: 'deny' }),
				),
			),
		).toBe(false);
		await expect(permission.assert(
			ctx,
			permission.any(
				WorkspaceAccess,
				permission.on(ReadAsset, { id: 'allow' }),
			),
		)).resolves.toBeUndefined();
		await expect(permission.assert(
			ctx,
			permission.all(
				WorkspaceAccess,
				permission.on(ReadAsset, { id: 'deny' }),
			),
		)).rejects.toMatchObject({
			name: 'PermissionDeniedError',
			denied: [ReadAsset],
		});
		await expect(permission.check(
			ctx,
			permission.any(
				WorkspaceAccess,
				permission.on(ReadAsset, { id: 'deny' }),
			),
		)).rejects.toMatchObject({
			name: 'PermissionEvaluationError',
			definition: WorkspaceAccess,
			cause: providerError,
		});
	});

	it('does not convert provider faults or malformed results into denials', async () => {
		const base = baseContext('permission-fault');
		const failure = new Error('authorization provider unavailable');
		const faulted = permission.scope(base, {
			permissions: [WorkspaceAccess],
			checker: {
				maximumChecks: 1,
				async check() {
					throw failure;
				},
			},
		});
		await expect(permission.check(faulted, WorkspaceAccess)).rejects.toBe(failure);

		const malformed = permission.scope(base, {
			permissions: [WorkspaceAccess],
			checker: {
				maximumChecks: 1,
				async check() {
					return [];
				},
			},
		});
		await expect(permission.check(malformed, WorkspaceAccess)).rejects.toBeInstanceOf(
			permission.PermissionDecisionError,
		);
	});

	it('does not call the evaluator after execution cancellation', async () => {
		const controller = new AbortController();
		controller.abort('request closed');
		const base = Object.freeze({ ...baseContext('permission-cancelled'), signal: controller.signal });
		let calls = 0;
		const ctx = permission.scope(base, {
			permissions: [WorkspaceAccess],
			checker: {
				maximumChecks: 1,
				async check() {
					calls++;
					return [{ allowed: true }];
				},
			},
		});

		await expect(permission.check(ctx, WorkspaceAccess)).rejects.toMatchObject({ name: 'ContextCancelledError' });
		expect(calls).toBe(0);
	});

	it('fails closed when no evaluator is configured', async () => {
		const base = baseContext('permission-unconfigured');
		const ctx = permission.scope(base, { permissions: [WorkspaceAccess] });
		await expect(permission.check(ctx, WorkspaceAccess)).rejects.toBeInstanceOf(
			permission.MissingPermissionCheckerError,
		);
	});

	it('narrows a request to its exact definition, not to another one with the same id', async () => {
		const target = schema.object({ id: schema.string() });
		const Read = permission.define({ id: 'document.read', target });
		const Lookalike = permission.define({ id: 'document.read', target });
		const seen: boolean[] = [];
		const ctx = permission.scope(baseContext('matches'), {
			permissions: [Read],
			checker: {
				maximumChecks: 1,
				async check(_ctx, requests) {
					return requests.map((request) => {
						seen.push(permission.matches(request, Read), permission.matches(request, Lookalike));
						return { allowed: permission.matches(request, Read) && request.target.id === 'open' };
					});
				},
			},
		});
		expect(await permission.check(ctx, Read, { id: 'open' })).toBe(true);
		expect(await permission.check(ctx, Read, { id: 'closed' })).toBe(false);
		expect(seen).toEqual([true, false, true, false]);
	});
});

import { expect } from '@std/expect';
import { describe, it } from 'node:test';
import * as context from '@okikio/context';
import * as requirement from './mod.ts';

const Network = Object.freeze({ kind: 'permission', id: 'network', description: 'Network access.' });

describe('@okikio/capability/requirement', () => {
	it('rejects duplicate bindings and missing rules even within a configured family', async () => {
		await using owner = context.create({ id: 'network' });
		const Read = requirement.define({ family: 'network', action: 'read', definition: Network });
		const Write = requirement.define({ family: 'network', action: 'write', definition: Network });
		const Copy = requirement.define({ family: 'network', action: 'read', definition: { ...Network } });
		let calls = 0;
		const bound = requirement.handler(Read, (_ctx, entry) => {
			calls++;
			const action: 'read' = entry.action;
			return action === 'read';
		});
		expect(() => requirement.handlers(bound, bound)).toThrow(TypeError);
		const ctx = requirement.scope(owner, requirement.handlers(bound));
		await requirement.check(ctx, Read);
		await expect(requirement.check(ctx, [Read, Write])).rejects.toBeInstanceOf(requirement.UnsupportedRequirementError);
		expect(calls).toBe(1);
		for (const missing of [Write, Copy]) {
			await expect(requirement.check(ctx, missing)).rejects.toBeInstanceOf(requirement.UnsupportedRequirementError);
			const report = await requirement.explain(ctx, [missing], { mode: 'inspect', maximumRequirements: 1 });
			expect(report[0]?.outcome).toBe('unsupported');
		}
	});

	it('requires a true decision, preserves provider failures and stops on cancellation', async () => {
		await using owner = context.create({ id: 'network' });
		const Read = requirement.define({ family: 'network', action: 'read', definition: Network });
		const Write = requirement.define({ family: 'network', action: 'write', definition: Network });
		const fault = new Error('Account unavailable');
		const broken = requirement.handler(Read, () => {
			throw fault;
		});
		await expect(requirement.check(requirement.scope(owner, requirement.handlers(broken)), Read)).rejects.toBe(fault);
		const invalid = requirement.handler(Read, () => 'yes' as never);
		await expect(requirement.check(requirement.scope(owner, requirement.handlers(invalid)), Read)).rejects
			.toBeInstanceOf(requirement.RequirementDeniedError);
		const refused = requirement.scope(owner, requirement.handlers(requirement.handler(Read, () => false)));
		const report = await requirement.explain(refused, [Read], { mode: 'apply', maximumRequirements: 1 });
		expect(report[0]?.outcome).toBe('denied');
		let writes = 0;
		const cancel = requirement.handler(Read, () => {
			context.cancel(owner, fault);
			return true;
		});
		const write = requirement.handler(Write, () => {
			writes++;
			return true;
		});
		const ctx = requirement.scope(owner, requirement.handlers(cancel, write));
		await expect(requirement.check(ctx, [Read, Write])).rejects.toBeInstanceOf(context.ContextCancelledError);
		expect(owner.signal.reason).toBe(fault);
		expect(writes).toBe(0);
	});

	it('defines and documents provider-neutral requirement metadata', () => {
		const value = requirement.define({ family: 'permission', action: 'require', definition: Network });
		expect(requirement.define({ family: 'permission', action: 'require', definition: Network })).toBe(value);
		expect(value.id).toBe('["permission","require","permission","network"]');
		expect(requirement.document(value)).toEqual([{
			id: '["permission","require","permission","network"]',
			family: 'permission',
			action: 'require',
			definition: 'network',
			definitionKind: 'permission',
		}]);
	});

	it('projects one semantic family without interpreting it', () => {
		const permission = requirement.define({ family: 'permission', action: 'require', definition: Network });
		const meter = requirement.define({ family: 'meter', action: 'record', definition: { kind: 'meter', id: 'bytes' } });
		expect(requirement.family([permission, meter], 'permission')).toEqual([permission]);
	});
});

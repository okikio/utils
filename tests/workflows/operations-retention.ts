import '@okikio/duration/polyfill';
import '@okikio/dispose/polyfill';
import { it } from 'node:test';
import { expect } from '@std/expect';
import * as workflow from '@okikio/workflow';
import { encode, identity } from '@okikio/workflow/execution';
import { Engine } from './scenarios/events.ts';
import { Work } from './scenarios/execution.ts';
import { age, control, count, fixture, policy, sql, success } from './operations-fixture.ts';

/** Register the operations retention cases in the parent suite. */
export function registerCases() {
	it('deletes at most the requested total rows, preserves domain writes, and releases deduplication only after pruning', async (t) => {
		const { store, client, host, namespace } = await fixture(t);
		const jobs = store.jobs(policy);
		const request = { scope: 'ops', key: 'retained', input: { value: 7 } };
		let writes = 0;
		const save = () =>
			jobs.transaction(request, async ({ input, submit }) => {
				writes++;
				return await submit(Work, input);
			});
		const ref = await save();
		const job = (await store.take(host, [identity(Work)]))!;
		await store.transaction(
			job.claim,
			{ key: 'domain', input: 7, result: Work.result },
			async (transaction, receipt) => {
				await transaction`insert into operations_business values(${namespace},7)`;
				return await receipt.save(7);
			},
		);
		await client.pause(ref, control(0));
		await store.report!(job.claim, { id: 'operations.progress', key: 'last', value: 7 }, 1);
		await store.complete(job, success(7), 'permanent');
		expect(await client.trigger(Work, { value: 7 }, { scope: 'ops', key: 'retained' })).toEqual(ref);
		expect(await store.prune({ limit: 1000 })).toMatchObject({ deleted: 0 });
		await age(ref);
		let remaining = await count(namespace), passes = 0;
		while (remaining > 0) {
			const pruned = await store.prune({ limit: 1 });
			const after = await count(namespace);
			expect(pruned.deleted).toBe(remaining - after);
			expect(pruned.deleted).toBeGreaterThan(0);
			expect(pruned.deleted).toBe(1);
			if (after > 0) expect(await save()).toEqual(ref);
			expect(writes).toBe(1);
			expect(pruned.more).toBe(after > 0);
			remaining = after;
			if (++passes > 20) throw new Error('Retention did not make bounded progress.');
		}
		expect((await sql`select value from operations_business where namespace=${namespace}`)[0]!.value).toBe(7);
		await expect(store.get(ref)).rejects.toMatchObject({ code: 'not_found' });
		const repeated = await save();
		expect(writes).toBe(2);
		expect(repeated.id).not.toBe(ref.id);
	});
	it('rolls back a retention pass if an application foreign key still requires the run', async (t) => {
		const { store, client, host, namespace } = await fixture(t);
		const ref = await client.trigger(Work, { value: 1 }, { scope: 'ops', key: 'domain-reference' });
		await store.complete((await store.take(host, [identity(Work)]))!, success(1), 'permanent');
		await age(ref);
		t.after(() => sql`drop table if exists operations_reference`);
		await sql`create table operations_reference(namespace text,run uuid,foreign key(namespace,run) references utils_workflow.runs(namespace,id))`;
		await sql`insert into operations_reference values(${namespace},${ref.id})`;
		const before = await count(namespace);
		await expect(store.prune({ limit: 1000 })).rejects.toMatchObject({ code: '23503' });
		expect(await count(namespace)).toBe(before);
		expect((await store.get(ref)).state).toBe('completed');
		await sql`delete from operations_reference where namespace=${namespace}`;
		expect(await store.prune({ limit: 1000 })).toMatchObject({ runs: 1, families: 1, more: false });
	});
	for (const longest of ['dedupeMs', 'resultsMs', 'auditMs'] as const) {
		it(`preserves a terminal family for its full ${longest} window measured from completion`, async (t) => {
			const selected = workflow.PolicySchema.parse({
				...policy,
				retention: { dedupeMs: 1, resultsMs: 1, auditMs: 1, [longest]: 60_000 },
			});
			const { store, client, host, namespace } = await fixture(t, selected);
			const ref = await client.trigger(Work, { value: 1 }, { scope: 'ops', key: longest });
			await sql`update utils_workflow.runs set created=clock_timestamp()-interval '1 year' where namespace=${namespace} and id=${ref.id}`;
			await store.complete((await store.take(host, [identity(Work)]))!, success(1), 'permanent');
			await age(ref, 1000);
			expect(await store.prune({ limit: 1000 })).toMatchObject({ deleted: 0, more: false });
			await age(ref);
			expect((await store.prune({ limit: 1000 })).families).toBe(1);
		});
	}
	it('isolates admission quotas by namespace and policy version while serializing concurrent acceptance', async (t) => {
		const selected = workflow.PolicySchema.parse({ ...policy, limits: { ...policy.limits, pendingRoots: 1 } });
		const { store, client, host } = await fixture(t, selected);
		const ref = await client.trigger(Work, { value: 1 }, { scope: 'one', key: 'active' });
		expect(await client.trigger(Work, { value: 1 }, { scope: 'one', key: 'active' })).toEqual(ref);
		await expect(client.trigger(Work, { value: 2 }, { scope: 'one', key: 'active' }))
			.rejects.toMatchObject({ code: 'admission_conflict' });
		await expect(client.trigger(Work, { value: 2 }, { scope: 'another-scope', key: 'full' }))
			.rejects.toMatchObject({ code: 'admission_capacity' });
		const otherPolicy = workflow.client({
			store,
			policy: workflow.PolicySchema.parse({ ...selected, id: 'operations.other-policy' }),
		});
		const otherVersion = workflow.client({
			store,
			policy: workflow.PolicySchema.parse({ ...selected, version: 'other-version' }),
		});
		await otherPolicy.trigger(Work, { value: 3 }, { scope: 'one', key: 'other-policy' });
		await otherVersion.trigger(Work, { value: 4 }, { scope: 'one', key: 'other-version' });
		const elsewhere = await fixture(t, selected);
		await elsewhere.client.trigger(Work, { value: 5 }, { scope: 'one', key: 'active' });
		const active = (await store.take(host, [identity(Work)]))!;
		expect(active.ref.id).toBe(ref.id);
		await store.complete(active, success(1), 'permanent');
		const competing = await Promise.allSettled([
			client.trigger(Work, { value: 6 }, { scope: 'one', key: 'next-a' }),
			client.trigger(Work, { value: 7 }, { scope: 'one', key: 'next-b' }),
		]);
		expect(competing.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
		const rejected = competing.find((result) => result.status === 'rejected');
		expect(rejected?.status).toBe('rejected');
		if (rejected?.status === 'rejected') expect(rejected.reason).toMatchObject({ code: 'admission_capacity' });
	});
	it('protects a family reservation and retention until every child finishes, charging each family once', async (t) => {
		const Child = workflow.define({ id: 'operations.child', version: '1', input: Work.input, result: Work.result });
		const Parent = workflow.define({
			id: 'operations.parent',
			version: '1',
			input: Work.input,
			result: Work.result,
			workflows: [Child],
		});
		const selected = workflow.PolicySchema.parse({
			...policy,
			limits: { ...policy.limits, pendingRoots: 2, pendingChildren: 1 },
			workflows: [{
				definition: Parent,
				maxInstructions: 2,
				maximumChildren: 1,
				children: [{ definition: Child, maximum: 1 }],
				requires: ['workflow.children'],
			}, { definition: Child, maxInstructions: 1, requires: [] }],
		});
		const { store, client, host: activityHost } = await fixture(t, selected);
		const host = await store.register('family', [identity(Parent), identity(Child)], Engine.id, {
			activations: 2,
			activities: 1,
		}, 60_000);
		t.after(() => store.leave(host));
		const ref = await client.trigger(Parent, { value: 1 }, { scope: 'ops', key: 'parent' });
		const parent = (await store.activate(host, [identity(Parent)]))!;
		await store.instruction(parent, {
			type: 'child-workflow',
			path: '0:',
			fingerprint: 'child',
			definition: identity(Child),
			input: encode({ value: 1 }, 1024),
			discard: true,
			cancellation: 'independent',
		}, { park: false });
		// The advancing root and its live child consume one root slot, not two.
		const independent = await client.trigger(Work, { value: 2 }, { scope: 'ops', key: 'independent' });
		const activity = (await store.take(activityHost, [identity(Work)]))!;
		expect(activity.ref.id).toBe(independent.id);
		await store.complete(activity, success(2), 'permanent');
		await store.finish(parent, success(1), 1);
		await expect(client.trigger(Parent, { value: 3 }, { scope: 'ops', key: 'next-parent' }))
			.rejects.toMatchObject({ code: 'admission_capacity' });
		await age(ref);
		expect(await store.prune({ limit: 1000 })).toMatchObject({ deleted: 0 });
		const child = (await store.activate(host, [identity(Child)]))!;
		await store.block(child, 'intentional test repair');
		expect(await store.prune({ limit: 1000 })).toMatchObject({ deleted: 0 });
		await store.repair(child.ref, {
			actor: 'operations-test',
			reason: 'Ready to finish.',
			epoch: child.claim.epoch,
			attempts: 1,
		});
		const resumed = (await store.activate(host, [identity(Child)]))!;
		await store.finish(resumed, success(1), 0);
		// Terminal evidence still exists, but it no longer holds the family's child reservation.
		expect((await client.trigger(Parent, { value: 3 }, { scope: 'ops', key: 'next-parent' })).id).not.toBe(ref.id);
		expect(await store.prune({ limit: 1000 })).toMatchObject({ deleted: 0 });
		await age(ref);
		expect(await store.prune({ limit: 1000 })).toMatchObject({ runs: 2, families: 1, more: false });
	});
	it('serializes competing pruners, enforces budgets, and leaves other namespaces untouched', async (t) => {
		const { store, client, host, namespace } = await fixture(t);
		for (let index = 0; index < 4; index++) {
			const ref = await client.trigger(Work, { value: index }, { scope: 'ops', key: `prune:${index}` });
			await store.complete((await store.take(host, [identity(Work)]))!, success(index), 'permanent');
			await age(ref);
		}
		const other = await fixture(t);
		const ref = await other.client.trigger(Work, { value: 9 }, { scope: 'ops', key: 'keep' });
		await other.store.complete((await other.store.take(other.host, [identity(Work)]))!, success(9), 'permanent');
		await age(ref);
		const beforeOther = await count(other.namespace), before = await count(namespace);
		const results = await Promise.all([store.prune({ limit: 17 }), store.prune({ limit: 17 })]);
		for (const result of results) expect(result.deleted).toBeLessThanOrEqual(17);
		expect(results.reduce((sum, value) => sum + value.deleted, 0)).toBe(before - await count(namespace));
		expect(await count(other.namespace)).toBe(beforeOther);
		for (const invalid of [0, -1, 1001, 1.5, NaN]) {
			await expect(store.prune({ limit: invalid })).rejects.toBeInstanceOf(RangeError);
		}
	});
}

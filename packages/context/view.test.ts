import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import * as context from './mod.ts';
import { noop } from '@okikio/telemetry/instrument';

describe('context views retain source capabilities', () => {
	it('closes the same owner once when an extension leaves an await using block', async () => {
		expect(context.with).toBe(context.extend);
		let closes = 0;
		let completed = false;
		await using request = context.create({ id: 'upload' });
		request.defer(() => {
			closes++;
		});
		const count = request.use(context.state.create(0));
		{
			await using worker = context.with(request, { progress: count.reader });
			worker.progress.changes.subscribe({
				complete: () => {
					completed = true;
				},
			});
			count.set(2);
			expect(worker.progress.get()).toBe(2);
			expect('set' in worker.progress).toBe(false);
			expect(request.signal.aborted).toBe(false);
		}
		await request.closed;
		expect(request.signal.aborted).toBe(true);
		expect(count.closed).toBe(true);
		expect(completed).toBe(true);
		await request[Symbol.asyncDispose]();
		expect(closes).toBe(1);
	});

	it('forwards a deep extension directly to the original getter and ordinary method', async () => {
		await using request = context.create({ id: 'chain' });
		class Source {
			#value = 3;
			get amount() {
				return this.#value;
			}
			read() {
				return this.#value;
			}
		}
		const first = context.extend(request, new Source());
		let last = first;
		for (let i = 0; i < 5000; i++) last = context.extend(last, { step: i });
		expect(last.read).toBe(first.read);
		expect(last.read()).toBe(3);
		expect(last.amount).toBe(3);
		context.cancel(last);
		expect(request.signal.aborted).toBe(true);
	});

	it('extends a request without copying resources or changing its fields', async () => {
		expect(context.extend).toBe(context.view);
		let closed = 0;
		{
			await using request = context.create({ id: 'invoice' });
			const account = context.extend(request, {
				locale: 'en',
				cache: new Map<string, string>(),
				language: context.method((ctx: context.Context & { locale: string }) => ctx.locale),
			});
			const email = context.extend(account, { locale: 'fr' });
			const { language } = email;
			expect(language()).toBe('fr');
			expect(account.language()).toBe('en');
			expect('locale' in request).toBe(false);
			expect(email.cache).toBe(account.cache);
			expect(email.signal).toBe(request.signal);
			expect(email.clock).toBe(request.clock);
			expect(Object.isFrozen(email)).toBe(true);
			email.defer(() => {
				closed++;
			});
			expect(closed).toBe(0);
		}
		expect(closed).toBe(1);
	});

	it('rejects lifetime overrides even from untyped callers', async () => {
		await using owner = context.create({ id: 'protected' });
		for (const fields of [{ id: 'other' }, { signal: new AbortController().signal }, { defer() {} }]) {
			expect(() => Reflect.apply(context.extend, undefined, [owner, fields])).toThrow(TypeError);
		}
	});

	it('borrows instrumentation across local children and restores it explicitly', async () => {
		await using parent = context.create({ id: 'instrumented-context', instrument: noop });
		await using child = context.child(parent);
		const view = context.view(child, { label: 'observed' });
		expect(parent.instrument).toBe(noop);
		expect(child.instrument).toBe(noop);
		expect(view.instrument).toBe(noop);
		const saved = context.snapshot(view);
		expect(Object.hasOwn(saved, 'instrument')).toBe(false);
		await using restored = context.restore(saved);
		await using observed = context.restore(saved, { instrument: noop });
		expect(restored.instrument).toBe(undefined);
		expect(observed.instrument).toBe(noop);
	});

	it('delegates inherited getters, private-field methods, non-enumerable data and symbols', async () => {
		await using owned = context.create({ id: 'class-view' });
		const symbol = Symbol('capability');
		class Capability {
			#value = 3;
			get amount() {
				return this.#value;
			}
			increment() {
				return ++this.#value;
			}
		}
		const base = Object.assign(new Capability(), owned);
		Object.defineProperty(base, 'hidden', { value: 'present', enumerable: false });
		Object.defineProperty(base, symbol, { value: 7 });
		const view = context.view(base, { label: 'read' as const });
		expect(view.amount).toBe(3);
		expect(view.increment()).toBe(4);
		expect(view.amount).toBe(4);
		expect(Reflect.get(view, 'hidden')).toBe('present');
		expect(Reflect.get(view, symbol)).toBe(7);
		expect(view.increment).toBe(view.increment);
		expect(Object.isFrozen(view)).toBe(true);
		expect(Object.keys(view)).not.toContain('hidden');
	});

	it('delegates extension getters and supports explicit shallow capability overrides', async () => {
		await using owned = context.create({ id: 'extension-view' });
		let reads = 0;
		const extension = {
			get value() {
				reads++;
				return reads;
			},
		};
		const view = context.view(owned, extension);
		expect(reads).toBe(0);
		expect(view.value).toBe(1);
		expect(view.value).toBe(2);
		const replaced = context.view(view, { value: 'replacement' });
		expect(replaced.value).toBe('replacement');
		const text: string = replaced.value;
		void text;
		const nested = context.view(view, { other: true });
		expect(nested.value).toBe(3);
		context.cancel(nested, 'finished');
		expect(owned.signal.aborted).toBe(true);
	});
});

it('calls a detached method without reading an application-defined bind property', async () => {
	await using request = context.create({ id: 'page' });
	const fields = {
		site: 'docs',
		read() {
			return this.site;
		},
	};
	Object.defineProperty(fields.read, 'bind', {
		get() {
			throw new Error('Do not access this property.');
		},
	});
	const first = context.with(request, fields);
	const next = context.with(first, { site: 'preview' });
	const { read } = next;
	expect(read).toBe(first.read);
	expect(read()).toBe('docs');
});

it('keeps independent receivers for getters returning one shared function', async () => {
	await using request = context.create({ id: 'hosts' });
	function site(this: { name: string }) {
		return this.name;
	}
	const first = context.with(request, {
		name: 'first',
		get readFirst() {
			return site;
		},
	});
	const second = context.with(first, {
		name: 'second',
		get readSecond() {
			return site;
		},
	});
	const both = context.with(second, { label: 'links' });
	expect(both.readFirst()).toBe('first');
	expect(both.readSecond()).toBe('second');
	expect(both.readSecond).toBe(both.readSecond);
});

it('preserves explicit receivers while supporting detached calls on a view', async () => {
	await using owner = context.create({ id: 'receiver' });
	class Counter {
		#count: number;
		constructor(value: number) {
			this.#count = value;
		}
		read() {
			return this.#count;
		}
	}
	const view = context.with(owner, new Counter(1));
	const { read } = view;
	const other = new Counter(2);
	expect(read()).toBe(1);
	expect(view.read()).toBe(1);
	expect(read.call(other)).toBe(2);
	expect(read.apply(other, [])).toBe(2);
});

function label(view: context.Context & { locale: string }, name: string): string {
	return [view.locale, name].join('/');
}

it('resolves inherited operations on the latest receiver and keeps borrowed cells open', async () => {
	expect(context.clone).toBe(context.child);
	using borrowed = context.state.create(0);
	const owned = context.state.create(0);
	{
		await using request = context.create({ id: 'request' });
		expect(request.wrap).toBe(request.use);
		const first = request.with({ locale: 'en', label: context.method(label), plain: label });
		const second = first.extend({ pages: request.wrap(owned) }).with({ locale: 'fr' as const, borrowed });
		const locale: 'fr' = second.locale;
		expect(second.label('home')).toBe(locale + '/home');
		expect(second.plain(first, 'home')).toBe('en/home');
		expect(first.label('home')).toBe('en/home');
		second.pages.set(3);
		second.borrowed.set(1);
		{
			await using subtask = context.clone(second);
			expect('pages' in subtask).toBe(false);
			expect(subtask.signal).not.toBe(second.signal);
		}
		expect(owned.closed).toBe(false);
		expect(owned.reader.get()).toBe(3);
		if (second.signal.aborted) {
			// @ts-expect-error inherited label requires a string
			second.with({ locale: 42 });
			// @ts-expect-error lifetime methods cannot be replaced
			second.extend({ wrap: 0 });
		}
	}
	expect(owned.closed).toBe(true);
	expect(borrowed.closed).toBe(false);
});

it('shares original cleanup functions across extensions while clones own their cleanup', async () => {
	await using owner = context.create({ id: 'upload' });
	const step = owner.with({ page: 1 }).extend({ page: 2 });
	expect(step.wrap).toBe(owner.wrap);
	expect(step.use).toBe(step.wrap);
	expect(step.defer).toBe(owner.defer);
	expect(step.adopt).toBe(owner.adopt);
	expect(step[Symbol.asyncDispose]).toBe(owner[Symbol.asyncDispose]);
	const { wrap } = step;
	const count = wrap(context.state.create(0));
	{
		await using clone = context.clone(step);
		expect(clone.wrap).not.toBe(wrap);
	}
	expect(count.closed).toBe(false);
	await owner[Symbol.asyncDispose]();
	expect(count.closed).toBe(true);
});

it('keeps plain arguments explicit when the same function is also a context method', async () => {
	function label(view: context.Context & { site: string }, page: number) {
		return view.site + '/' + page;
	}
	await using request = context.create({ id: 'links' });
	const live = request.with({ site: 'live', label, link: context.method(label) });
	const preview = live.with({ site: 'preview' });
	expect(preview.label(live, 2)).toBe('live/2');
	expect(preview.link(2)).toBe('preview/2');
	expect(live.link(2)).toBe('live/2');
});

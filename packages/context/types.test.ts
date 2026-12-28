import * as context from './mod.ts';

/** Compile-time consumer examples for the context view and timer surface. */
async function contextTypes(): Promise<void> {
	await using ctx = context.create({ id: 'type-test' });
	const account = context.extend(ctx, { actorId: 'actor-1' as const, locale: 'en' });
	const email = context.extend(account, {
		locale: 'fr' as const,
		greet: context.method((current: context.Context & { locale: string }, name: string) =>
			current.locale === 'fr' ? 'Bonjour ' + name : 'Hello ' + name
		),
	});
	const actor: 'actor-1' = email.actorId;
	const locale: 'fr' = email.locale;
	const greeting: string = email.greet('Ada');
	const replaced = context.extend(email, { actorId: 42 });
	const id: number = replaced.actorId;
	const same: typeof context.view = context.extend;
	const withLocale = context.with(ctx, { locale: 'fr' as const });
	const french: 'fr' = withLocale.locale;
	const text = context.method((current: context.Context & { locale: string }) => current.locale.toUpperCase());
	// @ts-expect-error This method needs a locale before a caller can use it.
	context.extend(ctx, { text });
	// @ts-expect-error An inherited method still needs a string locale.
	context.with(email, { locale: 42 });
	const changed = context.with(email, { locale: 42, greet: () => 123 });
	const number: number = changed.greet();
	const count = ctx.use(context.state.create(0));
	const upload = context.extend(ctx, { progress: count.reader });
	// @ts-expect-error Borrowing a reader never grants writes.
	upload.progress.set(1);
	void [french, number];
	void [actor, locale, greeting, id, same];

	// @ts-expect-error The original context has no application fields.
	void ctx.actorId;
	// @ts-expect-error An override replaces the old type.
	const old: 'actor-1' = replaced.actorId;
	void old;
	// @ts-expect-error Added properties are read-only even when the value matches.
	email.locale = 'fr';
	// @ts-expect-error Only the name remains after binding the context.
	email.greet(42);
	// @ts-expect-error Extended contexts share the owner's cancellation signal.
	context.extend(ctx, { signal: new AbortController().signal });
	// @ts-expect-error Cleanup belongs to the original owner.
	context.extend(ctx, { defer: () => {} });

	// Existing context fields are framework-owned and cannot be replaced by a view.
	// @ts-expect-error Context views cannot replace the stable operation ID.
	context.view(ctx, { id: 'different' });

	await context.delay(1, ctx.signal);
	await context.delay(1, new AbortController());
	await context.wait(ctx, { milliseconds: 1 });
}

void contextTypes;

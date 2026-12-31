import { expect } from '@std/expect';
import { describe, it } from 'node:test';

import * as schema from '@okikio/schema';

import * as env from './mod.ts';

const text = schema.string({ minLength: 1 });
const Database = env.define({
	DATABASE_URL: env.secret(text, { description: 'Address of the database.' }),
});
const Mail = env.define({
	MAIL_URL: env.variable(text, { description: 'Address of the mail service.' }),
	MAIL_KEY: env.secret(text, { description: 'Key of the mail service.' }),
});
const Search = env.define({
	SEARCH_URL: env.variable(text, { description: 'Address of the search server.' }),
	SEARCH_USER: env.variable(text, { description: 'User of the search server.' }),
});

/** The problems of a parse, as `KEY: message`, without failing the test when there are none. */
function problems(result: { success: boolean; issues?: readonly { key: string; message: string }[] }): string[] {
	return (result.issues ?? []).map(({ key, message }) => `${key}: ${message}`);
}

describe('optional settings', () => {
	it('are undefined when nobody filled them in', async () => {
		const mail = env.optional(Mail);
		expect(mail.parseSync({})).toBeUndefined();
		expect(mail.parseSync({ MAIL_URL: '', MAIL_KEY: '  ' })).toBeUndefined();
		expect(await mail.parse({})).toBeUndefined();
	});

	it('are complete when every variable has a value', async () => {
		const values = { MAIL_URL: 'https://mail.test', MAIL_KEY: 'k' };
		expect(env.optional(Mail).parseSync(values)).toEqual(values);
		expect(await env.optional(Mail).parse(values)).toEqual(values);
	});

	it('name the missing variable, and the one that made it necessary', async () => {
		const mail = env.optional(Mail);
		const [problem, ...others] = problems(mail.safeParseSync({ MAIL_URL: 'https://mail.test' }));
		expect(others).toEqual([]);
		expect(problem).toMatch(/^MAIL_KEY: .*It is needed because MAIL_URL has a value\.$/);
		await expect(mail.parse({ MAIL_KEY: 'k' })).rejects.toThrow(/MAIL_URL: .*because MAIL_KEY has a value/);
	});

	it('never print a secret in a problem', () => {
		const strict = env.define({
			MAIL_URL: env.variable(text, { description: 'Address.' }),
			MAIL_KEY: env.secret(schema.string({ minLength: 20 }), { description: 'Key.' }),
		});
		const found = problems(env.optional(strict).safeParseSync({ MAIL_URL: 'https://mail.test', MAIL_KEY: 'hunter2' }));
		expect(found).toEqual(['MAIL_KEY: Invalid secret value.']);
	});

	it('follow one variable when `when` names it', () => {
		const search = env.optional(Search, { when: 'SEARCH_URL' });
		expect(search.parseSync({ SEARCH_USER: 'finance' })).toBeUndefined();
		expect(() => search.parseSync({ SEARCH_URL: 'http://search' })).toThrow(/SEARCH_USER/);
	});

	it('refuse a `when` that they do not declare', () => {
		// @ts-expect-error The name is checked against the declared variables.
		expect(() => env.optional(Search, { when: 'OTHER' })).toThrow(TypeError);
	});
});

describe('a group', () => {
	const Settings = env.group({ database: Database, mail: env.optional(Mail), search: env.optional(Search) });

	it('gives each part its own settings', async () => {
		const source = { DATABASE_URL: 'postgres://db', MAIL_URL: 'https://mail.test', MAIL_KEY: 'k' };
		const settings = Settings.parseSync(source);
		const address: string = settings.database.DATABASE_URL;
		const key: string | undefined = settings.mail?.MAIL_KEY;
		expect([address, key, settings.search]).toEqual(['postgres://db', 'k', undefined]);
		expect(await Settings.parse(source)).toEqual(settings);
	});

	it('reports the problems of every part in one error', () => {
		const found = problems(Settings.safeParseSync({ MAIL_URL: 'https://mail.test', SEARCH_USER: 'finance' }));
		expect(found.map((problem) => problem.split(':')[0])).toEqual(['DATABASE_URL', 'MAIL_KEY', 'SEARCH_URL']);
	});

	it('reports a shared variable once', () => {
		const shared = env.group({ api: Database, worker: Database });
		expect(problems(shared.safeParseSync({}))).toHaveLength(1);
	});

	it('refuses two rules for one variable', () => {
		const other = env.define({ DATABASE_URL: env.secret(text, { description: 'Another rule.' }) });
		expect(() => env.group({ api: Database, worker: other })).toThrow(/DATABASE_URL/);
	});

	it('can hold another group', () => {
		const app = env.group({ data: env.group({ database: Database }), mail: env.optional(Mail) });
		expect(app.parseSync({ DATABASE_URL: 'postgres://db' })).toEqual({
			data: { database: { DATABASE_URL: 'postgres://db' } },
			mail: undefined,
		});
	});

	it('writes one example file for all parts', () => {
		const example = env.example(Settings);
		for (const key of ['DATABASE_URL=<secret>', 'MAIL_KEY=<secret>', 'SEARCH_URL=']) expect(example).toContain(key);
	});
});

describe('help for an operator', () => {
	const Reasons = env.requirement('mail.send', Mail, { MAIL_KEY: 'The service refuses messages without it.' });

	it('says what is missing, what it is, and why it is needed', () => {
		const mail = env.optional(Mail);
		const result = mail.safeParseSync({ MAIL_URL: 'https://mail.test' });
		if (result.success) throw new Error('Expected a problem.');
		expect(env.help(mail, result.issues, [Reasons])).toBe([
			'MAIL_KEY has no value. It is needed because MAIL_URL has a value.',
			'  Key of the mail service.',
			'  The service refuses messages without it.',
		].join('\n'));
	});

	it('keeps the message of the validator for a wrong value, and never prints a secret', () => {
		const strict = env.define({
			PORT: env.variable(schema.refine(schema.string(), (value) => /^\d+$/.test(value), 'Write a number.'), {
				description: 'Port of the server.',
				example: '8000',
			}),
			KEY: env.secret(schema.string({ minLength: 20 }), { description: 'Key.' }),
		});
		const result = strict.safeParseSync({ PORT: 'many', KEY: 'hunter2' });
		if (result.success) throw new Error('Expected two problems.');
		const text = env.help(strict, result.issues);
		expect(text).toBe(
			'PORT: Write a number.\n  Port of the server.\n  Example: 8000\n\nKEY: Invalid secret value.\n  Key.',
		);
	});
});

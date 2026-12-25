import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { expect } from '@std/expect';
import * as context from '@okikio/context';
import * as sqlite from './mod.ts';
import { text } from './fixtures/suite.ts';

const script = fileURLToPath(new URL('./fixtures/worker.ts', import.meta.url));

/** Start one worker process on `path`. */
function start(path: string, mode = 'drain') {
	return spawn(process.execPath, [script, path, mode], { stdio: ['ignore', 'pipe', 'inherit'] });
}

/** Run `body` with the path of a database file that does not exist yet. */
async function file(body: (path: string) => Promise<void>): Promise<void> {
	const directory = await mkdtemp(join(tmpdir(), 'utils-queue-'));
	try {
		await body(join(directory, 'jobs.sqlite'));
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
}

describe('SQLite queue shared by processes', () => {
	for (const journal of ['DELETE', 'WAL']) {
		it(`gives each item to exactly one of four processes, with journal mode ${journal}`, () =>
			file(async (path) => {
				using database = new DatabaseSync(path);
				database.exec(`PRAGMA journal_mode = ${journal}`);
				await sqlite.migrate({ database });
				await using ctx = context.create({ id: 'producer' });
				await using jobs = text(database);
				const expected = Array.from({ length: 200 }, (_, index) => String(index));
				for (const value of expected) await jobs.add(ctx, value);

				const outputs = await Promise.all(Array.from({ length: 4 }, async () => {
					const child = start(path);
					let output = '';
					child.stdout.setEncoding('utf8').on('data', (chunk: string) => output += chunk);
					const [code] = await once(child, 'close');
					expect(code).toBe(0);
					return output.split('\n').filter(Boolean);
				}));
				const seen = outputs.flat().sort((a, b) => Number(a) - Number(b));
				expect(seen).toEqual(expected);
				expect(await jobs.stats()).toMatchObject({ completed: 200, queued: 0, claimed: 0 });
			}));
	}

	it('lets processes create the tables at the same time', () =>
		file(async (path) => {
			const codes = await Promise.all(Array.from({ length: 6 }, async () => (await once(start(path), 'exit'))[0]));
			expect(codes).toEqual([0, 0, 0, 0, 0, 0]);
		}));

	it('recovers the claim of a killed process when its lease ends', () =>
		file(async (path) => {
			using database = new DatabaseSync(path);
			await sqlite.migrate({ database });
			await using ctx = context.create({ id: 'survivor' });
			await using jobs = text(database);
			await jobs.add(ctx, 'work');
			const child = start(path, 'hold');
			await once(child.stdout, 'data');
			const exited = once(child, 'exit');
			child.kill('SIGKILL');
			await exited;
			expect(await jobs.claim(ctx)).toEqual([]);
			const [claim] = await jobs.claim(ctx, { wait: true });
			expect([claim!.value, claim!.attempt]).toEqual(['work', 2]);
		}));
});

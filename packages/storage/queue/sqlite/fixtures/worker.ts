/** Claim work from a file that other processes also use. Print each value, or hold one claim until the kill. @module */
import process from 'node:process';
import { DatabaseSync } from 'node:sqlite';
import * as context from '@okikio/context';
import * as sqlite from '../mod.ts';
import { text } from './suite.ts';

const [path, mode] = process.argv.slice(2);
using database = new DatabaseSync(path!);
// Every process migrates at the same time, as real workers do when they start.
await sqlite.migrate({ database });
await using ctx = context.create({ id: `worker-${process.pid}` });
await using jobs = text(database);
if (mode === 'hold') {
	await jobs.claim(ctx, { duration: { milliseconds: 300 } });
	process.stdout.write('claimed\n');
	setInterval(() => {}, 1000);
	await new Promise(() => {});
}
while (true) {
	const [claim] = await jobs.claim(ctx);
	if (!claim) break;
	await jobs.complete(ctx, claim, claim.value);
	process.stdout.write(`${claim.value}\n`);
}

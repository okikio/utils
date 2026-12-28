/** Use the suite's own compatibility and connection limits to schedule one job per server. @module */
import { env } from 'node:process';
import { appendFileSync } from 'node:fs';
import { reaches } from '../../../tests/interop/cells.ts';
import { clients } from '../../../tests/interop/clients/mod.ts';
import { targets } from '../../../tests/interop/targets/mod.ts';

/** Select all reachable clients. An empty selector would tell the runner to run every client. */
export function matrix() {
	if (!targets.length || !clients.length) throw new Error('The SQL interoperability inventory is empty.');
	return targets.map((target) => {
		const names = clients.filter((client) => reaches(client, target)).map((client) => client.name);
		if (!names.length) throw new Error(`No client can reach ${target.name}.`);
		return { target: target.name, clients: names.join(','), concurrency: target.concurrency ?? 4 };
	});
}

if (import.meta.main) {
	const shards = JSON.stringify(matrix());
	if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `shards=${shards}\n`);
	console.log(shards);
}

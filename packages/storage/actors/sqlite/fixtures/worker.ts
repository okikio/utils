/** Signal acquisition only after SQLite saved the lease, then wait for the test to stop this process. */
import { DatabaseSync } from 'node:sqlite';
import process from 'node:process';
import * as sqlite from '../mod.ts';

const database = new DatabaseSync(process.argv[2]!);
const store = sqlite.open({ database });
const claim = await store.take({ scope: 'sqlite-restart', kind: 'counter', version: '1' }, 30_000);
if (!claim) throw new Error('Expected a saved work item');
process.on('message', () => {});
process.send?.(claim.ticket);

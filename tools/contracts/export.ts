/**
 * Write `contracts/` from the contract catalog. Run it with `mise run contracts` after a contract changes.
 *
 * Options: `--out <folder>` (default `contracts`), `--commit <sha>` (default `git rev-parse HEAD`).
 *
 * @module
 */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { catalog, render, write } from './mod.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const { values } = parseArgs({ options: { out: { type: 'string' }, commit: { type: 'string' } } });
const folder = values.out ?? `${root}contracts`;
const commit = values.commit ?? execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const files = await render(catalog, commit);
write(folder, files);
console.log(`Exported ${files.size - 1} contracts to ${folder}.`);

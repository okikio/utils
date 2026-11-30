/**
 * Fail when `contracts/` is not what `mise run contracts` would write now. CI runs it as `mise run check:contracts`.
 *
 * @module
 */
import { fileURLToPath } from 'node:url';
import { check } from './mod.ts';

const folder = fileURLToPath(new URL('../../contracts', import.meta.url));
const problems = await check(folder);
if (problems.length > 0) {
	console.error(`contracts/ is not current. Run \`mise run contracts\` and commit the result.\n${problems.join('\n')}`);
	process.exit(1);
}
console.log('contracts/ is current.');

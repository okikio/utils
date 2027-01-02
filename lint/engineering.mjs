import current from '../node_modules/@okikio/engineering-lint/plugin.js';
import { plainBench } from '../.tmp/engineering-lint/rules/tests/plain-bench.ts';

/** Add parameter checks to both engines while preserving the current naming and SQL rules. */
export default {
	...current,
	rules: { ...current.rules, 'plain-bench': plainBench },
};

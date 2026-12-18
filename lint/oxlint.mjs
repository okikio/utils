import { rules } from './public-imports.mjs';
import { portable } from './portable.mjs';

/** Expose the same Utils import rule to Oxlint. */
export default { meta: { name: 'okikio-utils' }, rules: { ...rules, 'portable-test': portable } };

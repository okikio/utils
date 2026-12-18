import { rules } from './public-imports.mjs';
import { portable } from './portable.mjs';

/** Register the Utils import policy under its Deno lint namespace. */
export default { name: 'okikio-utils', rules: { ...rules, 'portable-test': portable } };

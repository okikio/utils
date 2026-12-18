/**
 * The fair claim of the PostgreSQL store. Jobs wait in leaves of a scope tree, and each claim walks the tree by stride
 * passes, so one tenant with a large backlog cannot make another tenant wait behind it. These checks also prove the
 * two rules a first fair pick often misses: going back up out of a subtree with nothing takeable, and running jobs
 * whose scope also has child scopes. The parity check compares the store's order with the in-memory scheduler of
 * `@okikio/scheduler/fair` on the same input.
 */
import { registerCases as claimsCases } from './fairness-claims.ts';
import { registerCases as routingCases } from './fairness-routing.ts';
import { describe } from 'node:test';

describe('workflows/fairness', () => {
	claimsCases();
	routingCases();
});

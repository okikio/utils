/** Measure borrowed views with one prebound check and one local effect. */
import { bench, do_not_optimize, group } from 'mitata';
import * as context from '@okikio/context';
import * as schema from '@okikio/schema';
import { run } from '@okikio/tools/bench/package';
import { effect, requirement, scope } from './mod.ts';

await using owner = context.create({ id: 'writer' });
const Save = requirement.define({ family: 'notes', action: 'save', definition: { id: 'notes', kind: 'store' } });
const Saved = effect.define({ id: 'note.saved', value: schema.string() });
const check = requirement.handler(Save, () => true);
const requirements = requirement.handlers(check);
const remember = effect.handler(Saved, () => {});
const effects = effect.handlers(remember);
const bindings = { requirements, effects };

group('Borrow a context for one note write', () => {
	bench('add a check then an effect', () => do_not_optimize(effect.add(requirement.add(owner, check), remember)));
	bench('requirement only', () => do_not_optimize(requirement.scope(owner, requirements)));
	bench('effect only', () => do_not_optimize(effect.scope(owner, effects)));
	bench('requirement and effect', () => do_not_optimize(scope(owner, bindings)));
});
await run();

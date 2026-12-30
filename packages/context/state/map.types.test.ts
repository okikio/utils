import * as state from './mod.ts';
using source = state.create({ count: 1 });
using selected = state.map(source.reader, (value) => value.count);
const number: number = selected.get();
void number;
// @ts-expect-error A mapped reader does not grant write authority.
selected.set(2);
using combined = state.combine([source.reader, selected] as const, ([value, count]) => value.count + count);
const sum: number = combined.get();
void sum;

const stream: import('@okikio/observables').Observable<number> = state.values(selected);
const compatible: state.Projection<number> = selected;
void [stream, compatible];
// @ts-expect-error A stream does not promise a synchronous value.
stream.get();

/**
 * Read and observe values while keeping mutation with one explicit owner.
 *
 * create() makes a synchronous process-local cell. open() loads a named stored
 * snapshot and returns an asynchronous owner whose writes publish only after
 * storage confirms them. Both expose the same read-only Reader, so consumers
 * can borrow state without receiving write, storage, or disposal authority.
 *
 * A Context can carry either reader through context.extend(); it does not discover the
 * store or own it implicitly. Use const count = owner.wrap(state.create(0)) and then
 * const request = context.with(owner, { progress: count.reader }). The owner
 * closes the cell and completes its changes stream. Store adapters live in @okikio/storage/state and are borrowed by open().
 * @module
 */
export { create } from './cell.ts';
export type { Cell, Change, Options, Reader, SubscribeOptions, Subscription } from './cell.ts';
export { migration, open } from './persistent.ts';
export type { Migration, OpenOptions, StoredCell } from './persistent.ts';
export { CommitError, ConflictError, ReloadRequiredError, SnapshotSchema } from './store.ts';
export type { OperationOptions, SaveOptions, SnapshotType, Store } from './store.ts';

export { combine, map, map as select } from './map.ts';
// Keep the original type and function names available to existing applications.
export type { Mapped, Mapped as Projection } from './map.ts';
export { values } from './values.ts';

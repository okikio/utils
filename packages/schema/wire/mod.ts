/**
 * Read stored and wire data so that schema changes do not break older or newer code.
 *
 * Strict object schemas fail when a newer writer adds one optional field, which breaks a rolling deploy or the replay
 * of old records. This module reads tolerantly and writes strictly:
 *
 * - `object()` keeps unknown fields.
 * - `versioned()` reads every published revision, migrates it to the latest, and writes only declared fields.
 * - `deprecated()` marks a field that is still read but no longer written.
 *
 * Input from untrusted callers keeps the strict default of `@okikio/schema`.
 *
 * @example
 * ```ts
 * import * as schema from '@okikio/schema';
 * import * as wire from '@okikio/schema/wire';
 * const Job = wire.versioned('job', [
 *   { revision: 1, schema: wire.object({ name: schema.string() }) },
 *   {
 *     revision: 2,
 *     schema: wire.object({ name: schema.string(), priority: schema.number() }),
 *     up: (previous: { name: string }) => ({ ...previous, priority: 3 }),
 *   },
 * ] as const);
 * console.log(Job.parse({ name: 'resize', retries: 2 }).priority);
 * ```
 *
 * @module
 */
export { object } from './object.ts';
export { deprecated, deprecation } from './deprecated.ts';
export type { DeprecationType } from './deprecated.ts';
export { RevisionError, versioned } from './versioned.ts';
export type { LatestOutputType, RevisionType, VersionedOptionsType, VersionedType } from './versioned.ts';
export type { ObjectReader, Shape } from '../shapes.ts';
export type { JsonReader, Reader } from '../validation.ts';

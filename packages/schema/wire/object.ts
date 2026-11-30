/**
 * Object readers for stored and wire data.
 *
 * A stored record can outlive the code that wrote it, and a newer writer can add a field before every reader knows it.
 * A strict reader fails on that record. `object()` keeps unknown fields instead, so an older reader still reads the
 * fields it knows and passes the rest through unchanged.
 *
 * Use it only for data your own services wrote. Input from untrusted callers, such as HTTP bodies and command-line
 * flags, keeps the strict default of `@okikio/schema`.
 *
 * @module
 */
import { object as strict } from '../author.ts';
import type { ObjectReader, Shape } from '../shapes.ts';

/** An object reader for stored or wire data: unknown keys are kept, so newer writers do not break this reader. */
export function object<const Fields extends Shape>(fields: Fields): ObjectReader<Fields, 'preserve'> {
	return strict(fields, { unknownKeys: 'preserve' });
}

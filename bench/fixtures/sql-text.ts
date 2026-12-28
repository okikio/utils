/** Fixed SQL with bound parameters. Never interpolate user values into formatted SQL. @module */
import { undent } from '@okikio/undent';

/** Render the same indented command each time through one template site. */
export function command(): string {
	return undent`
		insert into notes (account, request_key, title)
		values ($1, $2, $3)
		on conflict (account, request_key) do nothing
		returning id
	`;
}

/** Reuse one formatted string for the life of this module. */
export const prepared = command();

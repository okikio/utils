/** Fixed PostgreSQL expressions used in every transaction and checkpoint. @module */
import * as sql from '@okikio/sql/postgres';
import { fn, types } from '@okikio/sql/postgres';

/**
 * Keep the store's own configuration strings in the prepared SQL. Otherwise
 * each checkpoint sends the same sixteen names and values over the socket.
 * This private function sees only the constants below. Use the dialect's
 * checked literal writer. Never pass a job, tenant or claim value here.
 */
function fixed<T>(expression: sql.Expr<T>): sql.Expr<T> {
	const parts = expression.fragment.map((part) => {
		if (part.kind !== 'param') return part;
		return { kind: 'text' as const, text: sql.dialect.literal(part.value, part.type, 'ddl') };
	});
	return new sql.Expr(parts, expression.type, expression.atomic);
}

/** PostgreSQL applies these limits locally and restores the pool defaults on commit or rollback. */
export const limits = {
	statement: fixed(fn.setLocal('statement_timeout', '5000ms')),
	lock: fixed(fn.setLocal('lock_timeout', '2000ms')),
	idle: fixed(fn.setLocal('idle_in_transaction_session_timeout', '10000ms')),
	transaction: fixed(fn.setLocal('transaction_timeout', '10000ms')),
};

const setting = sql.declare('current_setting', [types.text()], types.text());

/** The lock statement writes one marker. The insert reads it in the same transaction. */
export const checkpoint = {
	locked: fixed(fn.setLocal('utils.checkpoint', 'locked')),
	missing: fixed(fn.setLocal('utils.checkpoint', 'missing')),
	hasLock: fixed(setting('utils.checkpoint').eq('locked')),
	readCommitted: fixed(setting('transaction_isolation').eq('read committed')),
};

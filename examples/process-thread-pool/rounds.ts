/** Count completed query cycles on one plaintext PostgreSQL connection. */
import { Buffer } from 'node:buffer';
export function queryCycles(completed: () => void): (bytes: Buffer) => void {
	const header = Buffer.alloc(5);
	let received = 0;
	let body = 0;
	let connected = false;
	return (bytes) => {
		let offset = 0;
		while (offset < bytes.length) {
			if (received < header.length) {
				const copied = bytes.copy(header, received, offset, offset + header.length - received);
				received += copied;
				offset += copied;
				if (received < header.length) return;
				body = header.readUInt32BE(1) - 4;
				if (body < 0) throw new Error('Expected plaintext PostgreSQL response frames.');
			}
			const consumed = Math.min(body, bytes.length - offset);
			body -= consumed;
			offset += consumed;
			if (body === 0) {
				// ReadyForQuery marks the end of a simple query or an extended-protocol Sync.
				// Authentication also sends one, which does not belong to a query.
				if (header[0] === 90) {
					if (connected) completed();
					connected = true;
				}
				received = 0;
			}
		}
	};
}

import { EventBus } from '@okikio/observables/events';
import { StreamProtocolError } from './mod.ts';
import type { EventType, LimitsType, Port } from './types.ts';

/** Snapshot all policy before registering listeners; mutation cannot widen a live connection. */
export function limits(options: LimitsType): LimitsType {
	const { maximumChunkBytes, maximumChunks, maximumBytes } = options;
	for (const value of [maximumChunkBytes, maximumChunks, maximumBytes]) {
		if (!Number.isSafeInteger(value) || value < 1) {
			throw new RangeError('Stream limits must be positive safe integers.');
		}
	}
	return Object.freeze({ maximumChunkBytes, maximumChunks, maximumBytes });
}

/** Compare before addition so aggregate accounting never loses integer precision. */
export function charge(
	value: Uint8Array,
	count: number,
	bytes: number,
	policy: LimitsType,
): asserts value is Uint8Array<ArrayBuffer> {
	if (
		!(value instanceof Uint8Array) || value.byteLength > policy.maximumChunkBytes ||
		value.buffer.byteLength > policy.maximumChunkBytes || count >= policy.maximumChunks ||
		value.byteLength > policy.maximumBytes - bytes || !(value.buffer instanceof ArrayBuffer)
	) {
		throw new StreamProtocolError('Chunk exceeds negotiated count/byte limits or uses a shared backing store.');
	}
}

/** Attempt every listener/port release even if a custom native adapter throws during one step. */
export function retire(port: Port, message: (event: Event) => void, messageerror: (event: Event) => void): unknown[] {
	const errors: unknown[] = [];
	for (
		const action of [
			() => port.removeEventListener('message', message),
			() => port.removeEventListener('messageerror', messageerror),
			() => port.close(),
		]
	) {
		try {
			action();
		} catch (error) {
			errors.push(error);
		}
	}
	return errors;
}

/** Deliver the same immutable projection through both native and Observable listeners, without event history. */
export function observations() {
	const target = new EventTarget();
	const bus = new EventBus<EventType>();
	return {
		target,
		bus,
		emit(type: EventType['type'], chunks: number, bytes: number): void {
			const value = Object.freeze({ type, chunks, bytes });
			target.dispatchEvent(new CustomEvent('state', { detail: value }));
			bus.emit(value);
		},
	};
}

import { DisposableStack } from '@okikio/dispose';
import type { ListenerTarget, Native } from './types.ts';
import * as ownership from './ownership.ts';
import {
	abortable,
	cleaned,
	magnitude,
	type Options,
	type Outcome,
	type Time,
	time,
	unavailable,
} from './feedback-core.ts';

/** Minimal scheduled parameter methods needed for an amplitude envelope without clicks. */
export interface AudioParameter {
	/** Set an audio value at absolute AudioContext time, measured in seconds. */
	setValueAtTime(value: number, time: number): unknown;
	/** Reach an audio value linearly at absolute AudioContext time in seconds. */
	linearRampToValueAtTime(value: number, time: number): unknown;
}

/** Structural oscillator for test or embedded audio hosts. */
export interface Oscillator extends ListenerTarget {
	/** Wave shape selected before the source starts. */
	type: 'sine' | 'square' | 'sawtooth' | 'triangle' | 'custom';
	/** Frequency automation in hertz. */
	readonly frequency: Pick<AudioParameter, 'setValueAtTime'>;
	/** Connect this owned source to the cue's gain node. */
	connect(destination: unknown): unknown;
	/** Release this source's outgoing graph connections. */
	disconnect(): void;
	/** Start once at absolute audio time in seconds; omitted time starts immediately. */
	start(time?: number): void;
	/** Schedule completion at absolute audio time, or stop immediately when omitted. */
	stop(time?: number): void;
}

/** Structural gain node; Feedback owns this node and disconnects it on every terminal path. */
export interface Gain {
	/** Amplitude automation; one is unity gain and zero is silence. */
	readonly gain: AudioParameter;
	/** Connect this owned node to the application's borrowed output. */
	connect(destination: unknown): unknown;
	/** Release this node's outgoing graph connections. */
	disconnect(): void;
}

/** Borrowed audio graph. Feedback never resumes, suspends or closes the application-owned context. */
export interface AudioHost extends ListenerTarget {
	/** The cue runs only while this value is running; statechange reports later suspension or closure. */
	readonly state: string;
	/** Monotonic audio graph time in seconds. */
	readonly currentTime: number;
	/** Borrowed output node; the cue never disconnects or closes this destination. */
	readonly destination: unknown;
	/** Allocate a new single-use oscillator owned by the cue. */
	createOscillator(): Oscillator;
	/** Allocate a gain node owned by the cue. */
	createGain(): Gain;
}

/** A short oscillator cue; gain is an amplitude ratio, not an operating-system volume setting. */
export interface ToneOptions extends Options {
	/** Frequency in hertz; defaults to 440. */
	readonly frequency?: number;
	/** Elapsed cue length, at most one minute; defaults to 100 milliseconds. */
	readonly duration?: Time;
	/** Amplitude from 0 to 1; defaults to 0.1. */
	readonly gain?: number;
	/** Wave shape; defaults to sine. */
	readonly wave?: Exclude<Oscillator['type'], 'custom'>;
}

/** Play a cue on a native AudioContext after the application resumes it in an allowed interaction. */
export function tone(host: Native<'AudioContext'>, options?: ToneOptions): Promise<Outcome>;
/** Play the same cue on a structural host, including small deterministic test graphs. */
export function tone(host: AudioHost | undefined, options?: ToneOptions): Promise<Outcome>;
/**
 * Own one oscillator and gain node until playback ends, aborts, or the borrowed context stops running.
 *
 * A suspended context returns `unavailable/inactive` immediately. Resume it from
 * the application's user-activation handler before calling this function. No
 * global AudioContext is created and no autoplay policy is silently bypassed.
 */
export async function tone(
	host: Native<'AudioContext'> | AudioHost | undefined,
	options: ToneOptions = {},
): Promise<Outcome> {
	options.signal?.throwIfAborted();
	const duration = time(options.duration ?? 100) / 1000;
	const frequency = options.frequency ?? 440;
	if (!Number.isFinite(frequency) || frequency <= 0) throw new RangeError('Tone frequency must be positive hertz.');
	const level = magnitude(options.gain ?? 0.1);
	const wave = options.wave ?? 'sine';
	if (!['sine', 'square', 'sawtooth', 'triangle'].includes(wave)) throw new TypeError('Unsupported oscillator wave.');
	if (host === undefined) return unavailable('unsupported');
	const audio = host as AudioHost;
	if (audio.state !== 'running') return unavailable('inactive');
	const owner = ownership.create();
	let oscillator: Oscillator | undefined;
	let started = false;
	return cleaned(async () => {
		oscillator = audio.createOscillator();
		owner.defer(() => oscillator!.disconnect());
		options.signal?.throwIfAborted();
		const gain = audio.createGain();
		owner.defer(() => gain.disconnect());
		options.signal?.throwIfAborted();
		const ended = Promise.withResolvers<void>();
		// Observe rejection before host callbacks can fire during registration or start().
		const completed = abortable(ended.promise, options.signal);
		void completed.catch(() => {});
		owner.listen(oscillator, 'ended', () => ended.resolve());
		owner.listen(audio, 'statechange', () => {
			if (audio.state !== 'running') {
				ended.reject(new DOMException('Audio context stopped running.', 'InvalidStateError'));
			}
		});
		owner.defer(() => ended.resolve());
		oscillator.type = wave;
		const start = audio.currentTime;
		const edge = Math.min(0.005, duration / 2);
		oscillator.frequency.setValueAtTime(frequency, start);
		gain.gain.setValueAtTime(0, start);
		gain.gain.linearRampToValueAtTime(level, start + edge);
		gain.gain.setValueAtTime(level, start + duration - edge);
		gain.gain.linearRampToValueAtTime(0, start + duration);
		oscillator.connect(gain);
		gain.connect(audio.destination);
		options.signal?.throwIfAborted();
		if (audio.state !== 'running') throw new DOMException('Audio context stopped running.', 'InvalidStateError');
		// A structural host can start playback and then throw; cleanup must still attempt to stop that source.
		started = true;
		oscillator.start(start);
		oscillator.stop(start + duration);
		await completed;
		options.signal?.throwIfAborted();
		return { status: 'completed' };
	}, () => {
		// Stop first, then release every node and listener even if stopping fails.
		// LIFO disposal retains the complete failure chain without owning the host.
		using resources = new DisposableStack();
		resources.defer(owner.handle);
		resources.defer(() => {
			if (started) oscillator!.stop();
		});
	});
}

/** Cancellable haptic, audio and visual cues using explicitly supplied host capabilities. @module */

export { create, CueSchema, define } from './cues.ts';
export type { Cue, CueHosts, CuePlayer, CuePolicy, CueResult, CueType } from './cues.ts';
export { type AudioHost, type AudioParameter, type Gain, type Oscillator, tone, type ToneOptions } from './audio.ts';
export {
	animate,
	type AnimationHandle,
	type Announcer,
	announcer,
	brightness,
	type Frame,
	type HapticHost,
	light,
	type LiveRegion,
	type Options,
	type Outcome,
	rotate,
	rumble,
	type RumbleOptions,
	type Time,
	vibrate,
	type VibrationHost,
	type VibrationOptions,
	type VisualHost,
	type VisualOptions,
} from './feedback-core.ts';

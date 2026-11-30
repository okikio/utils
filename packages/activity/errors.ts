import type { ActivityDefinition } from './types.ts';

/** Error raised when a selected engine is not part of an activity placement. */
export class InvalidEngineError extends TypeError {
	/** Stable activity ID whose attempt reached an incompatible engine. */
	readonly activityId: string;
	/** Engine ID carried by the invalid attempt. */
	readonly engineId: string;

	/** Create one placement defect that identifies both activity and incompatible engine. */
	constructor(activityId: string, engineId: string) {
		super(`Activity ${JSON.stringify(activityId)} does not allow engine ${JSON.stringify(engineId)}.`);
		this.name = 'InvalidEngineError';
		this.activityId = activityId;
		this.engineId = engineId;
	}
}

/** Error raised when an activity throws an expected failure it did not declare. */
export class UndeclaredFailureError extends Error {
	/** Activity declaration or reference whose validated attempt is requested. */
	readonly activity: ActivityDefinition;
	/** Expected failure data retained under its declared contract. */
	readonly failure: import('@okikio/result/failure').Occurrence;

	/** Retain the activity and rejected failure occurrence so the declaration defect can be diagnosed. */
	constructor(activity: ActivityDefinition, failure: import('@okikio/result/failure').Occurrence) {
		super(
			`Activity ${JSON.stringify(activity.id)} threw undeclared failure ${JSON.stringify(failure.definition.id)}.`,
			{
				cause: failure,
			},
		);
		this.name = 'UndeclaredFailureError';
		this.activity = activity;
		this.failure = failure;
	}
}

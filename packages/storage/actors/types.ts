/** Maintenance actions shared by the durable actor stores. @module */
import type { Address, Store, Ticket } from '@okikio/workflow/actors/store';

/** The exact blocked turn observed by an operator. */
export interface Blocked {
	/** Full mailbox identity of the failed turn. */
	readonly ticket: Ticket;
	/** Claim generation that blocked this head. */
	readonly generation: number;
}

/** An authenticated operator's decision about one observed failure. */
export interface Repair extends Blocked {
	/** Retry the same position or advance without a state transition. */
	readonly action: 'retry' | 'skip';
	/** Application-assigned operator identity. */
	readonly operator: string;
	/** Short explanation suitable for the operations audit. */
	readonly reason: string;
}

/** A stored operator decision with database time. */
export interface Decision extends Omit<Repair, 'ticket'> {
	/** Unix epoch milliseconds at which the decision took effect. */
	readonly at: number;
}

/** Actor operations and maintenance on an application-authorized database home. */
export interface ActorStore extends Store {
	/** Inspect the current blocked head before attempting repair. */
	blocked(address: Address): Promise<Blocked | undefined>;
	/** Retry or skip the observed generation atomically with its audit entry. */
	repair(decision: Repair): Promise<boolean>;
	/** Page the audit of one exact turn by increasing generation. */
	history(ticket: Ticket, options?: { readonly after?: number; readonly limit?: number }): Promise<readonly Decision[]>;
	/** Remove finished bodies through a chosen ticket while preserving keys and dispositions. */
	compact(options: { readonly ticket: Ticket; readonly limit?: number }): Promise<number>;
}

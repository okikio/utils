/** Two items fit in each box. This repeatable calculation has no external effects. */
export function boxes(quantity: number): number {
	return Math.ceil(quantity / 2);
}

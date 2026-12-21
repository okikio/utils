/** Use the saved box capacity, or two items per box for orders without a quote. This repeatable calculation has no external effects. */
export function boxes(quantity: number, itemsPerBox = 2): number {
	return Math.ceil(quantity / itemsPerBox);
}

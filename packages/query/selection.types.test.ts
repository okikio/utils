import * as schema from '@okikio/schema';
import * as query from './mod.ts';

/** Compile realistic independent and correlated authoring with exact field input types. */
async function selectionTypes(): Promise<void> {
	const Item = query.selection({
		fields: { category: query.field(schema.oneOf(['software', 'hardware'])), quantity: query.field(schema.number()) },
		filters: { category: [query.eq], quantity: [query.gte] },
	});
	const ItemsOnlyOrders = query.selection({ fields: {}, collections: { items: Item } });
	const ItemsOnlyGroups = query.selection({ fields: {}, collections: { orders: ItemsOnlyOrders } });
	const itemsOnly = await ItemsOnlyOrders.create({
		filter: ItemsOnlyOrders.some('items', Item.condition('quantity', 'gte', 2)),
	});
	const nested = await ItemsOnlyGroups.create({
		filter: ItemsOnlyGroups.some('orders', ItemsOnlyOrders.some('items', Item.condition('quantity', 'gte', 2))),
	});
	const itemsOnlyResult: query.QueryTruth = await ItemsOnlyOrders.evaluate(itemsOnly, { items: [{ quantity: 3 }] });
	const nestedResult: query.QueryTruth = await ItemsOnlyGroups.evaluate(nested, { orders: [] });
	void itemsOnlyResult;
	void nestedResult;
	// @ts-expect-error A child field is not a field of its collection-only parent.
	ItemsOnlyOrders.condition('quantity', 'gte', 2);
	// @ts-expect-error Collection-only parents preserve the child's numeric operand type.
	ItemsOnlyOrders.some('items', { field: 'quantity', operator: 'gte', value: '2' });
	// @ts-expect-error Nested collection names remain scoped to their declared parent.
	ItemsOnlyGroups.some('items', Item.condition('quantity', 'gte', 2));
	const Orders = query.selection({
		fields: { id: query.field(schema.string()), itemsValue: query.field(schema.array(schema.number())) },
		filters: { id: [query.eq, query.exists, query.isMissing], itemsValue: [query.eq, query.in] },
		collections: { items: Item, history: { selection: Item, path: ['log', 'items'] } },
	});
	const checked: query.SelectionValue<typeof Orders.fields> = await Orders.create({
		filter: query.and(
			Orders.condition('id', 'exists'),
			Orders.some(
				'items',
				query.and(
					Item.condition('category', 'eq', 'software'),
					Item.condition('quantity', 'gte', 2),
				),
			),
		),
	});
	const result: query.QueryTruth = await query.evaluate(Orders, checked, {});
	const access: query.QueryFieldResult = Orders.get({}, 'id');
	void result;
	void access;
	await Orders.create({ filter: Orders.condition('itemsValue', 'eq', [1, 2]) });
	await Orders.create({ filter: Orders.condition('itemsValue', 'in', [[1, 2], [3]]) });
	const snapshot = Orders.snapshot(Orders.some('items', Item.condition('quantity', 'gte', 2)));
	await Orders.create({ filter: snapshot });
	// @ts-expect-error Snapshot authoring retains the parent scope's declared fields.
	Orders.snapshot(Item.condition('quantity', 'gte', 2));
	// @ts-expect-error Presence has no operand.
	Orders.condition('id', 'exists', true);
	// @ts-expect-error id does not enable ordering comparisons.
	Orders.condition('id', 'gte', 'x');
	// @ts-expect-error A list of array candidates is distinct from one array-valued candidate.
	Orders.condition('itemsValue', 'in', [1, 2]);
	// @ts-expect-error The collection is not declared.
	Orders.some('missing', Item.condition('quantity', 'gte', 2));
	// @ts-expect-error Child conditions must use the child's fields.
	Orders.some('items', Orders.condition('id', 'eq', 'x'));
	// @ts-expect-error The child field permits numeric operands.
	Orders.some('items', { field: 'quantity', operator: 'gte', value: '2' });
	// @ts-expect-error A selection has no pagination.
	await Orders.create({ pagination: { kind: 'offset', limit: 10 } });
	// @ts-expect-error A selection result has no page.
	void checked.pagination;
	// @ts-expect-error Enum literal inference survives the nested definition.
	Item.condition('category', 'eq', 'other');
}

void selectionTypes;

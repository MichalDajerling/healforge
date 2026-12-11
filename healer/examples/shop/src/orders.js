export function toSummary(order) {
  const total = order.items.length;
  return { id: order.id, total };
}

export function listSummaries(orders) {
  return orders.map(toSummary);
}

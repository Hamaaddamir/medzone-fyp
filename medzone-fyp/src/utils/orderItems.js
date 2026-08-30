// Normalizes an Order document into its line items, regardless of whether it
// was created before or after the items/prescription rework — old orders only
// have `medicines` (medicineId, name, quantity, price); new orders have
// `items` (medicineId, name, quantity, unitPrice, totalPrice, requiresPrescription).
export function getOrderItems(order) {
  if (Array.isArray(order?.items) && order.items.length > 0) {
    return order.items;
  }
  return (order?.medicines || []).map((m) => ({
    medicineId: m.medicineId,
    name: m.name,
    quantity: m.quantity,
    unitPrice: m.price,
    totalPrice: (m.price || 0) * (m.quantity || 0),
    requiresPrescription: false,
  }));
}

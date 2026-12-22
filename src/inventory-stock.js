export const stockWarehouseOrder = ['SPB', 'KG', 'PB', 'BG'];

export function inventoryWarehouseStock(locations = [], warehouseFilter = 'all') {
  const grouped = new Map();
  for (const location of locations || []) {
    const warehouse = location.warehouse || 'Unassigned';
    if (warehouseFilter !== 'all' && warehouse !== warehouseFilter) continue;
    const entry = grouped.get(warehouse) || { warehouse, quantity: 0, racks: [] };
    const available = Number(location.qty || 0) - Number(location.reserved || 0);
    entry.quantity += available;
    entry.racks.push({ rack: location.rack || '', available });
    grouped.set(warehouse, entry);
  }
  const rank = (warehouse) => {
    const index = stockWarehouseOrder.indexOf(warehouse);
    return index < 0 ? stockWarehouseOrder.length : index;
  };
  return [...grouped.values()].sort((a, b) => rank(a.warehouse) - rank(b.warehouse) || a.warehouse.localeCompare(b.warehouse));
}

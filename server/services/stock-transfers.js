export const TRANSFER_WAREHOUSES = ['KG', 'SPB', 'BG', 'PB'];
export const transferManager = user => user?.role === 'Admin' ||
  (user?.role === 'Store Manager' && TRANSFER_WAREHOUSES.includes(user.warehouse));
export const canActAt = (user, warehouse) => transferManager(user) &&
  (user.role === 'Admin' || user.warehouse === warehouse);
export const transferFailure = (message, status = 409) => Object.assign(new Error(message), { status });
const clean = (value, max) => String(value ?? '').trim().slice(0, max);

export function transferInput(body, user) {
  if (!transferManager(user)) throw transferFailure('Store manager access required.', 403);
  const source = user.role === 'Admin' ? clean(body?.source, 10).toUpperCase() : user.warehouse;
  const destination = clean(body?.destination, 10).toUpperCase();
  if (!TRANSFER_WAREHOUSES.includes(source) || !TRANSFER_WAREHOUSES.includes(destination) || source === destination)
    throw transferFailure('Choose two different warehouses.', 400);
  if (!Array.isArray(body?.items) || !body.items.length || body.items.length > 50)
    throw transferFailure('Add between 1 and 50 products.', 400);
  const seen = new Set();
  const items = body.items.map(item => {
    const productId = clean(item?.productId, 100), quantity = Number(item?.quantity);
    if (!productId || seen.has(productId) || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1000000)
      throw transferFailure('Choose unique products with positive whole quantities.', 400);
    seen.add(productId);
    return { productId, quantity };
  });
  return { source, destination, items, note: clean(body.note, 1000) };
}

// Backorders and reservations reduce the net quantity available to move.
export function transferableQuantity(product, warehouse) {
  const locations = (product.locations || []).filter(location => location.warehouse === warehouse);
  const net = locations.reduce((sum, location) => sum + Number(location.qty || 0) - Number(location.reserved || 0), 0);
  const physical = locations.filter(location => location.rack !== 'BACKORDER')
    .reduce((sum, location) => sum + Math.max(0, Number(location.qty || 0) - Number(location.reserved || 0)), 0);
  return Math.max(0, Math.min(net, physical));
}

export function planTransfer(product, source, destination, quantity, rack = '') {
  if (!product || product.active === false) throw transferFailure('A product is missing or inactive.');
  if (!Number.isSafeInteger(quantity) || quantity < 1 || transferableQuantity(product, source) < quantity)
    throw transferFailure(`Insufficient available stock for ${product.sku} in ${source}.`);
  const destinationRack = clean(rack, 121).toUpperCase();
  if (destinationRack.length > 120 || [...destinationRack].some(char => char.charCodeAt(0) < 32 || '<>'.includes(char))
    || destinationRack === 'BACKORDER') throw transferFailure('Enter a valid destination rack.', 400);
  let remaining = quantity;
  const allocations = [];
  for (const [index, location] of (product.locations || []).entries()) {
    if (location.warehouse !== source || location.rack === 'BACKORDER') continue;
    const take = Math.min(remaining, Math.max(0, Number(location.qty || 0) - Number(location.reserved || 0)));
    if (take > 0) { allocations.push({ index, rack: location.rack || '', quantity: take }); remaining -= take; }
    if (!remaining) break;
  }
  if (remaining) throw transferFailure(`Insufficient physical stock for ${product.sku}.`);
  return { allocations, destinationRack, destination };
}

export function applyTransferPlan(product, plan, quantity) {
  for (const allocation of plan.allocations) {
    const location = product.locations[allocation.index];
    location.qty = Number(location.qty || 0) - allocation.quantity;
  }
  const existing = product.locations.find(location => location.warehouse === plan.destination && (location.rack || '') === plan.destinationRack);
  if (existing) existing.qty = Number(existing.qty || 0) + quantity;
  else product.locations.push({ warehouse: plan.destination, rack: plan.destinationRack, qty: quantity, reserved: 0 });
}

export function receiptInput(transfer, body) {
  const expected = transfer.items.map(item => item.productId).sort();
  const verified = Array.isArray(body?.verifiedProductIds) ? [...body.verifiedProductIds].sort() : [];
  if (verified.length !== expected.length || expected.some((id, index) => id !== verified[index]))
    throw transferFailure('Verify every product before confirming receipt.', 400);
  const racks = body?.racks && typeof body.racks === 'object' ? body.racks : {};
  return transfer.items.map(item => {
    const raw = String(racks[item.productId] ?? '').trim();
    if (raw.length > 120 || [...raw].some(char => char.charCodeAt(0) < 32 || '<>'.includes(char)) || raw.toUpperCase() === 'BACKORDER')
      throw transferFailure('Enter a valid destination rack.', 400);
    return raw.toUpperCase();
  });
}

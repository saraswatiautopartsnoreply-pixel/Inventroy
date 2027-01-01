import { assertCreditCapacity } from './credit-limits.js';

export function createOrderServices(dependencies, state, services) {
  const { productGstRate, mongoose, randomBytes, Product, Order, gstRate, canManage, canManageWarehouse, canInquire, asDate } = dependencies;
  const recordActivityEvent = (...args) => services.recordActivityEvent(...args);

  function normalizeOrder(order) {
    const value = typeof order.toObject === 'function' ? order.toObject() : order;
    return { ...value, id: String(value._id || value.id), _id: undefined, createdAt: asDate(value.createdAt).toISOString(), updatedAt: asDate(value.updatedAt).toISOString() };
  }
  function createOrderNumber(prefix) {
    const date = new Date().toISOString().slice(0, 10).replaceAll('-', '');
    // Eight random bytes keep references short enough for payment integrations
    // while avoiding the daily collisions of the former 16-bit suffix.
    return `${prefix}-${date}-${randomBytes(8).toString('hex').toUpperCase()}`;
  }
  function allocateFromProduct(product, quantity, warehouse) {
    const allocations = [];
    let remaining = quantity;
    for (const location of product.locations.filter((item) => item.warehouse === warehouse)) {
      const available = Math.max(0, Number(location.qty || 0) - Number(location.reserved || 0));
      const amount = Math.min(available, remaining);
      if (amount > 0) { allocations.push({ warehouse, rack: location.rack, quantity: amount }); remaining -= amount; }
      if (!remaining) break;
    }
    if (remaining) throw Object.assign(new Error(`${product.sku} does not have enough available stock at ${warehouse}.`), { status: 409 });
    return allocations;
  }
  function applyOrderReservation(product, item, warehouse, allowZeroStockSales) {
    const netAvailable = Math.max(0, product.locations
      .filter((location) => location.warehouse === warehouse)
      .reduce((sum, location) => sum + Number(location.qty || 0) - Number(location.reserved || 0), 0));
    const reserveQuantity = Math.min(item.quantity, netAvailable);
    const backorderedQuantity = item.quantity - reserveQuantity;
    if (backorderedQuantity > 0 && !allowZeroStockSales) throw Object.assign(new Error(`${item.sku} does not have enough available stock at ${warehouse}.`), { status: 409 });
    const allocations = reserveQuantity ? allocateFromProduct(product, reserveQuantity, warehouse) : [];
    for (const allocation of allocations) {
      const location = product.locations.find((entry) => entry.warehouse === allocation.warehouse && entry.rack === allocation.rack);
      location.reserved += allocation.quantity;
    }
    if (backorderedQuantity > 0) {
      let backorderLocation = product.locations.find((location) => location.warehouse === warehouse && location.rack === 'BACKORDER');
      if (!backorderLocation) {
        backorderLocation = { warehouse, rack: 'BACKORDER', qty: 0, reserved: 0 };
        product.locations.push(backorderLocation);
      }
      backorderLocation.qty -= backorderedQuantity;
    }
    item.allocations = allocations;
    item.backorderedQuantity = backorderedQuantity;
  }
  function restoreBackorderedStock(product, item, warehouse) {
    const quantity = Number(item.backorderedQuantity || 0);
    if (!quantity) return;
    const location = product.locations.find((entry) => entry.warehouse === warehouse && entry.rack === 'BACKORDER');
    if (!location) return;
    location.qty += quantity;
    if (location.qty === 0) product.locations = product.locations.filter((entry) => entry !== location);
    item.backorderedQuantity = 0;
  }
  async function reserveOrder(orderId, user, allowZeroStockSales = false) {
    const unreservedSkus = [];
    const session = await mongoose.startSession();
    try {
      let result;
      await session.withTransaction(async () => {
        unreservedSkus.length = 0;
        const order = await Order.findById(orderId).session(session);
        if (!order || order.status !== 'ready_to_pack') throw Object.assign(new Error('This order is no longer waiting to be accepted.'), { status: 409 });
        if (!canManage(user) && (order.assignedTo !== user.id || order.warehouse !== user.warehouse)) throw Object.assign(new Error('You can only accept orders assigned to you at your warehouse.'), { status: 403 });
        for (const item of order.items) {
          if (!item.productId || item.allocations?.length) continue;
          const product = await Product.findById(item.productId).session(session);
          if (!product) { unreservedSkus.push(item.sku); continue; }
          try { applyOrderReservation(product, item, order.warehouse, allowZeroStockSales); }
          catch (error) { if (error.status !== 409) throw error; unreservedSkus.push(item.sku); continue; }
          await product.save({ session });
        }
        if (unreservedSkus.length) order.notes = `Stock was not reserved for unmapped or unavailable items: ${[...new Set(unreservedSkus)].join(', ')}`;
        order.status = 'accepted'; order.assignedTo = user.id; order.assignedName = user.name;
        order.statusHistory.push({ status: 'accepted', userId: user.id, userName: user.name, note: 'Accepted for packing' });
        await order.save({ session }); result = normalizeOrder(order);
      });
      return result;
    } finally { await session.endSession(); }
  }
  async function createAssignedOrder(orderData, user, allowZeroStockSales, updateCatalogPriceSkus = new Set(), counterUser = null) {
    const session = await mongoose.startSession();
    try {
      let result;
      await session.withTransaction(async () => {
        await assertCreditCapacity(orderData, { Order, session });
        const [order] = await Order.create([orderData], { session });
        for (const item of order.items) {
          const product = await Product.findById(item.productId).session(session);
          if (!product) throw Object.assign(new Error(`Product ${item.sku} no longer exists.`), { status: 409 });
          if (updateCatalogPriceSkus.has(item.sku)) {
            product.price = item.unitPrice;
            if (!item.noGst) {
              product.priceIncludesGst = item.gstIncluded;
              product.gstRate = productGstRate(item.gstRate);
            }
          }
          applyOrderReservation(product, item, order.warehouse, allowZeroStockSales);
          await product.save({ session });
        }
        if (counterUser) {
          await consumeReservedStock(order, session);
          order.stockDeductedAt = new Date();
          order.status = 'completed';
          order.statusHistory.push({ status: 'completed', userId: counterUser.id, userName: counterUser.name, note: 'Counter sale completed; stock deducted' });
        } else {
          order.status = 'accepted'; order.assignedTo = user.id; order.assignedName = user.name;
          order.statusHistory.push({ status: 'accepted', userId: user.id, userName: user.name, note: 'Assigned by the store manager for packing' });
        }
        await order.save({ session });
        await recordActivityEvent('sale_created', order, { id: order.createdById, name: order.createdByName, role: order.createdByRole }, session);
        result = normalizeOrder(order);
      });
      return result;
    } finally { await session.endSession(); }
  }
  function reserveDemoOrder(order, user, allowZeroStockSales = false, counterSale = false) {
    const unreservedSkus = [];
    for (const item of order.items) {
      if (item.allocations?.length) continue;
      const product = state.demoProductStore.find((entry) => entry.sku === item.sku);
      if (!product) { unreservedSkus.push(item.sku); continue; }
      try { applyOrderReservation(product, item, order.warehouse, allowZeroStockSales); }
      catch (error) { if (error.status !== 409) throw error; unreservedSkus.push(item.sku); }
    }
    if (unreservedSkus.length) order.notes = `Stock was not reserved for unmapped or unavailable items: ${[...new Set(unreservedSkus)].join(', ')}`;
    if (counterSale) {
      consumeDemoStock(order);
      order.stockDeductedAt = new Date().toISOString();
      order.status = 'completed'; order.assignedTo = ''; order.assignedName = '';
      order.statusHistory.push({ status: 'completed', userId: user.id, userName: user.name, note: 'Counter sale completed; stock deducted', at: new Date() });
    } else {
      order.status = 'accepted'; order.assignedTo = user.id; order.assignedName = user.name;
      order.statusHistory.push({ status: 'accepted', userId: user.id, userName: user.name, note: 'Accepted for packing', at: new Date() });
    }
    return order;
  }
  async function updateOrderStatus(orderId, target, user) {
    const transitions = { accepted: ['packing'], packing: ['packed'], packed: ['shipped'], shipped: ['completed'] };
    const session = await mongoose.startSession();
    try {
      let result;
      await session.withTransaction(async () => {
        const order = await Order.findById(orderId).session(session);
        if (!order) throw Object.assign(new Error('Order not found.'), { status: 404 });
        const manager = canManage(user);
        const packer = user.role === 'Packer';
        if (!manager && !packer) throw Object.assign(new Error('Only the assigned warehouse manager or packer can update this order.'), { status: 403 });
        if (manager ? !canManageWarehouse(user, order.warehouse) : (order.assignedTo !== user.id || order.warehouse !== user.warehouse)) throw Object.assign(new Error('You can only update orders assigned to you at your warehouse.'), { status: 403 });
        if (target === 'completed' && !manager) throw Object.assign(new Error('Only a Store Manager or Admin can mark an order complete.'), { status: 403 });
        if (packer && !['packing', 'packed', 'shipped'].includes(target)) throw Object.assign(new Error('Packers can only start packing, mark orders packed, or mark them shipped.'), { status: 403 });
        if (target === 'cancelled') {
          if (['packed', 'shipped', 'completed', 'cancelled'].includes(order.status)) throw Object.assign(new Error('This order cannot be cancelled at its current stage.'), { status: 409 });
          if (order.stockDeductedAt) {
            await restoreDeductedStock(order, session);
            await restoreOrderBackorders(order, session);
          } else if (order.status !== 'pending_approval') {
            if (['accepted', 'packing'].includes(order.status)) {
              await adjustReservations(order, -1, session);
            }
            await restoreOrderBackorders(order, session);
          }
        } else if (!(transitions[order.status] || []).includes(target)) {
          throw Object.assign(new Error(`Cannot move an order from ${order.status} to ${target}.`), { status: 409 });
        }
        if (target === 'packed') { if (!order.stockDeductedAt) await consumeReservedStock(order, session); order.packedBy = user.name; }
        order.status = target;
        order.statusHistory.push({ status: target, userId: user.id, userName: user.name, note: target === 'packed' ? order.stockDeductedAt ? 'Packing completed; stock was deducted at approval' : 'Packing completed; stock deducted' : '' });
        await order.save({ session });
        if (target === 'packed') await recordActivityEvent('order_packed', order, user, session);
        result = normalizeOrder(order);
      });
      return result;
    } finally { await session.endSession(); }
  }
  async function adjustReservations(order, direction, session) {
    for (const item of order.items) {
      if (!item.productId || !item.allocations?.length) continue;
      const product = await Product.findById(item.productId).session(session);
      if (!product) continue;
      for (const allocation of item.allocations || []) {
        const location = product.locations.find((entry) => entry.warehouse === allocation.warehouse && entry.rack === allocation.rack);
        if (location) location.reserved = Math.max(0, location.reserved + (allocation.quantity * direction));
      }
      await product.save({ session });
    }
  }
  async function restoreOrderBackorders(order, session) {
    for (const item of order.items) {
      if (!item.productId || !Number(item.backorderedQuantity || 0)) continue;
      const product = await Product.findById(item.productId).session(session);
      if (!product) continue;
      restoreBackorderedStock(product, item, order.warehouse);
      await product.save({ session });
    }
  }
  async function consumeReservedStock(order, session) {
    for (const item of order.items) {
      if (!item.productId || !item.allocations?.length) continue;
      const product = await Product.findById(item.productId).session(session);
      if (!product) throw Object.assign(new Error(`Product ${item.sku} is missing.`), { status: 409 });
      for (const allocation of item.allocations) {
        const location = product.locations.find((entry) => entry.warehouse === allocation.warehouse && entry.rack === allocation.rack);
        if (!location || location.qty < allocation.quantity || location.reserved < allocation.quantity) throw Object.assign(new Error(`Reserved stock for ${item.sku} changed.`), { status: 409 });
        location.qty -= allocation.quantity; location.reserved -= allocation.quantity;
      }
      await product.save({ session });
    }
  }
  async function restoreDeductedStock(order, session) {
    for (const item of order.items) {
      if (!item.productId || !item.allocations?.length) continue;
      const product = await Product.findById(item.productId).session(session);
      if (!product) throw Object.assign(new Error(`Product ${item.sku} is missing.`), { status: 409 });
      for (const allocation of item.allocations) {
        const location = product.locations.find((entry) => entry.warehouse === allocation.warehouse && entry.rack === allocation.rack);
        if (!location) throw Object.assign(new Error(`Stock location for ${item.sku} is missing.`), { status: 409 });
        location.qty += allocation.quantity;
      }
      await product.save({ session });
    }
    order.stockDeductedAt = null;
  }
  function consumeDemoStock(order) {
    for (const item of order.items) {
      const product = state.demoProductStore.find((entry) => entry.sku === item.sku);
      if (!product) continue;
      for (const allocation of item.allocations || []) {
        const location = product.locations.find((entry) => entry.warehouse === allocation.warehouse && entry.rack === allocation.rack);
        if (location) { location.qty -= allocation.quantity; location.reserved = Math.max(0, Number(location.reserved || 0) - allocation.quantity); }
      }
    }
  }
  function restoreDemoDeductedStock(order) {
    for (const item of order.items) {
      const product = state.demoProductStore.find((entry) => entry.sku === item.sku);
      if (!product) continue;
      for (const allocation of item.allocations || []) {
        const location = product.locations.find((entry) => entry.warehouse === allocation.warehouse && entry.rack === allocation.rack);
        if (location) location.qty += allocation.quantity;
      }
    }
    order.stockDeductedAt = null;
  }
  function cancelDemoReservation(order) {
    for (const item of order.items) {
      const product = state.demoProductStore.find((entry) => entry.sku === item.sku);
      for (const allocation of item.allocations || []) {
        const location = product?.locations.find((entry) => entry.warehouse === allocation.warehouse && entry.rack === allocation.rack);
        if (location) location.reserved = Math.max(0, Number(location.reserved || 0) - allocation.quantity);
      }
      if (product) restoreBackorderedStock(product, item, order.warehouse);
    }
  }
  async function findAccessibleOrder(orderId, user) {
    const order = state.dataSource === 'mongodb' ? await Order.findById(orderId).lean() : state.demoOrders.find((item) => item.id === orderId);
    if (!order) return null;
    if (!canInquire(user) && (String(order.assignedTo) !== user.id || order.warehouse !== user.warehouse)) return null;
    return order;
  }

  return { normalizeOrder, createOrderNumber, allocateFromProduct, applyOrderReservation, restoreBackorderedStock, reserveOrder, createAssignedOrder, reserveDemoOrder, updateOrderStatus, adjustReservations, restoreOrderBackorders, consumeReservedStock, restoreDeductedStock, consumeDemoStock, restoreDemoDeductedStock, cancelDemoReservation, findAccessibleOrder };
}

// Retry only collisions on generated references. Other duplicate keys retain
// their original error and must not cause a second business operation.
export async function saveWithOrderReferences(order, createOrderNumber, save, { generatedOrderNumber = true } = {}) {
  for (let attempt = 0; ; attempt++) {
    try { return await save(); }
    catch (error) {
      const keys = error?.keyPattern || error?.keyValue || {};
      const orderCollision = generatedOrderNumber && Boolean(keys.orderNumber);
      const invoiceCollision = Boolean(keys.invoiceNumber);
      if (error?.code !== 11000 || attempt >= 2 || (!orderCollision && !invoiceCollision)) throw error;
      if (orderCollision) order.orderNumber = createOrderNumber('SO');
      if (invoiceCollision) order.invoiceNumber = createOrderNumber('INV');
    }
  }
}

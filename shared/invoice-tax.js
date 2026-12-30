// Only hide tax details when every billed line was explicitly marked No GST.
export const isNoGstInvoice = items => Array.isArray(items) && items.length > 0 && items.every(item => item.noGst === true);

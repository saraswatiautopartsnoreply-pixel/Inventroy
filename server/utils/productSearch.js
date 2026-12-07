export function normalizeProductSearchValue(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function productSearchTerms(product) {
  const values = [
    product.sku, product.barcode, product.brand, product.name, product.category,
    ...(product.oe || []).slice(0, 30),
    ...(product.vehicleFitment || []).slice(0, 30).flatMap((fitment) => [fitment.make, fitment.model, fitment.engine]),
  ];
  const terms = new Set();
  for (const value of values) {
    const normalized = normalizeProductSearchValue(value).slice(0, 100);
    if (normalized.length < 2) continue;
    const words = String(value || '').split(/[^A-Z0-9]+/i).map(normalizeProductSearchValue).filter((word) => word.length >= 2);
    for (const word of [normalized, ...words]) {
      for (let start = 0; start <= word.length - 2; start += 1) terms.add(word.slice(start));
    }
  }
  return [...terms].slice(0, 2500);
}

export function productSearchQueryTerms(query) {
  return String(query || '').trim().split(/\s+/).map(normalizeProductSearchValue).filter((term) => term.length >= 2).slice(0, 12);
}

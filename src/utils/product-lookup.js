// Only open the creation form after a successful, empty catalog response.
export function productLookupAction(result, page = 1) {
  if (!result || !Number.isSafeInteger(result.total) || result.total < 0 || !Array.isArray(result.items)) {
    throw new Error('The catalog returned an invalid search result. Please try again.');
  }
  if (page !== 1) return 'choose';
  if (result.total === 0 && result.items.length === 0) return 'new';
  if (result.total === 1 && result.items.length === 1 && result.items[0]?.id) return 'edit';
  return 'choose';
}

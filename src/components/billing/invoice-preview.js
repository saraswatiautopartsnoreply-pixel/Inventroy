import invoiceCss from './invoice-document.css?inline';

// Build the preview from rendered elements so user-entered text stays escaped.
export function openInvoicePreview(element, { compact = false, items = [] } = {}) {
  if (!element) return false;
  const tab = window.open('', '_blank');
  if (!tab) return false;
  tab.opener = null;
  const doc = tab.document;
  doc.open();
  doc.write('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>');
  doc.close();
  doc.title = 'Invoice print preview';
  const style = doc.createElement('style');
  style.textContent = invoiceCss + `
    html, body { margin: 0; background: #e8edf1; font-family: Arial, sans-serif; }
    .preview-tools { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 20px; background: #172b40; color: white; }
    .preview-tools button { border: 0; border-radius: 5px; padding: 10px 16px; background: white; color: #172b40; font: 600 14px Arial; cursor: pointer; }
    .invoice-print-root { display: block; max-width: 210mm; margin: 20px auto; background: white; }
    .invoice-print-root .invoice-document { border: 0; border-radius: 0; padding: 12mm; }
    @media print {
      html, body { background: white; }
      .preview-tools { display: none !important; }
      .invoice-print-root { margin: 0; max-width: none; }
      .invoice-print-root .invoice-document { padding: 0; }
    }`;
  doc.head.appendChild(style);
  const toolbar = doc.createElement('div');
  toolbar.className = 'preview-tools';
  const label = doc.createElement('strong');
  label.textContent = 'Invoice print preview';
  const button = doc.createElement('button');
  button.type = 'button';
  button.textContent = 'Print / save PDF';
  button.addEventListener('click', () => tab.print());
  toolbar.append(label, button);
  const root = doc.createElement('div');
  root.className = 'invoice-print-root';
  const copy = doc.importNode(element, true);
  if (compact) {
    copy.querySelectorAll('.id-lines tbody tr').forEach((row, index) => {
      const cell = row.cells[1];
      if (!cell) return;
      const item = items[index] || {};
      const brand = doc.createElement('strong');
      brand.textContent = item.brand || 'Brand not recorded';
      const category = doc.createElement('small');
      category.textContent = item.category || 'Category not recorded';
      cell.replaceChildren(brand, category);
    });
  }
  root.appendChild(copy);
  doc.body.className = 'is-printing-invoice';
  doc.body.append(toolbar, root);
  tab.focus();
  return true;
}

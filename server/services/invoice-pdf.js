import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { createRequire } from 'node:module';
import path from 'node:path';
import { purchaseSettlement } from './purchase-entries.js';
import { isNoGstInvoice } from '../../shared/invoice-tax.js';
import { effectiveInvoiceDay, effectiveSaleDay } from '../../shared/sale-dates.js';

const require = createRequire(import.meta.url);
// PDFKit's font subsetter can fail on composite glyphs in the WOFF2 web font.
// Use the bundled static TrueType fonts for reliable PDF embedding.
const fontRoot = path.join(path.dirname(require.resolve('dejavu-fonts-ttf/package.json')), 'ttf');
const font = weight => path.join(fontRoot, weight === 700 ? 'DejaVuSans-Bold.ttf' : 'DejaVuSans.ttf');
const amount = value => 'INR ' + Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const date = value => value && !Number.isNaN(+new Date(value))
  ? new Date(value).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' }) : '—';

export function invoiceSnapshot(type, entry, profile = {}, compact = false, catalog = new Map()) {
  const sale = type === 'sales';
  const settlement = sale ? null : purchaseSettlement(entry).supplier;
  const lines = sale && (entry.items || []).some(item => item.approvalStatus)
    ? entry.items.filter(item => item.approvalStatus === 'approved') : entry.items?.length ? entry.items : [entry];
  return {
    title: sale ? 'Sales invoice' : 'Purchase record',
    reference: sale ? entry.invoiceNumber : entry.number,
    date: date(sale ? effectiveInvoiceDay(entry) : entry.reviewedAt || entry.createdAt),
    profile: Object.fromEntries(['legalName', 'address', 'state', 'stateCode', 'gstin', 'phone', 'email'].map(key => [key, String(profile[key] || '')])),
    recipient: sale ? entry.customer?.name || 'Not recorded' : entry.supplier || 'Not recorded',
    recipientDetails: sale ? [entry.customer?.address, entry.customer?.phone && 'Phone: ' + entry.customer.phone,
      entry.customer?.email, entry.customer?.gstin && 'GSTIN: ' + entry.customer.gstin].filter(Boolean)
      : [entry.supplierReference && 'Supplier reference: ' + entry.supplierReference].filter(Boolean),
    metadata: sale ? [['Order', entry.orderNumber], ...(entry.saleDate ? [['Sale date', date(effectiveSaleDay(entry))]] : []), ['Warehouse', entry.warehouse], ['Payment', entry.paymentStatus || 'unpaid']]
      : [['Warehouse', entry.warehouse], ['Payment', settlement.status], ['Due date', entry.supplierDueDate && date(entry.supplierDueDate)]],
    items: lines.map(item => {
      const brand = item.brand || catalog.get(item.sku)?.brand || '';
      const category = item.category || catalog.get(item.sku)?.category || '';
      return { description: compact ? brand || 'Brand not recorded' : item.name || item.sku || 'Item',
        detail: compact ? category || 'Category not recorded' : [item.sku, brand, category].filter(Boolean).join(' · '),
        quantity: Number(item.quantity || 0), unit: item.unit || 'PCS', unitPrice: Number(sale ? item.unitPrice : item.unitCost) || 0,
        gstRate: item.gstRate, noGst: sale && Boolean(item.noGst), gstIncluded: sale ? item.gstIncluded : true,
        total: sale ? Number(item.lineTotal || 0) : Math.round(Number(item.unitCost || 0) * 100) * Number(item.quantity || 0) / 100 };
    }),
    totals: sale ? [['Taxable subtotal', entry.subtotal], ...(entry.discountAmount > 0 ? [['Discount', -entry.discountAmount]] : []),
      ...(entry.shippingAmount > 0 ? [['Shipping', entry.shippingAmount]] : []), ['GST total', entry.taxAmount]] : [],
    grandLabel: sale ? 'Invoice total' : 'Purchase total · incl. tax',
    grandTotal: sale ? entry.total : settlement.totalPaise / 100,
    payment: sale ? [['Amount paid', entry.amountPaid || 0], ['Balance due', entry.balanceDue ?? Math.max(0, entry.total - (entry.amountPaid || 0))]]
      : [['Paid to supplier', settlement.paidPaise / 100], ['Outstanding', settlement.duePaise / 100]],
    notes: sale ? '' : [entry.notes, 'Internal purchase record. Refer to the supplier invoice for tax documentation.'].filter(Boolean).join(' '),
  };
}

export async function renderInvoicePdf(invoice, verificationUrl) {
  const hideGst = invoice.title === 'Sales invoice' && isNoGstInvoice(invoice.items);
  const qr = QRCode.create(verificationUrl, { errorCorrectionLevel: 'M' }).modules;
  const doc = new PDFDocument({ size: 'A4', margin: 42, bufferPages: true, compress: true, info: { Title: invoice.title + ' ' + invoice.reference } });
  const chunks = [];
  const result = new Promise((resolve, reject) => { doc.on('data', chunk => chunks.push(chunk)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject); });
  doc.registerFont('regular', font(400)); doc.registerFont('bold', font(700));
  const ink = '#172b40', muted = '#526779', accent = '#155a78', line = '#d5e1e8';
  const left = 42, right = 553, bottom = 770;
  const text = (value, x, y, width, options = {}) => {
    doc.font(options.bold ? 'bold' : 'regular').fontSize(options.size || 9).fillColor(options.color || ink)
      .text(String(value ?? ''), x, y, { width, align: options.align || 'left', lineGap: 1 });
  };
  const rule = y => doc.strokeColor(line).lineWidth(0.7).moveTo(left, y).lineTo(right, y).stroke();
  // Keep headings and values in the same column bounds in every PDF.
  const columns = hideGst ? {
    number: [48, 20], description: [72, 249], quantity: [326, 55],
    price: [386, 90], value: [482, 67],
  } : {
    number: [48, 20], description: [72, 210], quantity: [294, 52],
    price: [347, 85], gst: [436, 45], value: [482, 67],
  };
  const columnText = (value, column, y, options = {}) => {
    const [x, width] = columns[column];
    text(value, x, y, width, { align: ['quantity', 'price', 'gst', 'value'].includes(column) ? 'center' : 'left', ...options });
  };
  const tableHead = y => {
    doc.rect(left, y, right - left, 24).fill('#e8f0f4');
    [['#', 'number'], ['Item description', 'description'], ['Qty', 'quantity'], ['Unit price', 'price'], ...(!hideGst ? [['GST', 'gst']] : []), ['Amount', 'value']]
      .forEach(([label, column]) => columnText(label, column, y + 6, { bold: true, size: 8, color: accent }));
    return y + 29;
  };
  doc.rect(left, 35, right - left, 3).fill(accent);
  text(invoice.profile.legalName || 'Saraswati Inventory System', left, 49, 305, { bold: true, size: 16 });
  text(invoice.title.toUpperCase(), 355, 50, 198, { bold: true, size: 12, color: accent, align: 'right' });
  text(invoice.reference || '—', 320, 70, 233, { bold: true, size: 9, align: 'right' });
  text('Issued ' + invoice.date, 355, 85, 198, { color: muted, align: 'right' });
  const seller = [invoice.profile.address, invoice.profile.state && 'State: ' + invoice.profile.state + (invoice.profile.stateCode ? ' (' + invoice.profile.stateCode + ')' : ''),
    invoice.profile.gstin && 'GSTIN: ' + invoice.profile.gstin, invoice.profile.phone && 'Phone: ' + invoice.profile.phone, invoice.profile.email].filter(Boolean);
  let y = 78;
  for (const value of seller) { text(value, left, y, 305, { color: muted, size: 8 }); y = doc.y + 2; }
  y = Math.max(y + 10, 112); rule(y); y += 12;
  text(invoice.title === 'Sales invoice' ? 'BILL TO' : 'SUPPLIER', left, y, 245, { bold: true, color: accent });
  text('DOCUMENT DETAILS', 315, y, 238, { bold: true, color: accent }); y += 16;
  text(invoice.recipient, left, y, 250, { bold: true, size: 11 });
  let ly = doc.y + 3;
  for (const value of invoice.recipientDetails) { text(value, left, ly, 250, { color: muted }); ly = doc.y + 2; }
  let ry = y;
  for (const [label, value] of invoice.metadata.filter(([, value]) => value)) {
    text(label + ': ' + value, 315, ry, 238, { color: muted }); ry = doc.y + 3;
  }
  y = Math.max(ly, ry) + 12;
  y = tableHead(y);
  for (const [index, item] of invoice.items.entries()) {
    doc.font('regular').fontSize(9);
    const description = item.description + (item.detail ? '\n' + item.detail : '');
    const height = Math.max(24, doc.heightOfString(description, { width: columns.description[1], lineGap: 1 }) + 10);
    if (y + height > bottom) { doc.addPage(); y = tableHead(42); }
    columnText(index + 1, 'number', y + 3, { size: 8, color: muted });
    columnText(description, 'description', y + 3);
    columnText(item.quantity + ' ' + item.unit, 'quantity', y + 3, { size: 8 });
    columnText(amount(item.unitPrice), 'price', y + 3, { size: 8 });
    if (!hideGst) columnText(item.noGst || item.gstRate == null ? '—' : item.gstRate + '%' + (item.gstIncluded ? ' incl.' : ''), 'gst', y + 3, { size: 8 });
    columnText(amount(item.total), 'value', y + 3, { size: 8 });
    y += height; rule(y);
  }
  const totals = hideGst ? invoice.totals.filter(([label]) => label !== 'GST total')
    .map(([label, value]) => [label === 'Taxable subtotal' ? 'Subtotal' : label, value]) : invoice.totals;
  const summary = [...totals, [invoice.grandLabel, invoice.grandTotal], ...invoice.payment];
  const needed = summary.length * 19 + 145;
  if (y + needed > bottom) { doc.addPage(); y = 42; }
  y += 14;
  for (const [label, value] of summary) {
    const bold = label === invoice.grandLabel;
    if (bold) doc.rect(300, y - 3, 253, 20).fill('#e8f0f4');
    text(label, 307, y, 150, { bold, size: 9, color: bold ? accent : ink });
    text(amount(value), 457, y, 89, { bold, size: 9, align: 'right' }); y += 19;
  }
  y += 10; rule(y); y += 10;
  // Draw the QR as vector squares for a crisp print and a smaller compressed PDF.
  const quiet = 4, moduleSize = 100 / (qr.size + quiet * 2);
  doc.save().fillColor('#000000');
  for (let row = 0; row < qr.size; row++) {
    for (let col = 0; col < qr.size;) {
      if (!qr.get(row, col)) { col++; continue; }
      const start = col;
      while (col < qr.size && qr.get(row, col)) col++;
      doc.rect(left + (start + quiet) * moduleSize, y + (row + quiet) * moduleSize, (col - start) * moduleSize, moduleSize);
    }
  }
  doc.fill().restore();
  text(invoice.title === 'Sales invoice' ? 'Digital invoice' : 'Digital purchase record', 154, y + 8, 300, { bold: true, color: accent, size: 10 });
  text('Scan to view', 154, y + 26, 200, { color: muted, size: 8 });
  if (invoice.notes) text(invoice.notes, 154, y + 44, 275, { color: muted, size: 8 });
  text('Authorized signatory', 425, y + 85, 128, { color: muted, size: 8, align: 'right' });
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(i);
    text('Page ' + (i + 1) + ' of ' + range.count, 420, 785, 133, { size: 8, color: muted, align: 'right' });
  }
  doc.end();
  return result;
}

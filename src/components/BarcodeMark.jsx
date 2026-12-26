import { useEffect, useRef } from 'react';
import JsBarcode from 'jsbarcode';

export function BarcodeMark({ value, compact = false }) {
  const barcodeRef = useRef(null);
  useEffect(() => { if (barcodeRef.current && value) JsBarcode(barcodeRef.current, value, { format: 'CODE128', displayValue: false, width: compact ? 1 : 1.25, height: compact ? 22 : 29, margin: 3, lineColor: '#1d252b' }); }, [value, compact]);
  return <div className={`barcode ${compact ? 'barcode-compact' : ''}`} aria-label={`Code 128 barcode ${value}`}><svg ref={barcodeRef} role="img" aria-label={`Code 128 barcode ${value}`} /><span>{value}</span></div>;
}

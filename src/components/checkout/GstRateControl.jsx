

export function GstRateControl({ rate, onChange }) {
  return <div className="gst-rate-options" role="group" aria-label="GST rate">{[18, 5].map(value => <label className="inline-check" key={value}><input type="checkbox" checked={rate === value} onChange={() => onChange(value)} /><span>{value}% GST</span></label>)}</div>;
}

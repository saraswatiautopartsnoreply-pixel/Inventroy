import { useState } from 'react';
import { todayInIndia } from '../../utils/app-constants.js';

export function useSaleDates() {
  const [saleDate, setSaleDate] = useState(todayInIndia);
  const [issueDate, setIssueDate] = useState(null);
  return { saleDate, setSaleDate, invoiceIssueDate: issueDate ?? saleDate, setIssueDate };
}

export function SaleDateFields({ dates }) {
  const today = todayInIndia();
  return <>
    <label className="field"><span>Sale date</span><input type="date" required max={today} value={dates.saleDate} onChange={event => dates.setSaleDate(event.target.value)} /></label>
    <label className="field"><span>Invoice issue date</span><input type="date" required max={today} value={dates.invoiceIssueDate} onChange={event => dates.setIssueDate(event.target.value)} /></label>
  </>;
}

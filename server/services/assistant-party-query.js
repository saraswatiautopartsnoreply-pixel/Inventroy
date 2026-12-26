// Extract explicit party names from common English, Hindi and Hinglish phrasing.
// Never turn an unrecognized name into an all-parties query.
const generic = /^(?:who|whom|which|all|any|the|our|we|us|i|me|kis|kisko|kisse|kaun|hum|hame|hume|humein|hamko|humko|party|parties|supplier|customer)\b|^(?:किस|कौन|हम|हमें|हमको|पार्टी)(?:\s|$)/iu;

export function explicitPartyQuery(question) {
  const text = String(question || '').trim().replace(/^(?:nahi|nahin|no|actually)\s*[,،]?\s*/i, '');
  const patterns = [
    /\bpayment (?:made|sent) to\s+([\p{L}\p{M}][\p{L}\p{M} .'-]{0,60}?)(?=\s+(?:today|yesterday|in|for|last)\b|[?.,]|$)/iu,
    /\b(?:paid to|paid|paying)\s+([\p{L}\p{M}][\p{L}\p{M} .'-]{0,60}?)(?=\s+(?:today|yesterday|in|for|last)\b|[?.,]|$)/iu,
    /\b(?:should we pay|do we need to pay|have to pay|need to pay|must pay)\s+([\p{L}\p{M}][\p{L}\p{M} .'-]{0,60}?)(?=\s+(?:today|for|in|total)\b|[?.,]|$)/iu,
    /^(?:(?:hame|hume|humein|hamain|humko|hamko|humne|we|i|हमें|हमको|हमने)\s+)?([\p{L}\p{M}][\p{L}\p{M} .'-]{0,60}?)\s+(?:ko|se|ne|को|से|ने)\s+(?:kitna|kitni|kitne|kya|payment|paise|paisa|कितना|कितनी|कितने|क्या|पेमेंट|भुगतान|पैसे)/iu,
    /^([\p{L}\p{M}][\p{L}\p{M} .'-]{0,60}?)\s+(?:payment|पेमेंट|भुगतान)\s+(?:due|pending|outstanding|baaki|baki|बकाया|बाकी)/iu,
    /\b(?:do we owe|owe to|does|for|from|by)\s+([\p{L}\p{M}][\p{L}\p{M} .'-]{0,60}?)(?=\s+(?:owe|owed|have|pay|paid|in|today|yesterday|last|pending)\b|[?.,]|$)/iu,
    /^([\p{L}\p{M}][\p{L}\p{M} .'-]{0,60}?)\s+(?:ka|ki|ke|को|का|की)\s+(?:balance|due|kitna|kitni|kitne|payment|बकाया|कितना|कितनी|कितने|पेमेंट)/iu,
  ];
  for (const pattern of patterns) {
    const name = text.match(pattern)?.[1]?.trim();
    if (name && !generic.test(name)) return name;
  }
  return '';
}

export function isOutgoingPaymentHistory(question) {
  const q = String(question || '');
  return /\b(?:we|i)\s+(?:have\s+)?paid\b|\b(?:humne|hamne)\b|हमने|\bpayment (?:made|sent) to\b/i.test(q)
    && /\b(?:paid|payment|paise|paisa|diye|diya)\b|भुगतान|पेमेंट|पैसे|दिए|दिया/i.test(q)
    && !/\b(?:due|pending|dena|deni|lena|leni|owe)\b|बकाया|देना|देनी|लेना|लेनी/i.test(q);
}

// Keep financial amounts and direction anchored to the computed report.
export function verifiedFinanceNarration(report, narration, plan) {
  if (!narration?.answer || !report?.answer) return null;
  const amounts = text => [...String(text).matchAll(/₹\s*([\d,]+(?:\.\d+)?)/g)]
    .map(match => Number(match[1].replaceAll(',', '')));
  const expected = amounts(report.answer), actual = amounts(narration.answer);
  if (!expected.length || expected.length !== actual.length || expected.some((n, i) => n !== actual[i])) return null;
  if (plan?.query && report.rows?.length === 1 && !narration.answer.toLowerCase().includes(report.rows[0].label.toLowerCase())) return null;
  if (plan?.side === 'all') return null;
  if (plan?.side === 'payable' && (!/\b(?:owe|pay|payable|dena|deni|dene)\b|देना|देनी|देय/i.test(narration.answer)
    || /\b(?:receivable|receive|lena|leni)\b|लेना|लेनी/i.test(narration.answer))) return null;
  if (plan?.side === 'receivable' && (!/\b(?:owed|owes|receivable|receive|lena|leni)\b|लेना|लेनी/i.test(narration.answer)
    || /\b(?:we owe|we pay|dena|deni)\b|देना|देनी/i.test(narration.answer))) return null;
  return narration;
}

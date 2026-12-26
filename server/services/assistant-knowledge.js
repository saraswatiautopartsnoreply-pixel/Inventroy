import { isLanguageFollowup } from './inventory-assistant.js';

// Workflow guidance is curated from the application's available screens.
// Live quantities and balances must come from the authorized report tools.
export const extraGuides = {
  transactions: 'Open Transactions to review Documents, Cash movements, Outstanding balances and Pending links. Filter by warehouse and search by reference or party. Reload refreshes the view. Credit and debit notes are reporting entries. A note does not change stock, tax, invoices or balances. Verify actual Razorpay payments before recording a receipt.',
  imports: 'Open Import / export to review the available inventory import and export options. Use the format shown for the selected operation and check the preview or validation messages before submitting. Access depends on your role.',
  labels: 'Open Sticker labels to prepare product barcode labels. Search or select the product and check the SKU and label preview before printing.',
  vin: 'Open VIN Decoder and enter the vehicle identification number. Review the returned vehicle information and use Local Fitment to check the exact part against the vehicle. A missing result does not establish compatibility.',
  locations: 'Open Locations to review warehouse storage locations. Select the relevant warehouse and check the product location before updating a location if your role permits it.',
  cart: 'Open the cart from the top bar or New sale / cart. Add products, set quantities and prices, and check warehouse availability and GST. Enter the buyer and payment details. If an existing credit buyer matches, review the due warning and link the correct buyer before submitting.',
  assistant: 'Saraswati AI can read authorized sales, inventory, packing, purchases, credit, payment and transaction reports. Ask a question with a product, person, warehouse or period. Follow up with a different period or request Hindi or English. The assistant cannot change records.',
  security: 'Use Passkeys from the top bar to manage supported sign-in credentials. System settings and Team are available to authorized administrators. Contact an admin if you need account or role changes.',
};

export const extraGuidesHi = {
  transactions: 'Transactions में Documents, Cash movements, Outstanding balances और Pending links देखें। वेयरहाउस और संदर्भ से फ़िल्टर करें। Reload से जानकारी फिर लोड होती है। क्रेडिट और डेबिट नोट केवल रिपोर्ट में दर्ज होते हैं। इनसे स्टॉक, टैक्स, इनवॉइस या बकाया नहीं बदलता। Razorpay भुगतान की पुष्टि के बाद ही रसीद दर्ज करें।',
  imports: 'Import / export में उपलब्ध विकल्प देखें। चुने हुए विकल्प का फ़ाइल फ़ॉर्मेट और सत्यापन संदेश जाँचकर सबमिट करें। पहुँच आपकी भूमिका पर निर्भर है।',
  labels: 'Sticker labels में उत्पाद चुनें। प्रिंट करने से पहले SKU और लेबल का प्रीव्यू जाँचें।',
  vin: 'VIN Decoder में वाहन का पहचान नंबर डालें। वाहन की जानकारी देखकर Local Fitment में सही पार्ट की जाँच करें। परिणाम न मिलने से फिटमेंट की पुष्टि नहीं होती।',
  locations: 'Locations में वेयरहाउस की स्टोरेज लोकेशन देखें। सही वेयरहाउस चुनें। अनुमति होने पर लोकेशन अपडेट करें।',
  cart: 'ऊपर कार्ट या New sale / cart खोलें। उत्पाद, मात्रा, कीमत, GST और ग्राहक की जानकारी भरें। क्रेडिट खरीदार का मिलान होने पर बकाया देखकर सही खरीदार चुनें।',
  assistant: 'Saraswati AI आपकी अनुमति के अनुसार बिक्री, स्टॉक, पैकिंग, खरीद, भुगतान और लेनदेन की जानकारी पढ़ सकती है। उत्पाद, व्यक्ति, वेयरहाउस या अवधि बताकर पूछें। हिंदी या अंग्रेज़ी में जवाब भी माँग सकते हैं। असिस्टेंट रिकॉर्ड बदल नहीं सकती।',
  security: 'ऊपर Passkeys से समर्थित लॉगिन क्रेडेंशियल प्रबंधित करें। Team और System settings के लिए उचित अनुमति चाहिए। खाता बदलने के लिए एडमिन से संपर्क करें।',
};

export const extraGuidesHinglish = {
  transactions: 'Transactions mein Documents, Cash movements, Outstanding balances aur Pending links dekhein. Warehouse aur reference se filter karein. Reload se data refresh hota hai. Credit/debit notes reporting ke liye hain aur stock, tax, invoice ya balance nahi badalte. Razorpay payment verify hone ke baad receipt record karein.',
  imports: 'Import / export mein available option chunein. Uska file format aur validation messages check karke submit karein. Access role par depend karta hai.',
  labels: 'Sticker labels mein product chunein aur print se pehle SKU aur label preview check karein.',
  vin: 'VIN Decoder mein vehicle number enter karein. Details dekhkar Local Fitment mein exact part verify karein. Result na milne par fitment confirm nahi hota.',
  locations: 'Locations mein warehouse chunein aur product ki storage location dekhein. Permission ho to location update karein.',
  cart: 'Top cart ya New sale / cart kholein. Product, quantity, price, GST aur buyer details bharein. Credit buyer match ho to due check karke sahi buyer link karein.',
  assistant: 'Saraswati AI authorized sales, stock, packing, purchase, payment aur transaction records padh sakti hai. Product, person, warehouse ya period batakar poochhein. Hindi ya English mein jawab maang sakte hain. Yeh records change nahi karti.',
  security: 'Top bar mein Passkeys se sign-in credentials manage karein. Team aur System settings ke liye permission chahiye. Account changes ke liye admin se baat karein.',
};

export function localGuideTopic(question) {
  const q = String(question || '').toLowerCase();
  if (!/how (?:do|to|can|does)|where (?:is|are|can)|steps|guide|kaise|kaisa|kahan|kahaan|कैसे|कहाँ|कहां|किस तरह/.test(q)) return null;
  if (/transaction|ledger|credit note|debit note|लेनदेन|क्रेडिट नोट|डेबिट नोट/.test(q)) return 'transactions';
  if (/import|export|csv|इम्पोर्ट|एक्सपोर्ट/.test(q)) return 'imports';
  if (/sticker|barcode|label|बारकोड|लेबल/.test(q)) return 'labels';
  if (/\bvin\b|विन डिकोडर/.test(q)) return 'vin';
  if (/storage location|rack|लोकेशन|location page/.test(q)) return 'locations';
  if (/passkey|password|login|पासकी|लॉगिन/.test(q)) return 'security';
  if (/assistant|saraswati ai|असिस्टेंट/.test(q)) return 'assistant';
  if (/\bcart\b|checkout|new sale|चेकआउट/.test(q)) return 'cart';
  return null;
}

// Only route explicit availability questions here. Sales and fitment questions
// need their own records even when they mention a SKU.
export function validateStockLookup(plan) {
  if (!plan || typeof plan.query !== 'string' || !plan.query.trim() || plan.query.length > 80
    || !['ALL', 'KG', 'SPB', 'BG', 'PB'].includes(plan.warehouse)) return null;
  return { query: plan.query.trim(), warehouse: plan.warehouse };
}

// Ask the tool-calling agent to combine distinct reports when a question
// explicitly joins topics. Session activity stays on its dedicated local path.
export function isMultiReportQuestion(question) {
  const q = String(question || '').toLowerCase();
  if (!/\b(?:and|also|aur|or)\b|और/.test(q) || /activity|online|session|passkey|how (?:do|to|can)|kaise|कैसे/.test(q)) return false;
  // A single product's last-sale report already includes price, seller and packer.
  if (/last sale|last sold|who sold|kisne.*sell|किसने.*बेचा/.test(q)
    && !/stock|purchase|payment|credit buyer|fitment|स्टॉक|खरीद/.test(q)) return false;
  const domains = [
    /stock|available|availability|स्टॉक/,
    /sales?|sold|seller|price|बिक्री|बेचा/,
    /\borders?\b|ऑर्डर/,
    /pack(?:ing|ed|er)?|पैक/,
    /purchase|supplier|खरीद|सप्लायर/,
    /credit buyer|outstanding|dues?|बकाया/,
    /payment|razorpay|पेमेंट|भुगतान/,
    /fitment|vehicle application|फिटमेंट/,
  ];
  return domains.filter(pattern => pattern.test(q)).length >= 2;
}

export function localStockLookup(question, previous = null) {
  const q = String(question || '');
  const prior = validateStockLookup(previous);
  if (prior && isLanguageFollowup(q)) return prior;
  const warehouse = q.toUpperCase().match(/\b(KG|SPB|BG|PB)\b/)?.[1];
  if (prior && warehouse && /^(?:and|what about|how about|aur|और)\s+(?:in\s+)?(?:KG|SPB|BG|PB)\b/i.test(q.trim()))
    return { ...prior, warehouse };
  if (!/stock|available|availability|स्टॉक|उपलब्ध|kitne.*(pcs|piece)|kitna.*(stock|hai)/i.test(q)
    || /sales?|sold|sell|price|packing|packer|fitment|low stock|out.of.stock|बिक्री|कीमत|पैकिंग/i.test(q)) return null;
  const sku = q.match(/\b(?=[a-z0-9./-]*\d)(?=[a-z0-9./-]*[a-z])(?:[a-z0-9]+[-./])+[a-z0-9]+\b/i)?.[0]
    || q.match(/\b(?:sku|oe|part number)\s*[:#]?\s*([a-z0-9./-]*\d[a-z0-9./-]*)/i)?.[1];
  const name = q.match(/\b(?:stock|availability)\s+(?:of|for)\s+(.+?)(?=\s+(?:in|at|warehouse|today)\b|[?]|$)/i)?.[1]
    || q.match(/\bhow many\s+(.+?)\s+(?:are |is )?(?:in stock|available)\b/i)?.[1];
  const query = (sku || name || '').trim();
  if (!query || query.length > 80 || /^(?:all|products|items|stock)$/i.test(query)) return null;
  return validateStockLookup({ query, warehouse: warehouse || 'ALL' });
}

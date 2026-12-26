export interface QuoteEmailLineItem {
  nameSnapshot: string;
  sku: string;
  quantity: number;
  unitPriceSnapshot: string | number;
  taxRatePercent: string | number;
  lineTotal: string | number;
}

export interface QuoteEmailData {
  id: string;
  title: string;
  executiveSummary: string | null;
  body: string | null;
  currency: string;
  subtotal: string | number;
  discountTotal: string | number;
  taxTotal: string | number;
  totalAmount: string | number;
  items: QuoteEmailLineItem[];
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return entities[character];
  });
}

function money(value: string | number, currency: string): string {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return String(value) + ' ' + currency;
  try {
    return new Intl.NumberFormat('vi-VN', {
      style: 'currency',
      currency,
    }).format(amount);
  } catch {
    return amount.toLocaleString('vi-VN') + ' ' + currency;
  }
}

function paragraphs(value: string | null): string {
  if (!value) return '';
  return value
    .split(/\r?\n/)
    .map((line) => '<p style="margin:0 0 10px">' + escapeHtml(line) + '</p>')
    .join('');
}

export function buildQuoteEmailText(quote: QuoteEmailData): string {
  const lines = quote.items.map((item) =>
    '- ' + item.nameSnapshot + ' (' + item.sku + '), quantity ' +
    item.quantity + ', unit price ' + money(item.unitPriceSnapshot, quote.currency) +
    ', tax ' + item.taxRatePercent + '%, line total ' +
    money(item.lineTotal, quote.currency),
  );

  return [
    'Hello,',
    '',
    'Please find the approved quotation below.',
    'Quote: ' + quote.title,
    'Reference: ' + quote.id,
    '',
    quote.executiveSummary ?? '',
    quote.body ?? '',
    '',
    'Items:',
    ...lines,
    '',
    'Subtotal: ' + money(quote.subtotal, quote.currency),
    'Discount: ' + money(quote.discountTotal, quote.currency),
    'Tax: ' + money(quote.taxTotal, quote.currency),
    'Total: ' + money(quote.totalAmount, quote.currency),
    '',
    'This quotation was reviewed and approved by our team.',
  ].filter((line) => line !== '').join('\n');
}

export function buildQuoteEmailHtml(quote: QuoteEmailData): string {
  const rows = quote.items.map((item) =>
    '<tr>' +
      '<td style="padding:10px;border-bottom:1px solid #e5e7eb">' +
        '<strong>' + escapeHtml(item.nameSnapshot) + '</strong><br>' +
        '<span style="color:#64748b;font-size:12px">' + escapeHtml(item.sku) + '</span>' +
      '</td>' +
      '<td style="padding:10px;text-align:right;border-bottom:1px solid #e5e7eb">' + item.quantity + '</td>' +
      '<td style="padding:10px;text-align:right;border-bottom:1px solid #e5e7eb">' + escapeHtml(money(item.unitPriceSnapshot, quote.currency)) + '</td>' +
      '<td style="padding:10px;text-align:right;border-bottom:1px solid #e5e7eb">' + escapeHtml(String(item.taxRatePercent)) + '%</td>' +
      '<td style="padding:10px;text-align:right;border-bottom:1px solid #e5e7eb">' + escapeHtml(money(item.lineTotal, quote.currency)) + '</td>' +
    '</tr>',
  ).join('');

  const totals =
    '<tr><td colspan="4" style="padding:7px;text-align:right;color:#64748b">Subtotal</td><td style="padding:7px;text-align:right">' + escapeHtml(money(quote.subtotal, quote.currency)) + '</td></tr>' +
    '<tr><td colspan="4" style="padding:7px;text-align:right;color:#64748b">Discount</td><td style="padding:7px;text-align:right">' + escapeHtml(money(quote.discountTotal, quote.currency)) + '</td></tr>' +
    '<tr><td colspan="4" style="padding:7px;text-align:right;color:#64748b">Tax</td><td style="padding:7px;text-align:right">' + escapeHtml(money(quote.taxTotal, quote.currency)) + '</td></tr>' +
    '<tr><td colspan="4" style="padding:12px;text-align:right;font-weight:700">Total</td><td style="padding:12px;text-align:right;font-weight:700;font-size:18px">' + escapeHtml(money(quote.totalAmount, quote.currency)) + '</td></tr>';

  return '<!doctype html><html lang="en"><head><meta charset="utf-8"></head>' +
    '<body style="margin:0;padding:24px;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#1e293b">' +
    '<div style="max-width:720px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden">' +
    '<div style="padding:24px 28px;background:#17263b;color:#fff"><div style="font-size:11px;letter-spacing:2px;color:#b6d8ed">CRM QUOTATION</div><h1 style="font-size:22px;margin:8px 0 0">' + escapeHtml(quote.title) + '</h1><div style="margin-top:8px;font-size:12px;color:#dbeafe">Reference ' + escapeHtml(quote.id) + '</div></div>' +
    '<div style="padding:28px">' +
    '<p>Hello,</p><p>Please find the approved quotation below.</p>' +
    paragraphs(quote.executiveSummary) +
    paragraphs(quote.body) +
    '<h2 style="font-size:16px;margin:26px 0 10px">Quotation details</h2>' +
    '<table role="presentation" style="width:100%;border-collapse:collapse;font-size:13px"><thead><tr style="background:#f8fafc;text-align:left"><th style="padding:10px">Item</th><th style="padding:10px;text-align:right">Qty</th><th style="padding:10px;text-align:right">Unit price</th><th style="padding:10px;text-align:right">Tax</th><th style="padding:10px;text-align:right">Line total</th></tr></thead><tbody>' + rows + totals + '</tbody></table>' +
    '<p style="margin-top:24px;color:#475569;font-size:13px">This quotation was reviewed and approved by our team. Please reply to this email with any questions.</p>' +
    '</div><div style="padding:16px 28px;background:#f8fafc;border-top:1px solid #e2e8f0;color:#64748b;font-size:11px">CRM Operations · Approved customer quotation</div>' +
    '</div></body></html>';
}

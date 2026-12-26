import {
  buildQuoteEmailHtml,
  buildQuoteEmailText,
  type QuoteEmailData,
} from './quote-email.template.js';

describe('Quote email template', () => {
  const quote: QuoteEmailData = {
    id: 'quote-123',
    title: '<img src=x onerror=alert(1)> CRM proposal',
    executiveSummary: 'A safe <script>alert(1)</script> summary.',
    body: 'Implementation scope\nCustomer onboarding',
    currency: 'VND',
    subtotal: '100000.00',
    discountTotal: '0.00',
    taxTotal: '10000.00',
    totalAmount: '110000.00',
    items: [{
      nameSnapshot: '<b>CRM package</b>',
      sku: 'CRM-001',
      quantity: 2,
      unitPriceSnapshot: '50000.00',
      taxRatePercent: '10.00',
      lineTotal: '110000.00',
    }],
  };

  it('escapes AI-controlled quote text and renders the backend pricing snapshot', () => {
    const html = buildQuoteEmailHtml(quote);

    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;b&gt;CRM package&lt;/b&gt;');
    expect(html).toContain('110.000');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x');
  });

  it('includes line items and authoritative totals in the plain-text email', () => {
    const text = buildQuoteEmailText(quote);

    expect(text).toContain('CRM package');
    expect(text).toContain('Quantity 2');
    expect(text).toContain('Subtotal:');
    expect(text).toContain('Total:');
    expect(text).toContain('110.000');
  });
});

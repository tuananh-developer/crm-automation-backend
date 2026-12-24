import { buildFollowUpEmailHtml } from './follow-up-email.template.js';

describe('buildFollowUpEmailHtml', () => {
  it('renders the branded Signal Desk email shell around escaped message content', () => {
    const html = buildFollowUpEmailHtml(
      'Hello <script>alert("x")</script> & welcome\r\nThanks',
    );

    expect(html).toContain('SIGNAL DESK');
    expect(html).toContain('CRM OPERATIONS');
    expect(html).toContain('Customer communication');
    expect(html).toContain('A note from our team');
    expect(html).toContain('max-width:640px');
    expect(html).toContain('background-color:#17263b');
    expect(html).toContain('background-color:#3478a8');
    expect(html).toContain('background-color:#f1f5f9');
    expect(html).toContain('padding:42px 46px 44px');
    expect(html).toContain(
      '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; welcome<br />Thanks',
    );
    expect(html).not.toContain('<script>');
  });

  it('does not interpret HTML supplied in the message as markup', () => {
    const html = buildFollowUpEmailHtml('<img src=x onerror=alert(1)>');

    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toContain('<img src=x');
  });
});

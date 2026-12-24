import { buildFollowUpEmailHtml } from './follow-up-email.template.js';

describe('buildFollowUpEmailHtml', () => {
  it('uses the shared responsive email layout and escapes message content', () => {
    const html = buildFollowUpEmailHtml(
      'Hello <script>alert("x")</script> & welcome\r\nThanks',
    );

    expect(html).toContain('class="email-shell"');
    expect(html).toContain('max-width:600px');
    expect(html).toContain('background-color:#f3f6f5');
    expect(html).toContain('background-color:#0f766e');
    expect(html).toContain('This message was sent as part of a customer follow-up.');
    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; welcome<br />Thanks');
    expect(html).not.toContain('<script>');
  });

  it('does not interpret HTML supplied in the message as markup', () => {
    const html = buildFollowUpEmailHtml('<img src=x onerror=alert(1)>');

    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toContain('<img src=x');
  });
});

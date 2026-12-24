/**
 * Shared HTML shell for all CRM follow-up emails.
 *
 * Keep message content as plain text. This template is intentionally responsible
 * only for presentation so every follow-up step receives the same responsive
 * email layout without allowing template content to inject arbitrary HTML.
 */

const HTML_ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => HTML_ENTITIES[character]);
}

export function buildFollowUpEmailHtml(message: string): string {
  const safeMessage = escapeHtml(message)
    .replace(/\r\n?/g, '\n')
    .replace(/\n/g, '<br />');

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="x-apple-disable-message-reformatting" />
    <title>Follow-up message</title>
    <style>
      @media only screen and (max-width: 620px) {
        .email-shell { width: 100% !important; }
        .email-content { padding: 28px 22px !important; }
        .email-outer { padding: 24px 12px !important; }
      }
    </style>
  </head>
  <body style="margin:0;padding:0;background-color:#f3f6f5;font-family:Arial,Helvetica,sans-serif;color:#1f2937;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">
      A follow-up message from our team.
    </div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#f3f6f5" style="width:100%;background-color:#f3f6f5;border-collapse:collapse;">
      <tr>
        <td class="email-outer" align="center" style="padding:42px 16px;">
          <table class="email-shell" role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;border-collapse:separate;">
            <tr>
              <td style="padding:0 4px 14px;">
                <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                  <tr>
                    <td valign="middle" style="padding-right:9px;">
                      <span style="display:inline-block;width:9px;height:9px;border-radius:50%;background-color:#0f766e;font-size:0;line-height:0;">&nbsp;</span>
                    </td>
                    <td valign="middle" style="font-size:11px;line-height:16px;font-weight:700;letter-spacing:1.6px;color:#52635f;text-transform:uppercase;">
                      Follow-up message
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="background-color:#ffffff;border:1px solid #e3eae7;border-radius:18px;overflow:hidden;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:collapse;">
                  <tr>
                    <td height="5" bgcolor="#0f766e" style="height:5px;background-color:#0f766e;font-size:0;line-height:0;">&nbsp;</td>
                  </tr>
                  <tr>
                    <td class="email-content" style="padding:40px 44px 36px;">
                      <div style="font-size:15px;line-height:1.85;color:#33413e;overflow-wrap:anywhere;word-break:break-word;">
                        ${safeMessage}
                      </div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:20px 18px 0;font-size:11px;line-height:1.7;color:#899590;">
                This message was sent as part of a customer follow-up.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

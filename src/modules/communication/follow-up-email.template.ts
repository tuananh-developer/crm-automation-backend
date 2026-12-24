/**
 * Shared branded HTML shell for CRM follow-up emails.
 *
 * The message remains plain text supplied by FollowUpStep.contentTemplate.
 * Only the presentation is shared here; all user content is HTML-escaped.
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
    <title>Signal Desk</title>
    <style>
      @media only screen and (max-width: 680px) {
        .email-outer { padding: 20px 10px !important; }
        .email-shell { width: 100% !important; }
        .email-header { padding: 24px 22px !important; }
        .email-content { padding: 30px 24px 32px !important; }
        .email-footer { padding: 18px 22px !important; }
        .brand-name { font-size: 15px !important; }
      }
    </style>
  </head>
  <body style="margin:0;padding:0;background-color:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#243247;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">
    <div style="display:none!important;visibility:hidden;opacity:0;color:transparent;height:0;width:0;max-height:0;max-width:0;overflow:hidden;mso-hide:all;">
      A message from Signal Desk.
    </div>

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#f1f5f9" style="width:100%;border-collapse:collapse;background-color:#f1f5f9;">
      <tr>
        <td class="email-outer" align="center" style="padding:48px 18px;">
          <table class="email-shell" role="presentation" width="640" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:640px;border-collapse:separate;border-spacing:0;">

            <tr>
              <td style="padding:0 0 14px 2px;">
                <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;">
                  <tr>
                    <td valign="middle" style="padding-right:12px;">
                      <table role="presentation" width="38" height="38" cellspacing="0" cellpadding="0" border="0" bgcolor="#3478a8" style="width:38px;height:38px;border-collapse:separate;border-radius:11px;background-color:#3478a8;">
                        <tr>
                          <td align="center" valign="middle" style="font-size:19px;line-height:38px;font-weight:700;color:#ffffff;">S</td>
                        </tr>
                      </table>
                    </td>
                    <td valign="middle">
                      <div class="brand-name" style="font-size:16px;line-height:20px;font-weight:700;letter-spacing:0.4px;color:#17263b;">SIGNAL DESK</div>
                      <div style="padding-top:3px;font-size:9px;line-height:12px;font-weight:700;letter-spacing:1.8px;color:#718096;">CRM OPERATIONS</div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>

            <tr>
              <td style="overflow:hidden;border:1px solid #dfe7ef;border-radius:16px;background-color:#ffffff;box-shadow:0 12px 32px rgba(23,38,59,0.07);">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:collapse;">
                  <tr>
                    <td class="email-header" bgcolor="#17263b" style="padding:30px 42px;background-color:#17263b;border-bottom:4px solid #3478a8;">
                      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:collapse;">
                        <tr>
                          <td align="left" valign="middle">
                            <div style="font-size:10px;line-height:15px;font-weight:700;letter-spacing:2px;color:#9fc7e3;text-transform:uppercase;">Customer communication</div>
                            <div style="padding-top:7px;font-size:22px;line-height:29px;font-weight:600;letter-spacing:-0.3px;color:#ffffff;">A note from our team</div>
                          </td>
                          <td align="right" valign="middle" style="padding-left:12px;">
                            <span style="display:inline-block;padding:7px 10px;border:1px solid #42546b;border-radius:20px;font-size:9px;line-height:12px;font-weight:700;letter-spacing:1.2px;color:#d7e5f1;">MESSAGE</span>
                          </td>
                        </tr>
                      </table>
                    </td>
                  </tr>

                  <tr>
                    <td class="email-content" style="padding:42px 46px 44px;background-color:#ffffff;">
                      <div style="font-size:15px;line-height:1.85;font-weight:400;color:#334155;overflow-wrap:anywhere;word-break:break-word;">
                        ${safeMessage}
                      </div>
                    </td>
                  </tr>

                  <tr>
                    <td style="padding:0 46px;">
                      <div style="height:1px;background-color:#e8edf2;font-size:0;line-height:0;">&nbsp;</div>
                    </td>
                  </tr>

                  <tr>
                    <td class="email-footer" style="padding:20px 46px 22px;background-color:#fbfcfe;">
                      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:collapse;">
                        <tr>
                          <td align="left" valign="middle" style="font-size:11px;line-height:17px;font-weight:700;letter-spacing:0.3px;color:#526176;">
                            SIGNAL DESK
                          </td>
                          <td align="right" valign="middle" style="font-size:10px;line-height:16px;color:#8793a3;">
                            CRM Operations
                          </td>
                        </tr>
                      </table>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>

            <tr>
              <td align="center" style="padding:18px 18px 0;font-size:10px;line-height:16px;color:#8a97a8;">
                This email was sent by Signal Desk.
              </td>
            </tr>

          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

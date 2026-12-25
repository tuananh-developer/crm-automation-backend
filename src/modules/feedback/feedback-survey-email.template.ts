/**
 * Branded HTML email template for WF14 customer feedback survey invitations.
 * All dynamic content is HTML-escaped to prevent injection.
 */

const HTML_ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => HTML_ENTITIES[ch]);
}

export function buildFeedbackSurveyEmail(params: {
  customerName: string;
  companyName?: string | null;
  surveyUrl: string;
  expiresAt: Date;
}): { subject: string; text: string; html: string } {
  const safeName = escapeHtml(params.customerName || 'Quý khách');
  const orgSuffix = params.companyName ? ` (${params.companyName})` : '';
  const safeOrgSuffix = params.companyName
    ? ` (${escapeHtml(params.companyName)})`
    : '';
  const safeUrl = escapeHtml(params.surveyUrl);
  const expiresLabel = params.expiresAt.toLocaleDateString('vi-VN');

  const subject = 'Mời bạn đánh giá trải nghiệm dịch vụ - Signal Desk';
  const text = [
    `Xin chào ${params.customerName || 'Quý khách'}${orgSuffix},`,
    '',
    'Cảm ơn bạn đã tin tưởng sử dụng dịch vụ của Signal Desk.',
    'Vui lòng dành khoảng 1 phút chia sẻ đánh giá của bạn qua đường dẫn bảo mật (dùng 1 lần):',
    params.surveyUrl,
    '',
    `Đường dẫn có hiệu lực đến hết ngày ${expiresLabel}.`,
    '',
    'Trân trọng,',
    'Đội ngũ Signal Desk',
  ].join('\n');

  const html = `<!doctype html>
<html lang="vi">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Signal Desk — Khảo sát khách hàng</title>
  </head>
  <body style="margin:0;padding:0;background-color:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#243247;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f1f5f9;padding:40px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;width:100%;background:#ffffff;border:1px solid #dfe7ef;border-radius:16px;overflow:hidden;">
            <tr>
              <td bgcolor="#17263b" style="padding:28px 36px;border-bottom:4px solid #3478a8;">
                <div style="font-size:10px;letter-spacing:2px;color:#9fc7e3;font-weight:700;text-transform:uppercase;">Customer Feedback</div>
                <div style="padding-top:6px;font-size:21px;font-weight:600;color:#ffffff;">Mời bạn đánh giá chất lượng dịch vụ</div>
              </td>
            </tr>
            <tr>
              <td style="padding:32px 36px;font-size:15px;line-height:1.7;color:#334155;">
                <p style="margin:0 0 14px;">Xin chào <strong>${safeName}</strong>${safeOrgSuffix},</p>
                <p style="margin:0 0 20px;">Cảm ơn bạn đã đồng hành cùng <strong>Signal Desk</strong>. Mọi ý kiến đóng góp của bạn giúp chúng tôi cải thiện sản phẩm và hỗ trợ nhanh chóng hơn.</p>
                <p style="margin:0 0 24px;text-align:center;">
                  <a href="${safeUrl}" style="display:inline-block;padding:13px 26px;background-color:#173b2b;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;font-size:14px;">Gửi đánh giá của bạn</a>
                </p>
                <p style="margin:0 0 8px;font-size:12px;color:#64748b;">Nếu nút bấm không hoạt động, vui lòng sao chép đường dẫn sau vào trình duyệt:</p>
                <p style="margin:0 0 18px;font-size:12px;word-break:break-all;color:#3478a8;">${safeUrl}</p>
                <p style="margin:0;font-size:12px;color:#64748b;">Đường dẫn này chỉ sử dụng <strong>1 lần</strong> và có hiệu lực đến ngày <strong>${expiresLabel}</strong>.</p>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 36px;background:#fbfcfe;border-top:1px solid #e8edf2;font-size:11px;color:#64748b;">
                SIGNAL DESK · CRM Operations
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, text, html };
}

export const verificationEmailTemplate = (verificationLink: string) => `
      <div dir="rtl" style="font-family:Arial,sans-serif;max-width:600px;margin:auto">
        <h2>تحقق من بريدك الإلكتروني</h2>
        <p>اضغط على الرابط التالي لتفعيل حسابك:</p>
        <a href="${verificationLink}"
           style="background:#2563eb;color:#fff;padding:12px 24px;border-radius:6px;
                  text-decoration:none;display:inline-block;margin:8px 0">
          تفعيل الحساب
        </a>
        <p style="margin-top:16px;color:#666">الرابط صالح لمدة 24 ساعة.</p>
      </div>
    `;

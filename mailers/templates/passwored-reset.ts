export const passwordResetEmailTemplate = (resetLink: string) => `
      <div dir="rtl" style="font-family:Arial,sans-serif;max-width:600px;margin:auto">
        <h2>إعادة تعيين كلمة المرور</h2>
        <p>اضغط على الرابط التالي لإعادة تعيين كلمة المرور.
           الرابط صالح لمدة <strong>10 دقائق فقط</strong>.</p>
        <a href="${resetLink}"
           style="background:#dc2626;color:#fff;padding:12px 24px;border-radius:6px;
                  text-decoration:none;display:inline-block;margin:8px 0">
          إعادة تعيين كلمة المرور
        </a>
      </div>
    `;

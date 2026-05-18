type FirmAdminWelcomeVars = {
  firstName: string;
  firmName: string;
  tempPassword: string;
  verifyUrl: string;
  trialEndsAt: string;
};

export const firmAdminWelcomeTemplate = (vars: FirmAdminWelcomeVars) => `
  <div dir="rtl" style="font-family:Arial,sans-serif;max-width:600px;margin:auto;line-height:1.8">
    
    <h2 style="color:#111">مرحباً ${vars.firstName} 👋</h2>

    <p>
      تم إنشاء حسابك بنجاح في منصة <strong>${vars.firmName}</strong>.
    </p>

    <p>بيانات الدخول المؤقتة الخاصة بك:</p>
    <ul>
      <li><strong>كلمة المرور:</strong> ${vars.tempPassword}</li>
    </ul>

    <p>
      يرجى تفعيل حسابك من خلال الضغط على الزر التالي:
    </p>

    <a href="${vars.verifyUrl}"
       style="background:#2563eb;color:#fff;padding:12px 24px;border-radius:6px;
              text-decoration:none;display:inline-block;margin:12px 0">
      تفعيل الحساب
    </a>

    <p style="margin-top:16px">
      تنتهي الفترة التجريبية في: <strong>${vars.trialEndsAt}</strong>
    </p>

    <p style="color:#666;margin-top:20px">
      هذا الرابط صالح لمدة 24 ساعة.
    </p>

  </div>
`;

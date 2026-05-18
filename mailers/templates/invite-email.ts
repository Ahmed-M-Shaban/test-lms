export const inviteEmailTemplate = (
  firstName: string,
  invitationLink: string,
  roleLabel: string,
) => `
      <div dir="rtl" style="font-family:Arial,sans-serif;max-width:600px;margin:auto">
        <h2>مرحباً ${firstName}!</h2>
        <p>لقد تم دعوتك للانضمام إلى منظومة LMS Egypt بصفة ${roleLabel}.</p>
        <p>اضغط على الرابط التالي لإنشاء حسابك وتعيين كلمة مرورك:</p>
        <a href="${invitationLink}"
           style="background:#2563eb;color:#fff;padding:12px 24px;border-radius:6px;
                  text-decoration:none;display:inline-block;margin:8px 0">
          قبول الدعوة
        </a>
        <p style="margin-top:16px;color:#666">الرابط صالح لمدة 48 ساعة.</p>
      </div>
    `;

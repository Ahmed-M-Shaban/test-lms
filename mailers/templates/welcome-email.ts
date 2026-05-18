import { env } from "@/config/env.js";

export const welcomeEmailTemplate = (
  firmName: string,
  to: string,
  temporaryPassword: string,
) => `
      <div dir="rtl" style="font-family:Arial,sans-serif;max-width:600px;margin:auto">
        <h2>مرحباً بك في منظومة إدارة المحاماة</h2>
        <p>تم إنشاء حساب مكتبك <strong>${firmName}</strong> بنجاح.</p>
        <p><strong>البريد الإلكتروني:</strong> ${to}</p>
        <p><strong>كلمة المرور المؤقتة:</strong> ${temporaryPassword}</p>
        <p style="color:#dc2626">يرجى تغيير كلمة المرور فور تسجيل الدخول.</p>
        <a href="${env.CLIENT_URL}/login"
           style="background:#2563eb;color:#fff;padding:12px 24px;border-radius:6px;
                  text-decoration:none;display:inline-block;margin:8px 0">
          تسجيل الدخول
        </a>
      </div>
    `;

import { env } from "@/config/env.js";
import nodemailer from "./nodemailerClient.js";
import type { Attachment } from "nodemailer/lib/mailer/index.js";
import { verificationEmailTemplate } from "./templates/verification-email.js";
import { passwordResetEmailTemplate } from "./templates/passwored-reset.js";
import { welcomeEmailTemplate } from "./templates/welcome-email.js";
import { inviteEmailTemplate } from "./templates/invite-email.js";

type Params = {
  to: string | string[];
  subject: string;
  html: string;
  attachments?: Attachment[];
};

const mailer_sender = `${env.FROM_NAME} <${env.FROM_EMAIL}>`;

export const sendEmail = async (options: Params): Promise<void> => {
  await nodemailer.sendMail({
    from: mailer_sender,
    to: Array.isArray(options.to) ? options.to : [options.to],
    subject: options.subject,
    html: options.html,
    attachments: options.attachments,
  });
};

// ─── Pre-built senders ────────────────────────────────────────────────────────

/**
 * Sent after self-service firm signup. Token is raw (not hashed) — only the
 * hash is stored in the DB. The link carries the raw token as a URL param.
 */
export const sendVerificationEmail = async (
  to: string,
  token: string,
): Promise<void> => {
  const url = `${env.CLIENT_URL}/verify-email?token=${token}`;
  await sendEmail({
    to,
    subject: "Verify Your Email — LMS Egypt",
    html: verificationEmailTemplate(url),
  });
};

/**
 * Sent on forgot-password request. Token valid for 10 minutes only.
 */
export const sendPasswordResetEmail = async (
  to: string,
  token: string,
): Promise<void> => {
  const url = `${env.CLIENT_URL}/reset-password?token=${token}`;
  await sendEmail({
    to,
    subject: "إعادة تعيين كلمة المرور — LMS Egypt",
    html: passwordResetEmailTemplate(url),
  });
};

/**
 * Sent when Super Admin provisions a firm directly (Sprint 1).
 * Carries the temporary password — user must change on first login.
 */
export const sendWelcomeEmail = async (
  to: string,
  firmName: string,
  temporaryPassword: string,
): Promise<void> => {
  await sendEmail({
    to,
    subject: `مرحباً بك في LMS Egypt — ${firmName}`,
    html: welcomeEmailTemplate(firmName, to, temporaryPassword),
  });
};

/**
 * Sent when a FirmAdmin invites an employee.
 *
 * The calling service (UserService.inviteUser) is responsible for:
 *   1. Generating the raw token.
 *   2. Constructing the full invite URL.
 *   3. Storing the hashed token in the DB.
 *
 * This function receives only the final values needed for the email.
 * The `role` field is used to personalise the Arabic email subject and body.
 *
 * TD-13: Template is a functional Arabic HTML stub. A branded template
 * (consistent with the firm's identity) is deferred to Sprint 9 frontend polish.
 */
export const sendInviteEmail = async (
  to: string,
  firstName: string,
  token: string,
  role: string,
): Promise<void> => {
  const roleLabels: Record<string, string> = {
    lawyer: "محامي",
    secretary: "سكرتير",
  };

  const roleLabel = roleLabels[role] ?? role;

  const url = `${env.CLIENT_URL}/invite/accept?token=${token}`;

  await sendEmail({
    to,
    subject: `دعوتك للانضمام إلى منظومة LMS Egypt بصفة ${roleLabel}`,
    html: inviteEmailTemplate(firstName, url, roleLabel),
  });
};

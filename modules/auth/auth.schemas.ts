import { z } from "zod";

// ─── Reusable sub-schemas ─────────────────────────────────────────────────────

/**
 * Password policy — enforced on signup, invite-accept, and password reset.
 * Min 8 chars, at least one uppercase letter, at least one number.
 */
const passwordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .regex(/[A-Z]/, "Password must contain at least one uppercase letter")
  .regex(/[0-9]/, "Password must contain at least one number");

/** Standard 24-character MongoDB ObjectId string */
const objectIdSchema = z.string().length(24, "Invalid ID format");

// ─── Flow 1: Self-service firm signup ────────────────────────────────────────
// Creates Tenant + FirmAdmin atomically. No prior auth required.

export const FirmSignupSchema = z.object({
  body: z.object({
    firmName: z
      .string({
        error: (issue) =>
          issue.input === undefined
            ? "Firm name is required"
            : "Invalid firmName",
      })
      .min(2, { message: "Firm name must be at least 2 characters" })
      .max(100)
      .trim(),

    firmNameAr: z
      .string({
        error: (issue) =>
          issue.input === undefined
            ? "Arabic firm name is required"
            : "Invalid Arabic firm name",
      })
      .min(2, { message: "Arabic firm name must be at least 2 characters" })
      .max(100)
      .trim(),

    adminEmail: z
      .email({ message: "Invalid email address" })
      .toLowerCase()
      .trim(),
    adminPassword: passwordSchema,

    adminFirstName: z
      .string({
        error: (issue) =>
          issue.input === undefined
            ? "Admin first name is required"
            : "Invalid first name",
      })
      .min(1)
      .max(50)
      .trim(),

    adminLastName: z
      .string({
        error: (issue) =>
          issue.input === undefined
            ? "Admin last name is required"
            : "Invalid last name",
      })
      .min(1)
      .max(50)
      .trim(),

    phone: z
      .string()
      .min(10, { message: "Phone number must be at least 10 digits" })
      .max(15),
    subscriptionPlanId: objectIdSchema.optional(),
  }),
});

export type FirmSignupInput = z.infer<typeof FirmSignupSchema>["body"];

// ─── Login ────────────────────────────────────────────────────────────────────

export const LoginSchema = z.object({
  body: z.object({
    email: z.email(),
    password: z.string().min(1, "Password is required"),
  }),
});

export type LoginInput = z.infer<typeof LoginSchema>["body"];

// ─── Email verification ───────────────────────────────────────────────────────

export const VerifyEmailSchema = z.object({
  params: z.object({
    token: z.string().min(1),
  }),
});

// ─── Password reset ───────────────────────────────────────────────────────────

export const ForgotPasswordSchema = z.object({
  body: z.object({
    email: z.email(),
  }),
});

export const ResetPasswordSchema = z.object({
  params: z.object({
    token: z.string().min(1),
  }),
  body: z
    .object({
      password: passwordSchema,
      confirmPassword: z.string(),
    })
    .refine((data) => data.password === data.confirmPassword, {
      message: "Passwords do not match",
      path: ["confirmPassword"],
    }),
});

// ─── 2FA ─────────────────────────────────────────────────────────────────────

/**
 * Used at the 2FA gate during login — before any tokens are issued.
 * Accepts either a 6-digit TOTP code or an 8-character backup code.
 */
export const TwoFactorVerifySchema = z.object({
  body: z.object({
    userId: objectIdSchema,
    code: z.string().min(6).max(8),
  }),
});

/**
 * Used to confirm the first successful TOTP scan and activate 2FA.
 */
export const TwoFactorConfirmSchema = z.object({
  body: z.object({
    code: z.string().length(6, "TOTP code must be exactly 6 digits"),
  }),
});

/**
 * Requires password confirmation before disabling 2FA.
 */
export const TwoFactorDisableSchema = z.object({
  body: z.object({
    password: z.string().min(1, "Password is required to disable 2FA"),
  }),
});

// ─── Flow 3: Employee invite accept ──────────────────────────────────────────
// Tokenized link — sets password on a pre-created User record (Sprint 2).

export const AcceptInviteSchema = z.object({
  body: z
    .object({
      token: z.string().min(1, "Invite token is required"),
      password: passwordSchema,
      confirmPassword: z.string(),
    })
    .refine((data) => data.password === data.confirmPassword, {
      message: "Passwords do not match",
      path: ["confirmPassword"],
    }),
});

export const ValidateResetTokenSchema = z.object({
  params: z.object({
    token: z.string().min(1),
  }),
});

export const InviteDetailsSchema = z.object({
  params: z.object({
    token: z.string().min(1),
  }),
});

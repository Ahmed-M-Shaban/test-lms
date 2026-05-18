import { z } from "zod";
import mongoose from "mongoose";
import { Permission, UserRole } from "@/enums/index.js";

// ─── Reusable helpers ─────────────────────────────────────────────────────────

const objectId = z.string().refine((val) => mongoose.isValidObjectId(val), {
  message: "Invalid ID format",
});

const permissionsArray = z.array(z.enum(Permission)).optional();

// ─── List users (GET /) ───────────────────────────────────────────────────────

export const listUsersSchema = z.object({
  query: z.object({
    page: z.coerce.number().int().positive().default(1),
    limit: z.coerce.number().int().positive().max(100).default(20),
    role: z.enum(UserRole).optional(),
    isActive: z
      .enum(["true", "false"])
      .transform((v) => v === "true")
      .optional(),
    search: z.string().max(100).optional(),
  }),
});

// ─── Single user param (GET /:id, DELETE /:id) ────────────────────────────────

export const userParamsSchema = z.object({
  params: z.object({ id: objectId }),
});

// ─── Invite user (POST /invite) ───────────────────────────────────────────────

export const inviteUserSchema = z.object({
  body: z.object({
    email: z.email({ message: "Invalid email address" }).toLowerCase().trim(),
    firstName: z.string().min(1, "First name is required").max(50).trim(),
    lastName: z.string().min(1, "Last name is required").max(50).trim(),
    role: z.enum([UserRole.LAWYER, UserRole.SECRETARY], {
      message: `Role must be "${UserRole.LAWYER}" or "${UserRole.SECRETARY}"`,
    }),
    phone: z.string().min(10).max(15).optional(),
    permissions: permissionsArray,
  }),
});

// ─── Update user (PATCH /:id) ─────────────────────────────────────────────────

export const updateUserSchema = z.object({
  params: z.object({ id: objectId }),
  body: z.object({
    firstName: z.string().min(1).max(50).trim().optional(),
    lastName: z.string().min(1).max(50).trim().optional(),
    phone: z.string().min(10).max(15).optional(),
    permissions: permissionsArray,
  }),
});

// ─── Update user status (PATCH /:id/status) ───────────────────────────────────

export const updateUserStatusSchema = z.object({
  params: z.object({ id: objectId }),
  body: z.object({
    isActive: z.boolean(),
  }),
});

// ─── Update own profile (PATCH /me) ──────────────────────────────────────────

export const updateMeSchema = z.object({
  body: z.object({
    firstName: z.string().min(1).max(50).trim().optional(),
    lastName: z.string().min(1).max(50).trim().optional(),
    phone: z.string().min(10).max(15).optional(),
  }),
});

// ─── Inferred types ────────────────────────────────────────────────────────────

export type ListUsersQuery = z.infer<typeof listUsersSchema>["query"];
export type InviteUserInput = z.infer<typeof inviteUserSchema>["body"];
export type UpdateUserInput = z.infer<typeof updateUserSchema>["body"];
export type UpdateMeInput = z.infer<typeof updateMeSchema>["body"];

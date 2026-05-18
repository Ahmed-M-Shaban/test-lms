/**
 * Granular RBAC permission strings.
 *
 * Format: `resource:action`
 *
 * Usage:
 *   router.get('/cases', protect, checkSubscription, authorize(Permission.CASES_READ), controller.list)
 *
 * Rules:
 *   - `firm_admin` bypasses all permission checks (handled in authorize middleware).
 *   - `lawyer` and `secretary` start with DEFAULT_PERMISSIONS (see role-permissions.ts).
 *   - FirmAdmin can override any user's permissions[] array via PATCH /users/:id.
 *   - Permissions are stored in User.permissions[] and loaded from DB on every
 *     request by the Passport JWT strategy (never embedded in the JWT itself).
 *   - Never remove a value — this would silently revoke access for existing users
 *     whose permissions[] arrays contain the old string.
 */
export enum Permission {
  // ── Users ──────────────────────────────────────────────────────────────────
  USERS_READ = "users:read",
  USERS_WRITE = "users:write",

  // ── Clients ────────────────────────────────────────────────────────────────
  CLIENTS_READ = "clients:read",
  CLIENTS_WRITE = "clients:write",

  // ── Powers of Attorney ─────────────────────────────────────────────────────
  POA_READ = "poa:read",
  POA_WRITE = "poa:write",

  // ── Cases ──────────────────────────────────────────────────────────────────
  CASES_READ = "cases:read",
  CASES_WRITE = "cases:write",

  // ── Sessions ───────────────────────────────────────────────────────────────
  SESSIONS_READ = "sessions:read",
  SESSIONS_WRITE = "sessions:write",

  // ── Tasks ──────────────────────────────────────────────────────────────────
  TASKS_READ = "tasks:read",
  TASKS_WRITE = "tasks:write",

  // ── Payments ───────────────────────────────────────────────────────────────
  PAYMENTS_READ = "payments:read",
  PAYMENTS_WRITE = "payments:write",

  // ── Documents ──────────────────────────────────────────────────────────────
  DOCUMENTS_READ = "documents:read",
  DOCUMENTS_WRITE = "documents:write",
}

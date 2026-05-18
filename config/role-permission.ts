import { Permission, type UserRole } from "@/enums/index.js";

/**
 * Default permission sets assigned to new users at invite time.
 *
 * Design decisions (locked in OD-2, Sprint 2):
 *   - `firm_admin` is NOT in this map. The `authorize` middleware short-circuits
 *     for firm_admin before checking the permissions array — firm admins are
 *     omnipotent within their tenant and have no stored permissions array.
 *   - `lawyer` gets broad read/write access to all case-facing data.
 *   - `secretary` gets read-only access to most modules and write access
 *     only to tasks and documents (administrative support role).
 *   - FirmAdmin can override any individual user's permissions[] array via
 *     PATCH /api/v1/users/:id to grant or revoke specific permissions.
 *
 * TD-12 (open): If DEFAULT_PERMISSIONS changes in the future, existing users'
 * stored permissions[] arrays become stale. No migration path exists yet.
 * A "reset to role defaults" feature is deferred until requested.
 */
export const DEFAULT_PERMISSIONS: Record<
  UserRole.LAWYER | UserRole.SECRETARY,
  Permission[]
> = {
  lawyer: [
    Permission.CLIENTS_READ,
    Permission.CLIENTS_WRITE,
    Permission.POA_READ,
    Permission.POA_WRITE,
    Permission.CASES_READ,
    Permission.CASES_WRITE,
    Permission.SESSIONS_READ,
    Permission.SESSIONS_WRITE,
    Permission.TASKS_READ,
    Permission.TASKS_WRITE,
    Permission.DOCUMENTS_READ,
    Permission.DOCUMENTS_WRITE,
    Permission.PAYMENTS_READ,
    Permission.PAYMENTS_WRITE,
  ],
  secretary: [
    Permission.CLIENTS_READ,
    Permission.POA_READ,
    Permission.CASES_READ,
    Permission.SESSIONS_READ,
    Permission.TASKS_READ,
    Permission.TASKS_WRITE,
    Permission.DOCUMENTS_READ,
    Permission.DOCUMENTS_WRITE,
    Permission.PAYMENTS_READ,
  ],
};

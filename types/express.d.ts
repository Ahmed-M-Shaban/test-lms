// This file augments the Express namespace so req.user is fully typed
// everywhere without casting. The `export {}` is required to make TypeScript
// treat this as a module rather than a global script.

declare global {
  namespace Express {
    interface User {
      _id: string;
      tenantId: string | null; // null for super_admin — they have no tenant
      role: string;
      email: string;
      permissions: string[]; // loaded fresh from DB by Passport strategy on every request — NOT embedded in the JWT payload
    }
  }
}

export {};

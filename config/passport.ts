import passport from "passport";
import { Strategy as JwtStrategy, ExtractJwt } from "passport-jwt";
import type { StrategyOptions } from "passport-jwt";
import type { Request } from "express";
import { User } from "@/models/User.model.js";
import { SuperAdmin } from "@/models/SuperAdmin.model.js";
import { env } from "./env.js";
import { TokenAudience } from "@/enums/index.js";

// ─── Cookie extractor ─────────────────────────────────────────────────────────

/**
 * Pull the access token from the `access_token` HttpOnly cookie.
 * Tokens are NEVER read from Authorization headers in this project.
 */
const cookieExtractor = (req: Request): string | null =>
  req?.cookies?.access_token ?? null;

// ─── Strategy options ─────────────────────────────────────────────────────────

const options: StrategyOptions = {
  jwtFromRequest: ExtractJwt.fromExtractors([cookieExtractor]),
  secretOrKey: env.JWT_ACCESS_SECRET,
  audience: Object.values(TokenAudience),
  algorithms: ["HS256"],
  // passReqToCallback: true,
};

// ─── Strategy ─────────────────────────────────────────────────────────────────

passport.use(
  new JwtStrategy(
    options,
    async (
      payload: { sub: string; tenantId: string | null; role: string },
      done,
    ) => {
      try {
        // Super Admin is stored in a separate collection — route by role first
        if (payload.role === "super_admin") {
          const admin = await SuperAdmin.findById(payload.sub);
          if (!admin) return done(null, false);

          return done(null, {
            _id: admin._id.toString(),
            tenantId: null, // Super Admin has no tenant
            role: "super_admin",
            email: admin.email,
            permissions: [], // Super Admin bypasses RBAC entirely
          });
        }

        // Regular tenant user — load permissions fresh from DB on every request.
        // Permissions are NOT embedded in the JWT payload (tokens are short-lived
        // but permission changes must take effect immediately without re-issuing tokens).
        const user = await User.findById(payload.sub).select("+permissions");

        if (!user || !user.isActive) return done(null, false);

        return done(null, {
          _id: user._id.toString(),
          tenantId: user.tenant.toString(),
          role: user.role,
          email: user.email,
          permissions: user.permissions ?? [],
        });
      } catch (err) {
        return done(err, false);
      }
    },
  ),
);

export default passport;

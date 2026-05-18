/**
 * PaymobStatus — controlled enum for Paymob transaction states.
 *
 * Replaces the free-text `paymobStatus: String` scaffold from Sprint 7 (TD-37).
 * Maps directly to the boolean flags on Paymob's transaction callback object:
 *   obj.success      → Success
 *   obj.pending      → Pending
 *   obj.is_voided    → Voided
 *   obj.is_refunded  → Refunded
 *   (none of above)  → Failed
 */
export enum PaymobStatus {
  Pending = "pending",
  Success = "success",
  Failed = "failed",
  Voided = "voided",
  Refunded = "refunded",
}

import { db } from "@/lib/db";
import { Role } from "@/lib/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { emailService } from "@/lib/email-service";

/**
 * Changes to another account made by an administrator: its role, and its ban from the community.
 * The rules live here so every entry point (back-office pages, community moderation) applies the same ones.
 */

export const ASSIGNABLE_ROLES = [Role.STUDENT, Role.INSTRUCTOR, Role.ADMIN] as const;

export type UserAdminError =
  | "INVALID_ROLE"
  | "NOT_FOUND"
  /** An administrator cannot change their own role or ban themselves: they would lock themselves out */
  | "SELF"
  /** The last administrator cannot be demoted: nobody could manage the platform any more */
  | "LAST_ADMIN"
  /** An administrator account cannot be banned: demote it first */
  | "PROTECTED_ADMIN"
  /** An administrator's second factor is never reset from the back-office: it is the lock on the whole platform */
  | "ADMIN_TARGET"
  /** There is nothing to reset: the account has no second factor */
  | "NO_SECOND_FACTOR";

export type UserAdminResult = { ok: true } | { ok: false; code: UserAdminError };

const ADMIN_LOCK = 7_301_001;

export const USER_ADMIN_MESSAGES: Record<UserAdminError, string> = {
  INVALID_ROLE: "Rôle inconnu.",
  NOT_FOUND: "Utilisateur introuvable.",
  SELF: "Vous ne pouvez pas modifier votre propre compte ici.",
  LAST_ADMIN: "C'est le dernier administrateur : il ne peut pas être rétrogradé.",
  PROTECTED_ADMIN: "Un administrateur ne peut pas être suspendu : changez d'abord son rôle.",
  ADMIN_TARGET: "La double authentification d'un administrateur ne se réinitialise pas ici.",
  NO_SECOND_FACTOR: "Ce compte n'a pas de double authentification.",
};

export async function changeUserRole(actorId: string, targetId: string, role: string): Promise<UserAdminResult> {
  if (!(ASSIGNABLE_ROLES as readonly string[]).includes(role)) return { ok: false, code: "INVALID_ROLE" };
  if (actorId === targetId) return { ok: false, code: "SELF" };

  return db.$transaction(async (tx) => {
    // Two administrators demoting each other at the same time must not leave the platform without one
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ADMIN_LOCK})`;

    const target = await tx.user.findUnique({ where: { id: targetId }, select: { role: true } });
    if (!target) return { ok: false, code: "NOT_FOUND" } as const;
    if (target.role === role) return { ok: true } as const;

    if (target.role === Role.ADMIN) {
      const otherAdmins = await tx.user.count({ where: { role: Role.ADMIN, id: { not: targetId } } });
      if (otherAdmins === 0) return { ok: false, code: "LAST_ADMIN" } as const;
    }

    await tx.user.update({ where: { id: targetId }, data: { role: role as Role } });
    // Committed or rolled back with the change itself
    await writeAudit(
      { actorId, action: "user.role_changed", targetType: "user", targetId, metadata: { from: target.role, to: role } },
      tx,
    );
    return { ok: true } as const;
  });
}

export async function setUserBan(actorId: string, targetId: string, banned: boolean): Promise<UserAdminResult> {
  if (actorId === targetId) return { ok: false, code: "SELF" };

  const target = await db.user.findUnique({ where: { id: targetId }, select: { role: true } });
  if (!target) return { ok: false, code: "NOT_FOUND" };
  if (banned && target.role === Role.ADMIN) return { ok: false, code: "PROTECTED_ADMIN" };

  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: targetId }, data: { isBanned: banned } });
    await writeAudit({ actorId, action: banned ? "user.banned" : "user.unbanned", targetType: "user", targetId }, tx);
  });
  return { ok: true };
}

/**
 * Removes the second factor of another account (a lost phone with no backup codes) and ends its sessions. The person
 * signs in with their password and sets a new factor up; a staff role stays unusable until they have (lib/auth-policy.ts).
 * Never for an administrator or for oneself: that is the break-glass script of docs/AUTH-HARDENING-2026-11.md.
 */
export async function resetUserTwoFactor(actorId: string, targetId: string): Promise<UserAdminResult> {
  if (actorId === targetId) return { ok: false, code: "SELF" };

  const target = await db.user.findUnique({
    where: { id: targetId },
    select: { role: true, name: true, email: true, twoFactorEnabled: true, _count: { select: { twoFactors: true } } },
  });
  if (!target) return { ok: false, code: "NOT_FOUND" };
  if (target.role === Role.ADMIN) return { ok: false, code: "ADMIN_TARGET" };
  if (!target.twoFactorEnabled && target._count.twoFactors === 0) return { ok: false, code: "NO_SECOND_FACTOR" };

  await db.$transaction(async (tx) => {
    await tx.twoFactor.deleteMany({ where: { userId: targetId } });
    await tx.user.update({ where: { id: targetId }, data: { twoFactorEnabled: false } });
    // A session opened with the old factor must not outlive it
    await tx.session.deleteMany({ where: { userId: targetId } });
    await writeAudit(
      { actorId, action: "user.two_factor_disabled", targetType: "user", targetId, metadata: { via: "admin-reset" } },
      tx,
    );
  });

  try {
    const template = emailService.twoFactorChanged(target.name || "Utilisateur", false);
    await emailService.sendEmail({ to: target.email, subject: template.subject, html: template.html });
  } catch (error) {
    console.error("two-factor notice failed", error instanceof Error ? error.message : error);
  }
  return { ok: true };
}

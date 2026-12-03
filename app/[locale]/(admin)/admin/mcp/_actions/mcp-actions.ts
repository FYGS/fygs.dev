"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { createMcpTokenAsAdmin, revokeMcpTokenAsAdmin, revokeOauthGrant } from "@/lib/mcp/admin";
import { MCP_SCOPES, MCP_TOKEN_MAX_DAYS } from "@/lib/mcp/token";

export type CreateTokenState = { ok: true; token: string; expiresAt: string; name: string } | { ok: false; message: string } | null;
export type RevokeTokenState = { ok: boolean; message: string } | null;

/** Only an administrator manages MCP tokens; the check is repeated here, the page guard is not enough. */
async function adminId(): Promise<string | null> {
  const session = await auth.api.getSession({ headers: await headers() });
  return session?.user.role === "ADMIN" && !session.user.pendingStaffRole ? session.user.id : null;
}

export async function createTokenAction(_previous: CreateTokenState, formData: FormData): Promise<CreateTokenState> {
  const actor = await adminId();
  if (!actor) return { ok: false, message: "Réservé aux administrateurs." };

  const days = Number(formData.get("days"));
  if (!Number.isInteger(days) || days < 1 || days > MCP_TOKEN_MAX_DAYS) {
    return { ok: false, message: `La durée doit être de 1 à ${MCP_TOKEN_MAX_DAYS} jours.` };
  }
  const scopes = MCP_SCOPES.filter((scope) => formData.get(`scope:${scope}`) === "on");
  if (scopes.length === 0) return { ok: false, message: "Choisissez au moins une portée." };

  const name = String(formData.get("name") ?? "");
  const result = await createMcpTokenAsAdmin({ actorId: actor, email: String(formData.get("email") ?? ""), name, scopes, days });
  if (!result.ok) return { ok: false, message: result.error };
  revalidatePath("/admin/mcp");
  return { ok: true, token: result.token, expiresAt: result.expiresAt.toISOString(), name: name.trim() };
}

export async function revokeTokenAction(_previous: RevokeTokenState, formData: FormData): Promise<RevokeTokenState> {
  const actor = await adminId();
  if (!actor) return { ok: false, message: "Réservé aux administrateurs." };
  const done = await revokeMcpTokenAsAdmin(actor, String(formData.get("id") ?? ""));
  revalidatePath("/admin/mcp");
  return done ? { ok: true, message: "Jeton révoqué : il est refusé dès la requête suivante." } : { ok: false, message: "Aucun jeton actif avec cet identifiant." };
}

export async function revokeGrantAction(_previous: RevokeTokenState, formData: FormData): Promise<RevokeTokenState> {
  const actor = await adminId();
  if (!actor) return { ok: false, message: "Réservé aux administrateurs." };
  const done = await revokeOauthGrant(actor, String(formData.get("id") ?? ""));
  revalidatePath("/admin/mcp");
  return done
    ? { ok: true, message: "Accès retiré : l'assistant ne peut plus renouveler son jeton (15 minutes au plus pour celui déjà émis)." }
    : { ok: false, message: "Aucun accès avec cet identifiant." };
}

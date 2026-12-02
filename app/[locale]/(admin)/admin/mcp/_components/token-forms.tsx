"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { createTokenAction, revokeGrantAction, revokeTokenAction, type CreateTokenState, type RevokeTokenState } from "../_actions/mcp-actions";

const FIELD = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";

/** The clear token is shown once, right after creation: it is not stored and cannot be read again. */
export function CreateTokenForm({ maxDays }: { maxDays: number }) {
  const [state, action, pending] = useActionState<CreateTokenState, FormData>(createTokenAction, null);

  return (
    <div className="space-y-4">
      <form action={action} className="grid gap-4 md:grid-cols-2">
        <div className="space-y-1">
          <label htmlFor="mcp-email" className="text-sm font-medium">
            Compte INSTRUCTOR
          </label>
          <input id="mcp-email" name="email" type="email" required autoComplete="off" className={FIELD} placeholder="assistant@…" />
        </div>
        <div className="space-y-1">
          <label htmlFor="mcp-name" className="text-sm font-medium">
            Nom du jeton
          </label>
          <input id="mcp-name" name="name" type="text" required maxLength={80} className={FIELD} placeholder="Claude Code (staging)" />
        </div>
        <div className="space-y-1">
          <label htmlFor="mcp-days" className="text-sm font-medium">
            Durée (jours, {maxDays} au plus)
          </label>
          <input id="mcp-days" name="days" type="number" min={1} max={maxDays} defaultValue={maxDays} required className={FIELD} />
        </div>
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium">Portées</legend>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="scope:read" defaultChecked /> Lecture (programmes, audit)
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="scope:draft:write" /> Écriture de brouillons (ne publie jamais)
          </label>
        </fieldset>
        <div className="md:col-span-2">
          <Button type="submit" disabled={pending}>
            {pending ? "Création…" : "Créer le jeton"}
          </Button>
        </div>
      </form>

      {state && !state.ok && (
        <p role="alert" className="text-sm text-red-400">
          {state.message}
        </p>
      )}
      {state?.ok && (
        <div role="status" className="space-y-2 rounded-md border border-amber-500/50 bg-amber-500/10 p-4">
          <p className="text-sm font-medium">
            Jeton « {state.name} » créé, valable jusqu&apos;au {new Date(state.expiresAt).toLocaleDateString("fr-FR")}. Copiez-le maintenant : il ne sera plus jamais affiché.
          </p>
          <input readOnly value={state.token} aria-label="Jeton" onFocus={(event) => event.currentTarget.select()} className={`${FIELD} font-mono`} />
        </div>
      )}
    </div>
  );
}

export function RevokeTokenButton({ id, name }: { id: string; name: string }) {
  const [state, action, pending] = useActionState<RevokeTokenState, FormData>(revokeTokenAction, null);
  return (
    <form action={action} className="flex flex-col items-start gap-1">
      <input type="hidden" name="id" value={id} />
      <Button type="submit" variant="outline" size="sm" disabled={pending} aria-label={`Révoquer le jeton ${name}`}>
        {pending ? "Révocation…" : "Révoquer"}
      </Button>
      {state && (
        <span role={state.ok ? "status" : "alert"} className={`text-xs ${state.ok ? "text-green-500" : "text-red-400"}`}>
          {state.message}
        </span>
      )}
    </form>
  );
}

export function RevokeGrantButton({ id, name }: { id: string; name: string }) {
  const [state, action, pending] = useActionState<RevokeTokenState, FormData>(revokeGrantAction, null);
  return (
    <form action={action} className="flex flex-col items-start gap-1">
      <input type="hidden" name="id" value={id} />
      <Button type="submit" variant="outline" size="sm" disabled={pending} aria-label={`Retirer l'accès de ${name}`}>
        {pending ? "Retrait…" : "Retirer l'accès"}
      </Button>
      {state && (
        <span role={state.ok ? "status" : "alert"} className={`text-xs ${state.ok ? "text-green-500" : "text-red-400"}`}>
          {state.message}
        </span>
      )}
    </form>
  );
}

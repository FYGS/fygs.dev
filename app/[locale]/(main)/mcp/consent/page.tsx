"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Bot } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { hardNavigate } from "@/lib/browser-effects";

const SCOPE_LABELS: Record<string, string> = {
  read: "Lire vos formations (programme, état d'avancement, audit de complétude).",
  "draft:write": "Écrire des brouillons de formations. Jamais publier, supprimer, toucher aux prix, aux accès ou aux paiements.",
  offline_access: "Rester connecté jusqu'à ce que vous révoquiez l'accès (jusqu'à 30 jours sans nouvelle autorisation).",
};

/**
 * The consent screen of the OAuth flow of the MCP connectors (docs/specs/mcp-authoring.md, amendment 5). The plugin sends
 * the browser here with the signed query of the request; the answer goes back to the plugin, which returns where to go.
 * Everything the client declared about itself (its name) is shown as plain text: nothing is rendered as a link or an image.
 */
function ConsentContent() {
  const params = useSearchParams();
  const clientId = params.get("client_id") ?? "";
  const scopes = (params.get("scope") ?? "").split(/\s+/).filter(Boolean);
  const [clientName, setClientName] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!clientId) return;
    let cancelled = false;
    fetch(`/api/auth/oauth2/public-client?client_id=${encodeURIComponent(clientId)}`, { credentials: "same-origin" })
      .then((response) => (response.ok ? response.json() : null))
      .then((client: { client_name?: string; name?: string } | null) => {
        if (!cancelled) setClientName(client?.client_name ?? client?.name ?? null);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [clientId]);

  async function answer(accept: boolean) {
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/auth/oauth2/consent", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accept, scope: scopes.join(" "), oauth_query: window.location.search.replace(/^\?/, "") }),
      });
      const body = (await response.json().catch(() => null)) as { url?: string; message?: string } | null;
      if (!response.ok || !body?.url) {
        setError(body?.message ?? "La demande a expiré. Relancez la connexion depuis l'assistant.");
        return;
      }
      // the address is the redirect URI the client registered, which the authorization server has already matched; only a web
      // address is followed (never javascript: or data:)
      if (!/^https?:\/\//i.test(body.url)) {
        setError("Adresse de retour invalide.");
        return;
      }
      hardNavigate(body.url);
    } catch {
      setError("Une erreur s'est produite. Réessayez depuis l'assistant.");
    } finally {
      setPending(false);
    }
  }

  const known = scopes.filter((scope) => scope in SCOPE_LABELS);

  return (
    <div className="min-h-screen flex items-center justify-center bg-linear-to-br from-background via-background to-muted/20 p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="space-y-3 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-primary/10">
            <Bot className="h-7 w-7 text-primary" aria-hidden />
          </div>
          <CardTitle as="h1" className="text-2xl font-bold">
            Autoriser un assistant IA
          </CardTitle>
          <p className="text-sm text-muted-foreground">
            {clientName ? <strong>{clientName}</strong> : "Un assistant"} demande à travailler sur les formations de ce compte.
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          <ul className="space-y-2 text-sm">
            {known.map((scope) => (
              <li key={scope} className="rounded-md border p-3">
                {SCOPE_LABELS[scope]}
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">
            Vous pourrez retirer cet accès à tout moment depuis l&apos;administration (Jetons MCP). Les formations publiées ne sont jamais modifiées.
          </p>
          {error && (
            <p role="alert" className="text-sm text-red-400">
              {error}
            </p>
          )}
          <div className="flex gap-3">
            <Button className="flex-1" disabled={pending || !clientId || known.length === 0} onClick={() => answer(true)}>
              Autoriser
            </Button>
            <Button className="flex-1" variant="outline" disabled={pending || !clientId} onClick={() => answer(false)}>
              Refuser
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

export default function McpConsentPage() {
  return (
    <Suspense
      fallback={
        <div role="status" className="min-h-screen flex items-center justify-center">
          Chargement…
        </div>
      }
    >
      <ConsentContent />
    </Suspense>
  );
}

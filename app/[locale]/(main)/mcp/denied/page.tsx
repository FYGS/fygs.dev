import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { DeniedActions } from "./denied-actions";

export const metadata: Metadata = { title: "Accès refusé | FYGS", robots: { index: false } };

/** Where the OAuth flow of the MCP connectors ends for an account that may not authorize an assistant. */
export default function McpDeniedPage() {
  return (
    <main className="min-h-screen flex items-center justify-center p-4">
      <div className="max-w-md space-y-4 text-center">
        <h1 className="text-2xl font-bold">Ce compte ne peut pas autoriser d&apos;assistant</h1>
        <p className="text-sm text-muted-foreground">
          L&apos;écriture de brouillons par un assistant IA est réservée au compte INSTRUCTOR dédié, avec la double authentification activée.
          Connectez-vous avec ce compte depuis l&apos;assistant, ou demandez à un administrateur.
        </p>
        <Suspense fallback={null}>
          <DeniedActions />
        </Suspense>
        <Link href="/" className="text-sm font-medium underline">
          Retour à l&apos;accueil
        </Link>
      </div>
    </main>
  );
}

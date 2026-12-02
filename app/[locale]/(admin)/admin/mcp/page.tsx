import type { Metadata } from "next";
import { Badge } from "@/components/ui/badge";
import { requireAdminPage } from "@/lib/admin-guard";
import { listMcpTokens, listOauthGrants, mcpEnabled } from "@/lib/mcp/admin";
import { MCP_TOKEN_MAX_DAYS } from "@/lib/mcp/token";
import { Td, Th, formatDateTime } from "../_components/list-shell";
import { CreateTokenForm, RevokeGrantButton, RevokeTokenButton } from "./_components/token-forms";

export const metadata: Metadata = {
  title: "Jetons MCP | Admin FYGS",
  description: "Accès des assistants IA à l'écriture de brouillons de formations",
};

const STATUS: Record<string, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  active: { label: "Actif", variant: "default" },
  expired: { label: "Expiré", variant: "secondary" },
  revoked: { label: "Révoqué", variant: "destructive" },
};

export default async function McpTokensPage() {
  await requireAdminPage();
  const tokens = await listMcpTokens();
  const grants = await listOauthGrants();
  const enabled = mcpEnabled();

  return (
    <div className="space-y-8">
      <header className="space-y-2">
        <h1 className="text-2xl font-bold">Jetons MCP</h1>
        <p className="text-sm text-muted-foreground">
          Un jeton permet à un assistant IA (Claude Code, Cursor, VS Code…) d&apos;écrire des <strong>brouillons</strong> de formations avec le compte INSTRUCTOR
          dédié. Il ne publie, ne supprime et ne touche ni aux prix ni aux accès. Il expire au plus tard après {MCP_TOKEN_MAX_DAYS} jours et se révoque ici.
        </p>
        <div role="status" className="flex flex-wrap items-center gap-2 text-sm">
          <span>Point d&apos;accès :</span>
          {enabled ? <Badge>Activé</Badge> : <Badge variant="secondary">Désactivé</Badge>}
          <span className="text-muted-foreground">
            {enabled ? "il répond sur /api/mcp." : "il répond 404 tant que MCP_AUTHORING_ENABLED n'est pas « true » dans l'environnement."}
          </span>
        </div>
      </header>

      <section aria-labelledby="create-token" className="space-y-3">
        <h2 id="create-token" className="text-lg font-semibold">
          Créer un jeton
        </h2>
        <CreateTokenForm maxDays={MCP_TOKEN_MAX_DAYS} />
      </section>

      <section aria-labelledby="token-list" className="space-y-3">
        <h2 id="token-list" className="text-lg font-semibold">
          Jetons existants
        </h2>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <caption className="sr-only">Jetons MCP</caption>
            <thead className="border-b bg-muted/40">
              <tr>
                <Th>Nom</Th>
                <Th>Compte</Th>
                <Th>Portées</Th>
                <Th>Expire</Th>
                <Th>Dernier usage</Th>
                <Th>État</Th>
                <Th>Action</Th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {tokens.length === 0 && (
                <tr>
                  <Td className="py-8 text-center text-muted-foreground">Aucun jeton</Td>
                </tr>
              )}
              {tokens.map((token) => (
                <tr key={token.id}>
                  <Td>
                    <div className="font-medium">{token.name}</div>
                    <div className="text-xs text-muted-foreground break-all">{token.id}</div>
                  </Td>
                  <Td className="break-all">{token.account}</Td>
                  <Td>{token.scopes.join(", ")}</Td>
                  <Td className="whitespace-nowrap">{formatDateTime(token.expiresAt)}</Td>
                  <Td className="whitespace-nowrap">{token.lastUsedAt ? formatDateTime(token.lastUsedAt) : "Jamais"}</Td>
                  <Td>
                    <Badge variant={STATUS[token.status].variant}>{STATUS[token.status].label}</Badge>
                  </Td>
                  <Td>{token.status === "active" ? <RevokeTokenButton id={token.id} name={token.name} /> : null}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="oauth-grants" className="space-y-3">
        <h2 id="oauth-grants" className="text-lg font-semibold">
          Accès OAuth (ChatGPT, Le Chat, Claude)
        </h2>
        <p className="text-sm text-muted-foreground">
          Donnés par le compte INSTRUCTOR depuis le connecteur de l&apos;assistant. Retirer un accès l&apos;empêche de renouveler son jeton ; le jeton déjà émis vit 15 minutes au plus.
        </p>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <caption className="sr-only">Accès OAuth</caption>
            <thead className="border-b bg-muted/40">
              <tr>
                <Th>Assistant</Th>
                <Th>Compte</Th>
                <Th>Portées</Th>
                <Th>Donné le</Th>
                <Th>Renouvelable jusqu&apos;au</Th>
                <Th>Action</Th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {grants.length === 0 && (
                <tr>
                  <Td className="py-8 text-center text-muted-foreground">Aucun accès</Td>
                </tr>
              )}
              {grants.map((grant) => (
                <tr key={grant.id}>
                  <Td>
                    <div className="font-medium">{grant.clientName}</div>
                    <div className="text-xs text-muted-foreground break-all">{grant.clientId}</div>
                  </Td>
                  <Td className="break-all">{grant.account}</Td>
                  <Td>{grant.scopes.join(", ")}</Td>
                  <Td className="whitespace-nowrap">{formatDateTime(grant.grantedAt)}</Td>
                  <Td className="whitespace-nowrap">{grant.refreshExpiresAt ? formatDateTime(grant.refreshExpiresAt) : "Plus renouvelable"}</Td>
                  <Td>
                    <RevokeGrantButton id={grant.id} name={grant.clientName} />
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

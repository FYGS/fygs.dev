"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { hardNavigate } from "@/lib/browser-effects";
import { signOut } from "@/lib/auth-client";

/**
 * What to do when the browser the assistant opened is signed in with the wrong account: sign out here and sign in with the
 * right one (the request resumes where it stopped), or copy the link to open it in another browser or profile. The query
 * of the authorization request travels in the address of this page; the link is only a path of this site.
 */
export function DeniedActions() {
  const search = useSearchParams().toString();
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const resume = `/api/auth/oauth2/authorize${search ? `?${search}` : ""}`;

  async function switchAccount() {
    await signOut().catch(() => undefined);
    hardNavigate(`/auth/login?callbackUrl=${encodeURIComponent(resume)}`);
  }

  async function copyLink() {
    setFailed(false);
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${resume}`);
      setCopied(true);
    } catch {
      setFailed(true);
    }
  }

  if (!search) return null;
  return (
    <div className="space-y-3">
      <Button className="w-full" onClick={switchAccount}>
        Changer de compte et continuer
      </Button>
      <Button className="w-full" variant="outline" onClick={copyLink}>
        {copied ? "Lien copié" : "Copier le lien pour l'ouvrir dans un autre navigateur"}
      </Button>
      <p role="status" className="text-xs text-muted-foreground">
        {copied && "Collez-le dans le navigateur (ou le profil) où le compte assistant est connecté. Il expire au bout de quelques minutes."}
        {failed && "Copie impossible : sélectionnez l'adresse de cette page à la main."}
      </p>
    </div>
  );
}

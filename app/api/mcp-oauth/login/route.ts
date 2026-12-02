import { NextResponse } from "next/server";
import { publicBaseUrl } from "@/lib/mcp/oauth";

/**
 * Where the authorization server sends a browser that has no session yet (docs/specs/mcp-authoring.md, amendment 5): it
 * appends the signed query of the authorization request. The visitor signs in on the ordinary page (second factor
 * included), which sends them back to the authorization endpoint with the same query, now with a session.
 *
 * The destination is always a path of this site: the query is carried as data inside `callbackUrl`.
 */
export const dynamic = "force-dynamic";

export function GET(request: Request): Response {
  const url = new URL(request.url);
  const resume = `/api/auth/oauth2/authorize${url.search}`;
  const target = new URL("/auth/login", publicBaseUrl());
  target.searchParams.set("callbackUrl", resume);
  return NextResponse.redirect(target, { status: 302, headers: { "Cache-Control": "no-store" } });
}

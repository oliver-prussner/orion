import { z } from "zod";

/**
 * The address this deployment is reached at, for links shown to the user (the
 * connector address, the Gmail script endpoint). Read from NEXT_PUBLIC_APP_ORIGIN
 * when set (#244); only then is the value independent of what a request claims.
 * Without it, the Host and X-Forwarded-* headers are used, as before, but only a
 * plain host name with an optional port is accepted and the scheme is https
 * unless the host is local.
 */
const Origin = z.url({ protocol: /^https?$/ });
const HOST = /^[A-Za-z0-9.-]+(:\d{1,5})?$/;

export function appOrigin(
  headers: { get(name: string): string | null },
  env: Record<string, string | undefined> = process.env,
): string {
  const configured = env.NEXT_PUBLIC_APP_ORIGIN?.trim();
  if (configured) return Origin.parse(configured).replace(/\/$/, "");
  const host = headers.get("x-forwarded-host") ?? headers.get("host") ?? "";
  if (!HOST.test(host)) return "https://this-site";
  const local = host.startsWith("localhost") || host.startsWith("127.") || host.startsWith("[::1]");
  const forwardedProto = headers.get("x-forwarded-proto");
  const proto = forwardedProto === "http" || forwardedProto === "https" ? forwardedProto : local ? "http" : "https";
  return `${proto}://${host}`;
}

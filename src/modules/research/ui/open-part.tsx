"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { companyPartHref, partOfHash, type CompanyPart } from "@/lib/company-links";
import { openTopic } from "@/lib/ui/open-topic";

/**
 * Takes an address such as #credibility to its section: to the part that holds
 * it (addresses made before the screen was split name no part), and unfolds
 * the topics around it.
 */
export function OpenPart({ securityId, part }: { securityId: string; part: CompanyPart }) {
  const router = useRouter();
  useEffect(() => {
    const wanted = partOfHash(location.hash);
    if (wanted && wanted !== part) return router.replace(`${companyPartHref(securityId, wanted)}${location.hash}`);
    if (location.hash) openTopic();
    addEventListener("hashchange", openTopic);
    return () => removeEventListener("hashchange", openTopic);
  }, [router, securityId, part]);
  return null;
}

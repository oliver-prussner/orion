"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { companyPartHref, partOfHash, type CompanyPart } from "@/lib/company-links";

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
    const open = () => {
      const target = document.getElementById(location.hash.slice(1));
      if (!target) return;
      for (let fold = target.closest("details"); fold; fold = fold.parentElement?.closest("details") ?? null) fold.open = true;
      target.scrollIntoView();
    };
    if (location.hash) open();
    addEventListener("hashchange", open);
    return () => removeEventListener("hashchange", open);
  }, [router, securityId, part]);
  return null;
}

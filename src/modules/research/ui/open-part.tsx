"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { companyPartHref, partOfHash, type CompanyPart } from "@/lib/company-links";

/** Sends an address such as #scores, made before the screen was split in parts, to the part that holds it. */
export function OpenPart({ securityId, part }: { securityId: string; part: CompanyPart }) {
  const router = useRouter();
  useEffect(() => {
    const wanted = partOfHash(location.hash);
    if (wanted && wanted !== part) router.replace(`${companyPartHref(securityId, wanted)}${location.hash}`);
  }, [router, securityId, part]);
  return null;
}

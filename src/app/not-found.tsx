import type { Metadata } from "next";
import { PageTitle } from "@/lib/ui/kit";

export const metadata: Metadata = { title: "Not found" };

/**
 * Plain links on purpose: Next.js sends this screen along with every page, and a
 * Link here made each page fetch about 90 KB of other screens' code.
 */
/* eslint-disable @next/next/no-html-link-for-pages */
export default function NotFound() {
  return (
    <div className="page">
      <PageTitle title="There's nothing here">The address may be old, or what it pointed to was deleted.</PageTitle>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <a href="/" className="btn-primary">
          Go to Today
        </a>
        <a href="/research/search" className="inline-flex min-h-11 items-center px-2 font-semibold text-accent">
          Find a company
        </a>
      </div>
    </div>
  );
}

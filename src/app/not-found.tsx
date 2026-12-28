import type { Metadata } from "next";
import Link from "next/link";
import { PageTitle } from "@/lib/ui/kit";

export const metadata: Metadata = { title: "Not found" };

export default function NotFound() {
  return (
    <div className="page">
      <PageTitle title="There's nothing here">The address may be old, or what it pointed to was deleted.</PageTitle>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Link href="/" className="btn-primary">
          Go to Today
        </Link>
        <Link href="/research/search" className="inline-flex min-h-11 items-center px-2 font-semibold text-accent">
          Find a company
        </Link>
      </div>
    </div>
  );
}

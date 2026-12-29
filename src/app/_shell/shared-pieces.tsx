"use client";

/**
 * The interactive pieces that many screens use. The build puts a copy of a piece
 * into the code of every screen that uses it, and Next.js fetches the code of
 * every linked screen ahead, so Portfolio was downloading the same piece up to
 * 17 times. What the layout already has is left out of the screens, so naming
 * the pieces here sends each of them once.
 *
 * Add a piece from src/lib/ui here when three or more screens use it.
 */
import "@/lib/ui/approval";
import "@/lib/ui/company-glide";
import "@/lib/ui/delete-button";
import "@/lib/ui/loading-screen";
import "@/lib/ui/phone-table";
import "@/lib/ui/result-form";
import "@/lib/ui/rolling-number";
import "@/lib/ui/segments";

export function SharedPieces() {
  return null;
}

import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/core/auth/server";

/** Signs out (POST only, so a link or image cannot sign someone out). */
export async function POST(request: NextRequest) {
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut();
  return NextResponse.redirect(new URL("/login", request.url), { status: 303 });
}

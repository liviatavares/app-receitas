import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@/lib/supabase/server";

// Destino do link mágico: troca o `code` por sessão (cookies) e vai para a home.
export async function GET(request: NextRequest) {
  const { origin, searchParams } = request.nextUrl;
  const code = searchParams.get("code");
  if (code) {
    let cacheHeaders: Record<string, string> = {};
    const { error } = await createServerClient({
      onHeaders: (h) => (cacheHeaders = h),
    }).auth.exchangeCodeForSession(code);
    if (!error) {
      const res = NextResponse.redirect(`${origin}/`);
      Object.entries(cacheHeaders).forEach(([k, v]) => res.headers.set(k, v));
      return res;
    }
  }
  return NextResponse.redirect(`${origin}/login?erro=link`);
}

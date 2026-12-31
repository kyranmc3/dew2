import { NextResponse, type NextRequest } from "next/server";
import { RETURN_COOKIE, returnPath } from "@/lib/attendance/link";
import { createClient } from "@/lib/supabase/server";

// Google sends the browser back here with a one-time code to trade for a session.
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      const response = NextResponse.redirect(new URL(returnPath(request.cookies.get(RETURN_COOKIE)?.value) ?? "/", request.url));
      response.cookies.delete(RETURN_COOKIE);
      return response;
    }
  }
  return NextResponse.redirect(new URL("/login?error=sign-in-failed", request.url));
}

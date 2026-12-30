import { NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import { isAllowedEmail } from "@/lib/supabase/auth";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const token_hash = searchParams.get("token_hash");
  const type = searchParams.get("type") as
    | "magiclink"
    | "email"
    | "recovery"
    | "invite"
    | null;
  // Only an address on this site: "//evil.test" would leave it.
  const base = new URL(origin);
  const asked = URL.canParse(searchParams.get("next") ?? "/", base)
    ? new URL(searchParams.get("next") ?? "/", base)
    : base;
  const next = asked.origin === origin ? asked : base;

  if (!isSupabaseConfigured()) return NextResponse.redirect(base);
  const back = (error: string) => NextResponse.redirect(`${origin}/login?error=${encodeURIComponent(error)}`);

  // An email link carries a code. One that has expired or was already opened
  // comes back with an error in its place.
  if (!code && !(token_hash && type)) {
    if (!searchParams.get("error")) return back("link");
    return back(searchParams.get("error_code") === "otp_expired" ? "link" : searchParams.get("error_description") || "link");
  }
  const supabase = await createServerSupabase();

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    // The other half of the code is a cookie in the browser that asked for it.
    if (error) return back(/verifier/i.test(error.code + error.message) ? "browser" : error.message);
  } else if (token_hash && type) {
    const { error } = await supabase.auth.verifyOtp({ token_hash, type });
    if (error) return back(error.code === "otp_expired" ? "link" : error.message);
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user || !isAllowedEmail(user.email)) {
    await supabase.auth.signOut();
    return back("unauthorized");
  }

  return NextResponse.redirect(next);
}

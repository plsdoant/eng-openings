import { NextResponse } from "next/server";
import { createServerSupabase } from "./server";
import { isSupabaseConfigured } from "./client";

export function isAllowedEmail(email?: string | null): boolean {
  if (!email) return false;
  // Unset means nobody, not everybody.
  const allowed = (process.env.ALLOWED_USER_EMAIL || "").trim().toLowerCase();
  if (!allowed) return false;
  return email.trim().toLowerCase() === allowed;
}

export async function requireOwnerSession() {
  if (!isSupabaseConfigured()) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: "Supabase environment variables are not configured yet." },
        { status: 503 }
      ),
    };
  }

  const supabase = await createServerSupabase();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user || !isAllowedEmail(user.email)) {
    return {
      ok: false as const,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }

  // The database has its own lock. Without this check a missing owner row would
  // look like an empty workspace.
  const { data: owner, error: ownerError } = await supabase.rpc("is_owner");
  if (ownerError || !owner) {
    return {
      ok: false as const,
      response: NextResponse.json(
        {
          error: ownerError
            ? "The database didn't answer."
            : "This email isn't set as the owner in the database yet. Run supabase/set_owner.sql.",
        },
        { status: ownerError ? 503 : 403 }
      ),
    };
  }

  return { ok: true as const, supabase, user };
}

import { createBrowserClient } from "@supabase/ssr";
import { createClient as createPlainClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { getSupabaseEnv } from "./env";

export function createClient() {
  const { url, anonKey } = getSupabaseEnv();
  return createBrowserClient<Database>(url, anonKey);
}

/**
 * A Supabase client that never reads or writes the browser's stored
 * session. Used for exactly one thing: `auth.signUp` when an admin
 * invites a new staff member (see `inviteStaffMember` in lib/queries.ts).
 * Calling `signUp` on the ADMIN's own client would sign the browser in
 * as the brand-new staff account the instant it's created, replacing the
 * admin's session mid-task.
 *
 * Deliberately NOT `createBrowserClient`: in the browser that returns one
 * cached singleton regardless of the options passed, so this used to hand
 * back the admin's own client. signUp (auto-confirmed on this project)
 * then signed the admin's browser in as the new staff account, and the
 * follow-up provision_staff_member ran as that account and failed with
 * "Not permitted", leaving a login with no profile. A plain supabase-js
 * client with no persistence and no URL session detection has no shared
 * state with the admin's cookie session at all.
 */
export function createEphemeralClient() {
  const { url, anonKey } = getSupabaseEnv();
  return createPlainClient<Database>(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: "dostazas.ephemeral",
    },
  });
}

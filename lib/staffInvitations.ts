import { createClient, createEphemeralClient } from "@/utils/supabase/client";

/**
 * Staff invitations by link (supabase/migrations/00042). The admin creates
 * one and sends the link; the invited person opens /invitacion and chooses
 * their own password.
 */

export type StaffInvitation = {
  id: string;
  email: string;
  first_name: string;
  last_name: string | null;
  role: "admin" | "staff";
  expires_at: string;
};

export type InvitationDetails = { first_name: string; email: string; location: string };

/** `account_exists`, `invitation_invalid`, `weak_password`, `email_taken`; anything else is unexpected. */
export class InvitationError extends Error {}

// ─── Admin ─────────────────────────────────────────────────────────

export async function fetchPendingInvitations(): Promise<StaffInvitation[]> {
  // RLS limits the rows to the active location, and to admins.
  const { data, error } = await createClient()
    .from("staff_invitations")
    .select("id, email, first_name, last_name, role, expires_at")
    .is("accepted_at", null)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data as StaffInvitation[];
}

export async function createInvitation(invite: {
  email: string;
  firstName: string;
  lastName: string;
  role: "admin" | "staff";
}): Promise<string> {
  const { data: token, error } = await createClient().rpc("create_staff_invitation", {
    p_email: invite.email,
    p_first_name: invite.firstName,
    p_last_name: invite.lastName,
    p_role: invite.role,
  });
  if (error) throw error;
  // After the #, so the token never reaches the server's request logs.
  return `${window.location.origin}/invitacion#${token}`;
}

export async function cancelInvitation(id: string): Promise<void> {
  const { error } = await createClient().from("staff_invitations").delete().eq("id", id);
  if (error) throw error;
}

// ─── Invited person ────────────────────────────────────────────────

/** Null when the link is wrong, used, expired or cancelled. */
export async function fetchInvitation(token: string): Promise<InvitationDetails | null> {
  const { data, error } = await createEphemeralClient().rpc("get_staff_invitation", { p_token: token });
  if (error) throw error;
  return data as InvitationDetails | null;
}

/** Creates the login with the chosen password and joins it to the location. */
export async function acceptInvitation(token: string, email: string, password: string): Promise<void> {
  const client = createEphemeralClient();

  const { error: signUpError } = await client.auth.signUp({ email, password });
  if (signUpError?.code === "weak_password") throw new InvitationError("weak_password");
  if (signUpError?.code === "user_already_exists") {
    // An earlier try got as far as creating the login and lost the
    // connection. The same password picks it up where it stopped.
    const { error } = await client.auth.signInWithPassword({ email, password });
    if (error?.code === "invalid_credentials") throw new InvitationError("email_taken");
    if (error) throw error;
  } else if (signUpError) {
    throw signUpError;
  }

  const { error } = await client.rpc("accept_staff_invitation", { p_token: token });
  if (error) throw new InvitationError(error.message);
}

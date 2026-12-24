import { afterEach, beforeEach, expect, it, vi } from "vitest";

const auth = { signUp: vi.fn(), signInWithPassword: vi.fn() };
const rpc = vi.fn();
vi.mock("@/utils/supabase/client", () => ({
  createClient: vi.fn(),
  createEphemeralClient: () => ({ auth, rpc }),
}));

import { acceptInvitation } from "./staffInvitations";

beforeEach(() => {
  auth.signUp.mockResolvedValue({ error: null });
  auth.signInWithPassword.mockResolvedValue({ error: null });
  rpc.mockResolvedValue({ error: null });
});
afterEach(() => vi.resetAllMocks());

it("creates the login, then joins it with the token", async () => {
  await acceptInvitation("token", "ana@example.com", "secret-pass");
  expect(auth.signInWithPassword).not.toHaveBeenCalled();
  expect(rpc).toHaveBeenCalledWith("accept_staff_invitation", { p_token: "token" });
});

it("finishes an account whose first try lost the connection after the sign-up", async () => {
  auth.signUp.mockResolvedValue({ error: { code: "user_already_exists" } });
  await acceptInvitation("token", "ana@example.com", "secret-pass");
  expect(rpc).toHaveBeenCalledOnce();
});

it("doesn't use up the invitation when that login has another password", async () => {
  auth.signUp.mockResolvedValue({ error: { code: "user_already_exists" } });
  auth.signInWithPassword.mockResolvedValue({ error: { code: "invalid_credentials" } });
  await expect(acceptInvitation("token", "ana@example.com", "secret-pass")).rejects.toThrow("email_taken");
  expect(rpc).not.toHaveBeenCalled();
});

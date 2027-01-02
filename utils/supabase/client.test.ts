import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Why this test exists: inviting a staff member signed the ADMIN's browser
// in as the new account. createEphemeralClient() used createBrowserClient,
// which in a browser returns one cached singleton whatever options it is
// given, so the "throwaway" client was the admin's own. signUp is
// auto-confirmed on this project, so it returned a session that replaced
// the admin's; provision_staff_member then ran as the new account, failed
// "Not permitted", and left a login with no staff profile.
//
// @supabase/ssr only uses the singleton when it detects a browser
// (window.document), so the test fakes just enough of one.

const SIGNUP_SESSION = {
  access_token: "header.payload.sig",
  token_type: "bearer",
  expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  refresh_token: "refresh-token",
  user: {
    id: "00000000-0000-0000-0000-000000000001",
    aud: "authenticated",
    role: "authenticated",
    email: "new-staff@example.com",
    app_metadata: {},
    user_metadata: {},
    created_at: new Date().toISOString(),
  },
};

let cookieJar: string;

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");

  cookieJar = "";
  const document = {
    get cookie() {
      return cookieJar;
    },
    set cookie(value: string) {
      cookieJar = cookieJar ? `${cookieJar}; ${value.split(";")[0]}` : value.split(";")[0];
    },
  };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { document, location: { href: "https://pos.example/admin/staff" } });

  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      new Response(JSON.stringify(SIGNUP_SESSION), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    )
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("createEphemeralClient", () => {
  it("is never the signed-in user's shared browser client", async () => {
    const { createClient, createEphemeralClient } = await import("./client");
    const shared = createClient();

    // Sanity: in a browser the shared client really is a singleton —
    // which is exactly why the invite client must not come from it.
    expect(createClient()).toBe(shared);
    expect(createEphemeralClient()).not.toBe(shared);

    // Let it finish loading its session before the fake document goes away.
    await shared.auth.getSession();
  });

  it("signing up a new account leaves the admin's session untouched", async () => {
    const { createClient, createEphemeralClient } = await import("./client");
    const admin = createClient();

    const { data, error } = await createEphemeralClient().auth.signUp({
      email: "new-staff@example.com",
      password: "a-long-enough-password",
    });
    expect(error).toBeNull();
    expect(data.session?.user.id).toBe(SIGNUP_SESSION.user.id);

    // Nothing was written to the cookie the admin's session lives in, and
    // the admin's client does not now think it is the new account.
    expect(cookieJar).toBe("");
    const { data: adminSession } = await admin.auth.getSession();
    expect(adminSession.session).toBeNull();
  });
});

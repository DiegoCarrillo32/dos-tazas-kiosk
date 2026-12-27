"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { createClient, createEphemeralClient } from "@/utils/supabase/client";
import { queryKeys } from "./hooks";
import { getLocationId } from "./queries";
import type { PayrollEmployee, PayrollLine, PayrollRates, PayrollRun, TimeOff, TimeOffRequest } from "./payroll";

// ─── Lock ──────────────────────────────────────────────────────────
//
// The till runs on the admin account, so the browser's own session must not
// be able to read salaries. Payroll uses a second session, opened by typing
// the account's password and kept only in memory. The database enforces it:
// can_manage_payroll() (00041) wants a password typed in the last 30 minutes.

/** A little under the database's 30 minutes, so the screen locks first. */
export const UNLOCK_MS = 29 * 60 * 1000;

// Untyped: lib/database.types.ts is generated from the live project and gets
// these tables when it is regenerated after 00041. Types live in ./payroll.
let client: SupabaseClient | null = null;

function db(): SupabaseClient {
  if (!client) throw new Error("payroll_locked");
  return client;
}

/** False when the password is wrong; throws on anything else. */
export async function unlockPayroll(password: string): Promise<boolean> {
  const { data } = await createClient().auth.getSession();
  const email = data.session?.user.email;
  if (!email) throw new Error("no_session");
  const candidate = createEphemeralClient() as unknown as SupabaseClient;
  const { error } = await candidate.auth.signInWithPassword({ email, password });
  if (error) {
    if (error.code === "invalid_credentials") return false;
    throw error;
  }
  client = candidate;
  return true;
}

export function lockPayroll(qc: QueryClient): void {
  // "local" ends only this extra session; the default would sign the till out.
  void client?.auth.signOut({ scope: "local" });
  client = null;
  qc.removeQueries({ queryKey: ["payroll"] });
}

// ─── Reads ─────────────────────────────────────────────────────────

async function rows<T>(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as T[];
}

const usePayrollQuery = <T,>(key: string, queryFn: () => Promise<T>) =>
  useQuery({ queryKey: ["payroll", key], queryFn, staleTime: 60_000 });

export const usePayrollEmployees = () =>
  usePayrollQuery("employees", () => rows<PayrollEmployee>(db().from("payroll_employees").select("*").order("name")));

export const useTimeOff = () =>
  usePayrollQuery("timeOff", () =>
    rows<TimeOff>(db().from("payroll_time_off").select("*").order("start_date", { ascending: false })));

export const useTimeOffRequests = () =>
  usePayrollQuery("requests", () =>
    rows<TimeOffRequest>(
      db()
        .from("time_off_requests")
        .select("id, user_id, start_date, end_date, note, person:user_profiles(first_name, last_name)")
        .eq("rejected", false)
        .order("start_date")
    ));

export const usePayrollRates = () =>
  usePayrollQuery("rates", () =>
    rows<PayrollRates>(db().from("payroll_rates").select("*").order("valid_from", { ascending: false })));

export const usePayrollRuns = () =>
  usePayrollQuery("runs", () =>
    rows<PayrollRun>(
      db().from("payroll_runs").select("*, lines:payroll_run_lines(*)").order("period_start", { ascending: false })
    ));

// ─── Writes ────────────────────────────────────────────────────────

function usePayrollMutation<TArgs>(fn: (args: TArgs) => PromiseLike<{ error: unknown }>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: TArgs) => {
      const { error } = await fn(args);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["payroll"] });
      // The dashboard's count of requests, answered from here.
      qc.invalidateQueries({ queryKey: queryKeys.pendingTimeOff });
    },
  });
}

type Saved<T extends { id: string }> = Omit<T, "id"> & { id?: string };

export const useSaveEmployee = () =>
  usePayrollMutation(async ({ id, ...values }: Saved<PayrollEmployee>) => {
    if (id) return db().from("payroll_employees").update(values).eq("id", id);
    return db().from("payroll_employees").insert({ ...values, location_id: await getLocationId() });
  });

/** Fails with Postgres 23503 once the employee is in a saved run. */
export const useDeleteEmployee = () =>
  usePayrollMutation((id: string) => db().from("payroll_employees").delete().eq("id", id));

export const useSaveTimeOff = () =>
  usePayrollMutation(({ id, ...values }: Saved<TimeOff>) =>
    id
      ? db().from("payroll_time_off").update(values).eq("id", id)
      : db().from("payroll_time_off").insert(values));

export const useApproveTimeOff = () =>
  usePayrollMutation(({ id, ...o }: Omit<TimeOff, "employee_id">) =>
    db().rpc("approve_time_off_request", {
      p_request_id: id,
      p_type: o.type,
      p_start: o.start_date,
      p_end: o.end_date,
      p_days: o.days,
      p_notes: o.notes,
    }));

export const useRejectTimeOff = () =>
  usePayrollMutation((id: string) => db().from("time_off_requests").update({ rejected: true }).eq("id", id));

export const useDeleteTimeOff = () =>
  usePayrollMutation((id: string) => db().from("payroll_time_off").delete().eq("id", id));

export const useSaveRates = () =>
  usePayrollMutation(({ id, ...values }: Saved<PayrollRates>) =>
    id
      ? db().from("payroll_rates").update(values).eq("id", id)
      : db().from("payroll_rates").insert(values));

export const useDeleteRates = () =>
  usePayrollMutation((id: string) => db().from("payroll_rates").delete().eq("id", id));

export const useCreateRun = () =>
  usePayrollMutation((run: { start: string; end: string; rates: PayrollRates; lines: PayrollLine[] }) =>
    db().rpc("create_payroll_run", {
      p_period_start: run.start,
      p_period_end: run.end,
      p_rates: run.rates,
      p_lines: run.lines,
    }));

export const useSetRunPaid = () =>
  usePayrollMutation(({ id, paid_on }: { id: string; paid_on: string | null }) =>
    db().from("payroll_runs").update({ paid_on }).eq("id", id));

export const useDeleteRun = () =>
  usePayrollMutation((id: string) => db().from("payroll_runs").delete().eq("id", id));

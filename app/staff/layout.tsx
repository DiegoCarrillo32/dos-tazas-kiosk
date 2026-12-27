import AdminShell from "../admin/_components/AdminShell";

/**
 * The team's own area. Any signed-in account gets in (middleware.ts turns
 * away everyone else); it shows nothing from the admin, and what each
 * account can read or remove is decided by the database.
 */
export default function StaffLayout({ children }: { children: React.ReactNode }) {
  return <AdminShell area="staff">{children}</AdminShell>;
}

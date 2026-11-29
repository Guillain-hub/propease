import { TenantMaintenancePortal } from "@/components/tenant-maintenance-portal";

export default async function TenantMaintenancePage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const params = await searchParams;
  const token = Array.isArray(params.token) ? params.token[0] ?? "" : params.token ?? "";
  return <TenantMaintenancePortal token={token} />;
}

import { redirect } from "next/navigation";

type TenantLoginSearchParams = Record<string, string | string[] | undefined>;

export default async function TenantLoginRedirect({
  searchParams,
}: {
  searchParams: Promise<TenantLoginSearchParams>;
}) {
  const params = await searchParams;
  const query = new URLSearchParams({ flow: "tenant" });
  for (const [key, value] of Object.entries(params)) {
    if (key === "flow" || value === undefined) continue;
    for (const entry of Array.isArray(value) ? value : [value]) {
      query.append(key, entry);
    }
  }
  redirect(`/login?${query.toString()}`);
}

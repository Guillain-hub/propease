import type { ReactNode } from "react";
import { AuthRouteGuard } from "@/components/auth-route-guard";

export default function TenantLayout({ children }: { children: ReactNode }) {
  return <AuthRouteGuard mode="tenant">{children}</AuthRouteGuard>;
}

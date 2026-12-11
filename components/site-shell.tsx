"use client";

import { usePathname } from "next/navigation";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";

export function SiteShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isWorkspace = pathname.startsWith("/dashboard");
  const isTenantMaintenance = pathname.startsWith("/tenant-maintenance");
  const isTenantPortal =
    pathname === "/tenant" || pathname.startsWith("/tenant-portal");
  const isTenantLeaseReview = pathname.startsWith("/tenant-lease-review");
  const isAuthFlow = pathname.startsWith("/onboarding");
  const hideSiteHeader =
    isWorkspace || isTenantMaintenance || isTenantPortal;
  const isStandalone =
    isWorkspace ||
    isTenantMaintenance ||
    isTenantPortal ||
    isTenantLeaseReview;

  return (
    <>
      {!hideSiteHeader && <SiteHeader />}
      <main className={isAuthFlow ? "auth-flow-site-main" : isWorkspace ? "dashboard-site-main" : isTenantMaintenance ? "tenant-maintenance-site-main" : isTenantPortal ? "tenant-portal-site-main" : isTenantLeaseReview ? "tenant-lease-review-site-main" : "site-main"}>
        {children}
      </main>
      {!isStandalone && <SiteFooter />}
    </>
  );
}

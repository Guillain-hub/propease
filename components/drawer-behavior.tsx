"use client";

import { useEffect } from "react";

const DRAWER_SELECTOR =
  ".property-setup-drawer[aria-modal='true'], .landlord-maintenance-detail-drawer, .maintenance-drawer, .tenant-portal-drawer";

/**
 * Shared keyboard behaviour for side drawers: Escape closes the top drawer
 * (by pressing its own close button, so each drawer keeps its own close logic),
 * and the first field gets focus when a drawer opens.
 */
export function DrawerBehavior() {
  useEffect(() => {
    function topDrawer(): HTMLElement | null {
      const drawers = document.querySelectorAll<HTMLElement>(DRAWER_SELECTOR);
      return drawers.length ? drawers[drawers.length - 1] : null;
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const drawer = topDrawer();
      if (!drawer) return;
      const close = drawer.querySelector<HTMLButtonElement>(
        "header button[aria-label^='Close'], .rent-payment-header button[aria-label^='Close'], .landlord-form-modal-close, .rent-payment-close",
      );
      if (close && !close.disabled) {
        event.preventDefault();
        close.click();
      }
    }

    const seen = new WeakSet<HTMLElement>();
    const observer = new MutationObserver(() => {
      const drawer = topDrawer();
      if (!drawer || seen.has(drawer)) return;
      seen.add(drawer);
      if (drawer.contains(document.activeElement)) return;
      const field = drawer.querySelector<HTMLElement>(
        "input:not([type='hidden']):not([disabled]):not([readonly]), select:not([disabled]), textarea:not([disabled])",
      );
      window.setTimeout(() => field?.focus({ preventScroll: true }), 120);
    });

    document.addEventListener("keydown", onKeyDown);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      observer.disconnect();
    };
  }, []);

  return null;
}

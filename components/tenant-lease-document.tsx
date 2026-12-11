"use client";

import type { ReactNode } from "react";
import { LeaseAgreementDocumentReader } from "@/components/lease-agreement-document-reader";
import type { LeaseAgreementDocumentData } from "@/components/lease-agreement-document";

export function TenantLeaseDocument({
  document,
  fileName,
  toolbarActions,
  children,
}: {
  document: LeaseAgreementDocumentData;
  fileName: string;
  toolbarActions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <LeaseAgreementDocumentReader
      document={document}
      fileName={fileName}
      presentation="inline"
      toolbarActions={toolbarActions}
    >
      {children}
    </LeaseAgreementDocumentReader>
  );
}

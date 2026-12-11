export type LeaseAgreementDocumentData = {
  reference: string;
  generatedDate: string;
  currency: string;
  paymentFrequency: string;
  landlordName: string;
  landlordId: string;
  landlordIssuePlace: string;
  landlordPhone: string;
  landlordEmail: string;
  managementCompanyMode: boolean;
  tenantName: string;
  tenantId: string;
  tenantIssuePlace: string;
  tenantEmail: string;
  premises: string;
  propertyAddress: string;
  leaseStart: string;
  leaseEnd: string;
  monthlyRent: string;
  dueDay: string;
  advanceEnabled: boolean;
  advanceRent: string;
  advanceMonths: string;
  securityDeposit: string;
  depositReturnDays: string;
  totalMoveInPayable: string;
  paymentMethod: string;
  bankProvider: string;
  accountNumber: string;
  accountOwner: string;
  paymentReference: string;
  landlordUtilities: string[];
  tenantUtilities: string[];
  maxOccupants: string;
  petsAllowed: string;
  sublettingAllowed: string;
  inspectionNoticeHours: string;
  renewalNoticeDays: string;
  renewalIncreasePercent: string;
  rentIncreaseNoticeDays: string;
  earlyExitNoticeDays: string;
  earlyExitPenaltyPercent: string;
  inspectionAndConditions: string;
  includeWitness: boolean;
  tenantSignatureName?: string;
  tenantSignedDate?: string;
};

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function text(value: unknown, fallback: string): string {
  if (typeof value !== "string" && typeof value !== "number") return fallback;
  const result = String(value);
  return result || fallback;
}

function amountMinorUnits(value: unknown): bigint | null {
  const raw = typeof value === "string" || typeof value === "number"
    ? String(value).trim()
    : "";
  const match = /^(-?)(\d+)(?:\.(\d{0,2}))?$/.exec(raw);
  if (!match) return null;
  const amount = BigInt(match[2]) * BigInt(100) +
    BigInt((match[3] ?? "").padEnd(2, "0") || "0");
  return match[1] === "-" ? -amount : amount;
}

function formatAmount(value: unknown, currency: string): string {
  const amount = amountMinorUnits(value);
  if (amount === null) return "—";
  return formatMinorAmount(amount, currency);
}

function formatMinorAmount(amount: bigint, currency: string): string {
  const negative = amount < BigInt(0);
  const absolute = negative ? -amount : amount;
  const whole = new Intl.NumberFormat("en").format(absolute / BigInt(100));
  const remainder = absolute % BigInt(100);
  const fraction = remainder === BigInt(0)
    ? ""
    : `.${String(remainder).padStart(2, "0").replace(/0+$/, "")}`;
  const formatted = `${negative ? "-" : ""}${whole}${fraction}`;
  return currency === "RWF" ? `RWF ${formatted}` : `${formatted} ${currency}`;
}

function dateLabel(value: unknown): string {
  if (typeof value !== "string") return "—";
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("en", { dateStyle: "long" }).format(date);
}

function booleanValue(value: unknown): boolean {
  return value === true || value === "true";
}

function ordinalDay(value: unknown): string {
  const raw = text(value, "");
  const number = Number(raw);
  if (!Number.isInteger(number) || number < 1) return raw || "—";
  const suffix =
    number % 100 >= 11 && number % 100 <= 13
      ? "th"
      : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[number % 10] ?? "th";
  return `${number}${suffix}`;
}

export function leaseAgreementDocumentDataFromSnapshot(
  value: unknown,
): LeaseAgreementDocumentData {
  const snapshot = record(value);
  const execution = record(snapshot.execution);
  const tenant = record(snapshot.tenant);
  const property = record(snapshot.property);
  const rentalSpace = record(snapshot.rentalSpace);
  const lease = record(snapshot.lease);
  const fields = record(lease.agreement);
  const utilities = record(fields.utilities);
  const currency = text(fields.currency, "RWF");
  const rentAmount = lease.rentAmount;
  const depositAmount = lease.depositAmount;
  const advancePaid = booleanValue(fields.advancePaid);
  const advanceAmount = fields.advanceAmount;
  const rentMinor = amountMinorUnits(rentAmount);
  const advanceMinor = amountMinorUnits(advanceAmount);
  const depositMinor = amountMinorUnits(depositAmount);
  const moveInRentMinor = advancePaid ? advanceMinor : rentMinor;
  const totalMinor =
    moveInRentMinor !== null && depositMinor !== null
      ? moveInRentMinor + depositMinor
      : null;
  const monthsHundredths =
    advancePaid &&
    advanceMinor !== null &&
    rentMinor !== null &&
    rentMinor > BigInt(0)
      ? (advanceMinor * BigInt(100)) / rentMinor
      : null;
  const rawSpace = text(rentalSpace.label, "Entire property");
  const space =
    !rentalSpace.id || rawSpace.toLowerCase() === "entire property"
      ? "Entire property"
      : /^unit\b/i.test(rawSpace)
        ? rawSpace
        : `Unit ${rawSpace}`;
  const utilityLabels: Array<[string, string]> = [
    ["Water", "water"],
    ["Electricity", "electricity"],
    ["Garbage collection", "garbage"],
    ["Security", "security"],
    ["Internet / Wi-Fi", "internet"],
    ["Cooking gas", "cookingGas"],
  ];
  const utilityEntries = utilityLabels
    .filter(([, key]) => utilities[key] === "LANDLORD" || utilities[key] === "TENANT")
    .map(([label, key]) => ({ label, payer: utilities[key] }));
  const customUtilities = Array.isArray(fields.customUtilities)
    ? fields.customUtilities.map((item) => record(item))
    : [];
  const paymentMethods: Record<string, string> = {
    BANK_TRANSFER: "Bank transfer",
    MOBILE_MONEY: "Mobile money",
    CASH: "Cash",
  };
  const savedDate = dateLabel(fields.agreementDate);
  const date = savedDate === "—" ? dateLabel(new Date().toISOString()) : savedDate;
  const referenceSpace = space.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "");
  const petsAllowed =
    fields.petsAllowed === true || fields.petsAllowed === "true"
      ? "allowed"
      : fields.petsAllowed === false || fields.petsAllowed === "false"
        ? "not allowed"
        : "not specified";
  const monthsFraction = monthsHundredths === null
    ? ""
    : String(monthsHundredths % BigInt(100))
        .padStart(2, "0")
        .replace(/0+$/, "");

  return {
    reference: `PE-${date.slice(-4) || new Date().getFullYear()}-${referenceSpace || "Rental-Space"}`,
    generatedDate: date,
    currency,
    paymentFrequency: text(lease.paymentFrequency, "Monthly").replaceAll("_", " "),
    landlordName: text(fields.landlordName, "Not provided"),
    landlordId: text(fields.landlordId, "Not provided"),
    landlordIssuePlace: text(fields.landlordIdPlace, "Not provided"),
    landlordPhone: text(fields.landlordTel, "Not provided"),
    landlordEmail: text(fields.landlordApprovalEmail, "Not provided"),
    managementCompanyMode:
      fields.managementCompanyMode === true || Boolean(fields.landlordApprovalEmail),
    tenantName: text(tenant.legalName, "Not provided"),
    tenantId: text(fields.tenantId, "Not provided"),
    tenantIssuePlace: text(fields.tenantIdPlace, "Not provided"),
    tenantEmail: text(tenant.email, "Not provided"),
    premises: `${text(property.name, "Property")} · ${space}`,
    propertyAddress: text(property.address, "Address not provided"),
    leaseStart: dateLabel(lease.startDate),
    leaseEnd: dateLabel(lease.endDate),
    monthlyRent: formatAmount(rentAmount, currency),
    dueDay: ordinalDay(lease.dueDay),
    advanceEnabled: advancePaid,
    advanceRent: advancePaid ? formatAmount(advanceAmount, currency) : "—",
    advanceMonths: monthsHundredths === null
      ? "—"
      : `${monthsHundredths / BigInt(100)}${monthsFraction ? `.${monthsFraction}` : ""}`,
    securityDeposit: formatAmount(depositAmount, currency),
    depositReturnDays: text(fields.depositReturnDays, "Not specified"),
    totalMoveInPayable: totalMinor === null
      ? "—"
      : formatMinorAmount(totalMinor, currency),
    paymentMethod: paymentMethods[text(fields.paymentMethod, "")] ?? "Not specified",
    bankProvider: text(fields.paymentBankName, "Not provided"),
    accountNumber: text(fields.paymentAccount, "Not provided"),
    accountOwner: text(fields.paymentAccountOwner, "Not provided"),
    paymentReference: text(fields.paymentReference, "Not provided"),
    landlordUtilities: [
      ...utilityEntries.filter((utility) => utility.payer === "LANDLORD").map(({ label }) => label),
      ...customUtilities
        .filter((utility) => utility.payer === "LANDLORD")
        .map((utility) => text(utility.name, "Utility")),
    ],
    tenantUtilities: [
      ...utilityEntries.filter((utility) => utility.payer === "TENANT").map(({ label }) => label),
      ...customUtilities
        .filter((utility) => utility.payer === "TENANT")
        .map((utility) => text(utility.name, "Utility")),
    ],
    maxOccupants: text(fields.maxOccupants, "Not specified"),
    petsAllowed,
    sublettingAllowed: booleanValue(fields.subletAllowed) ? "permitted" : "not permitted",
    inspectionNoticeHours: text(fields.inspectionNoticeHours, "Not specified"),
    renewalNoticeDays: text(fields.renewalNoticeDays, "Not specified"),
    renewalIncreasePercent: text(fields.renewalIncreasePercent, "Not specified"),
    rentIncreaseNoticeDays: text(fields.increaseNoticeDays, "Not specified"),
    earlyExitNoticeDays: text(fields.tenantExitNoticeDays, "Not specified"),
    earlyExitPenaltyPercent: text(fields.earlyExitPenalty, "Not specified"),
    inspectionAndConditions: text(fields.specialConditions, "").trim(),
    includeWitness: booleanValue(fields.witnessRequired),
    ...(typeof execution.tenantSignatureName === "string"
      ? { tenantSignatureName: execution.tenantSignatureName }
      : {}),
    ...(typeof execution.tenantSignedAt === "string"
      ? { tenantSignedDate: dateLabel(execution.tenantSignedAt) }
      : {}),
  };
}

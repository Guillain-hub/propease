"use client";

import { useState } from "react";
import { Droplets, Flame, Plus, ShieldCheck, Sparkles, Trash2, Wifi, X, Zap } from "lucide-react";
import type { ReactNode } from "react";

export type LeaseAgreementFormValues = Record<string, string>;

type FieldName = keyof LeaseAgreementFormValues;
type FieldDefinition = {
  name: FieldName;
  label: string;
  type?: "text" | "email" | "date" | "number" | "select" | "textarea" | "utilities";
  required?: boolean;
  placeholder?: string;
  min?: string;
  max?: string;
  step?: string;
  readOnly?: boolean;
  options?: Array<{ value: string; label: string }>;
  wide?: boolean;
};

const yesNo = [
  { value: "false", label: "No" },
  { value: "true", label: "Yes" },
];
const utilityOptions = [
  { field: "utilityWater", name: "water", label: "Water", icon: Droplets, additional: false },
  { field: "utilityElectricity", name: "electricity", label: "Electricity", icon: Zap, additional: false },
  { field: "utilityGarbage", name: "garbage", label: "Garbage Collection", icon: Trash2, additional: false },
  { field: "utilitySecurity", name: "security", label: "Security", icon: ShieldCheck, additional: false },
  { field: "utilityInternet", name: "internet", label: "Internet / Wi-Fi", icon: Wifi, additional: false },
  { field: "utilityCookingGas", name: "cookingGas", label: "Cooking Gas", icon: Flame, additional: false },
] as const;
const requiredUtilityFields = utilityOptions
  .map((utility) => utility.field);
const customUtilityIcons = {
  Droplets,
  Flame,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wifi,
  Zap,
} as const;
type CustomUtilityIconName = keyof typeof customUtilityIcons;
type CustomUtility = {
  name: string;
  icon: CustomUtilityIconName;
  payer: "LANDLORD" | "TENANT";
};

function customUtilitiesFromJson(value: string): CustomUtility[] {
  const parsed: unknown = JSON.parse(value);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(
    (item): item is CustomUtility =>
      item !== null &&
      typeof item === "object" &&
      typeof item.name === "string" &&
      item.name.trim().length >= 2 &&
      item.name.trim().length <= 80 &&
      Object.prototype.hasOwnProperty.call(customUtilityIcons, item.icon) &&
      (item.payer === "LANDLORD" || item.payer === "TENANT"),
  );
}

const groups: Array<{ title: string; fields: FieldDefinition[] }> = [
  {
    title: "Landlord details",
    fields: [
      { name: "landlordName", label: "Landlord's full legal name", placeholder: "Full legal name" },
      { name: "landlordTel", label: "Landlord telephone", placeholder: "+250 788 000 000" },
      { name: "landlordApprovalEmail", label: "Landlord approval email", type: "email", placeholder: "name@example.com" },
      { name: "landlordId", label: "Landlord's ID or passport number", placeholder: "National ID or Passport" },
      { name: "landlordIdPlace", label: "Landlord ID place of issue", placeholder: "e.g. Kigali, Rwanda" },
    ],
  },
  {
    title: "Tenant legal identification",
    fields: [
      { name: "tenantId", label: "Tenant's ID or passport number", required: true, placeholder: "National ID or Passport" },
      { name: "tenantIdPlace", label: "Tenant ID place of issue", required: true, placeholder: "e.g. Kigali, Rwanda" },
    ],
  },
  {
    title: "Term, Rent, Banking & Deposit",
    fields: [
      {
        name: "currency",
        label: "Lease currency",
        type: "select",
        required: true,
        options: ["RWF", "USD", "KES", "UGX", "EUR"].map((value) => ({ value, label: value })),
      },
      {
        name: "paymentMethod",
        label: "Payment method",
        type: "select",
        required: true,
        options: [
          { value: "BANK_TRANSFER", label: "Bank transfer" },
          { value: "MOBILE_MONEY", label: "Mobile money" },
          { value: "CASH", label: "Cash" },
        ],
      },
      { name: "paymentBankName", label: "Payment method / Bank name", required: true, placeholder: "e.g. Bank of Kigali" },
      { name: "paymentAccount", label: "Account number / MoMo number", required: true },
      { name: "paymentAccountOwner", label: "Account owner name", required: true },
      { name: "paymentReference", label: "Payment reference (unit / house name)", required: true },
      { name: "advancePaid", label: "Advance rent", type: "select", required: true, options: yesNo },
      { name: "advanceAmount", label: "Advance rent amount", type: "number", min: "0.01", step: "0.01" },
      { name: "depositReturnDays", label: "Return deadline (days)", type: "number", min: "1", max: "365", required: true },
    ],
  },
  {
    title: "Utilities",
    fields: [
      { name: "utilityPayer", label: "Utilities", type: "utilities", wide: true },
    ],
  },
  {
    title: "Property rules",
    fields: [
      { name: "inspectionNoticeHours", label: "Inspection notice (hours)", type: "number", min: "1", max: "720", required: true },
      { name: "maxOccupants", label: "Maximum occupants (optional)", type: "number", min: "1", max: "100" },
      { name: "petsAllowed", label: "Pets allowed?", type: "select", options: [{ value: "", label: "Not specified" }, ...yesNo] },
      { name: "subletAllowed", label: "Subletting allowed?", type: "select", required: true, options: yesNo },
    ],
  },
  {
    title: "Property inspection notes & special conditions",
    fields: [
      { name: "specialConditions", label: "Property inspection notes & special conditions (optional)", type: "textarea", wide: true },
    ],
  },
  {
    title: "Renewal terms",
    fields: [
      { name: "renewalNoticeDays", label: "Renewal notice (days before expiry)", type: "number", min: "1", max: "365", required: true },
      { name: "renewalIncreasePercent", label: "Renewal rent increase (%)", type: "number", min: "0", max: "100", required: true },
    ],
  },
  {
    title: "Early termination & execution",
    fields: [
      { name: "tenantExitNoticeDays", label: "Tenant early-exit notice (days)", type: "number", min: "1", max: "365", required: true },
      { name: "earlyExitPenalty", label: "Early-exit penalty (% of remaining rent)", type: "number", min: "0", max: "100", step: "0.01", required: true },
      { name: "increaseNoticeDays", label: "Rent increase notice (days)", type: "number", min: "1", max: "365", required: true },
      { name: "witnessRequired", label: "Include witness signature block?", type: "select", required: true, options: [{ value: "false", label: "No" }, { value: "true", label: "Yes (Two witness blocks)" }] },
    ],
  },
];

const stageFieldNames: Record<number, readonly FieldName[]> = {
  0: [
    "landlordName",
    "landlordTel",
    "landlordApprovalEmail",
    "landlordId",
    "landlordIdPlace",
    "tenantId",
    "tenantIdPlace",
  ],
  1: [
    "currency",
    "paymentMethod",
    "paymentBankName",
    "paymentAccount",
    "paymentAccountOwner",
    "paymentReference",
    "advancePaid",
    "advanceAmount",
    "depositReturnDays",
  ],
  2: [
    "utilityPayer",
    ...utilityOptions.map((utility) => utility.field),
    "inspectionNoticeHours",
    "maxOccupants",
    "petsAllowed",
    "subletAllowed",
  ],
  3: [
    "renewalNoticeDays",
    "renewalIncreasePercent",
    "tenantExitNoticeDays",
    "earlyExitPenalty",
    "increaseNoticeDays",
    "witnessRequired",
    "specialConditions",
  ],
};

function isFieldVisible(
  field: FieldDefinition,
  values: LeaseAgreementFormValues,
  managementMode: boolean,
) {
  if (field.name === "landlordTel" && managementMode) return false;
  if (field.name === "landlordApprovalEmail" && !managementMode) return false;
  if (field.name === "paymentAccount" && values.paymentMethod === "CASH") return false;
  if (
    ["advanceAmount", "advanceStart", "advanceEnd"].includes(field.name) &&
    values.advancePaid !== "true"
  ) return false;
  if (
    ["lateDays", "lateFee", "lateNoticeDays"].includes(field.name) &&
    values.lateFeeEnabled !== "true"
  ) return false;
  if (field.name === "depositPaidDate" && values.depositPaid !== "true") return false;
  return true;
}

function isFieldRequired(
  field: FieldDefinition,
  managementMode: boolean,
  values: LeaseAgreementFormValues,
) {
  if (
    ["landlordName", "landlordTel", "landlordId", "landlordIdPlace"].includes(field.name)
  ) return !managementMode;
  if (field.name === "landlordApprovalEmail") return managementMode;
  if (field.name === "advanceAmount") return values.advancePaid === "true";
  return field.required === true;
}

function isFieldValueValid(field: FieldDefinition, value: string) {
  if (field.required && value === "") return false;
  if (value === "") return true;
  if (field.type === "number") {
    const number = Number(value);
    const minimum = field.min === undefined ? undefined : Number(field.min);
    const maximum = field.max === undefined ? undefined : Number(field.max);
    const step = field.step === undefined ? 1 : Number(field.step);
    const stepBase = minimum ?? 0;
    if (
      !Number.isFinite(number) ||
      (minimum !== undefined && number < minimum) ||
      (maximum !== undefined && number > maximum) ||
      Math.abs((number - stepBase) / step - Math.round((number - stepBase) / step)) > 1e-8
    ) return false;
  }
  if (
    field.type === "select" &&
    !field.options?.some((option) => option.value === value)
  ) return false;
  if (field.type === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return true;
}

export function getLeaseAgreementStageIssues(
  stage: number,
  values: LeaseAgreementFormValues,
  managementMode = false,
): string[] {
  const allowedFields = stageFieldNames[stage];
  if (!allowedFields) return [];
  const issues = groups.flatMap((group) =>
    group.fields
      .filter((field) => allowedFields.includes(field.name))
      .filter((field) => isFieldVisible(field, values, managementMode))
      .filter((field) => !isFieldValueValid(
        { ...field, required: isFieldRequired(field, managementMode, values) },
        values[field.name] ?? "",
      ))
      .map((field) => field.label),
  );
  if (
    stage === 2 &&
    requiredUtilityFields.some(
      (field) => !["LANDLORD", "TENANT"].includes(values[field]),
    )
  ) {
    issues.unshift("Utilities");
  }
  return issues;
}

export function defaultLeaseAgreementValues(currency: string): LeaseAgreementFormValues {
  return {
    landlordName: "",
    landlordId: "",
    landlordIdPlace: "",
    landlordTel: "",
    landlordApprovalEmail: "",
    tenantId: "",
    tenantIdPlace: "",
    currency: /^[A-Z]{3}$/.test(currency) ? currency : "RWF",
    renewalNoticeDays: "30",
    renewalIncreasePercent: "5",
    paymentMethod: "BANK_TRANSFER",
    paymentBankName: "",
    paymentAccount: "",
    paymentAccountOwner: "",
    paymentReference: "",
    advancePaid: "false",
    advanceAmount: "",
    depositReturnDays: "30",
    utilityPayer: "",
    utilityWater: "TENANT",
    utilityElectricity: "TENANT",
    utilityGarbage: "TENANT",
    utilitySecurity: "TENANT",
    utilityInternet: "TENANT",
    utilityCookingGas: "TENANT",
    customUtilities: "[]",
    inspectionNoticeHours: "48",
    maxOccupants: "",
    petsAllowed: "",
    subletAllowed: "false",
    tenantExitNoticeDays: "30",
    earlyExitPenalty: "25",
    increaseNoticeDays: "60",
    witnessRequired: "false",
    specialConditions: "",
  };
}

export function leaseAgreementValuesFromSnapshot(
  currency: string,
  value: unknown,
): LeaseAgreementFormValues {
  const defaults = defaultLeaseAgreementValues(currency);
  if (!value || typeof value !== "object" || Array.isArray(value)) return defaults;
  const source = value as Record<string, unknown>;
  const utilities =
    source.utilities && typeof source.utilities === "object" && !Array.isArray(source.utilities)
      ? (source.utilities as Record<string, unknown>)
      : {};
  const result = { ...defaults };
  for (const key of Object.keys(defaults)) {
    const saved = key in utilities ? utilities[key] : source[key];
    if (typeof saved === "string" || typeof saved === "number") {
      result[key] = String(saved);
    } else if (typeof saved === "boolean") {
      result[key] = String(saved);
    }
  }
  if (!("depositPaid" in source) && typeof source.depositPaidDate === "string" && source.depositPaidDate) {
    result.depositPaid = "true";
  }
  for (const utility of utilityOptions) {
    const saved = utilities[utility.name];
    if (saved === "LANDLORD" || saved === "TENANT") {
      result[utility.field] = saved;
    } else if (typeof source.utilityPayer === "string" && ["LANDLORD", "TENANT"].includes(source.utilityPayer)) {
      result[utility.field] = source.utilityPayer;
    }
  }
  const savedCustomUtilities = Array.isArray(source.customUtilities)
    ? source.customUtilities.filter(
        (item): item is CustomUtility =>
          item !== null &&
          typeof item === "object" &&
          typeof item.name === "string" &&
          item.name.trim().length >= 2 &&
          item.name.trim().length <= 80 &&
          Object.prototype.hasOwnProperty.call(customUtilityIcons, item.icon) &&
          (item.payer === "LANDLORD" || item.payer === "TENANT"),
      )
    : [];
  const legacyServiceCharges = utilities.serviceCharges;
  if (
    (legacyServiceCharges === "LANDLORD" || legacyServiceCharges === "TENANT") &&
    !savedCustomUtilities.some(
      (utility) => utility.name.trim().toLowerCase() === "service charges",
    )
  ) {
    savedCustomUtilities.push({
      name: "Service charges",
      icon: "Sparkles",
      payer: legacyServiceCharges,
    });
  }
  result.customUtilities = JSON.stringify(savedCustomUtilities);
  result.currency = defaults.currency;
  return result;
}

export function serializeLeaseAgreementValues(
  values: LeaseAgreementFormValues,
): Record<string, unknown> {
  const customUtilities = customUtilitiesFromJson(values.customUtilities || "[]");
  const utilities = Object.fromEntries(
    utilityOptions
      .filter((utility) => ["LANDLORD", "TENANT"].includes(values[utility.field]))
      .map((utility) => [utility.name, values[utility.field]]),
  );
  const fields: Record<string, unknown> = {
    ...values,
    advancePaid: values.advancePaid === "true",
    petsAllowed:
      values.petsAllowed === "" ? undefined : values.petsAllowed === "true",
    subletAllowed: values.subletAllowed === "true",
    witnessRequired: values.witnessRequired === "true",
    utilities,
    customUtilities,
  };
  delete fields.utilityPayer;
  for (const utility of utilityOptions) delete fields[utility.field];

  for (const key of [
    "renewalNoticeDays",
    "renewalIncreasePercent",
    "depositReturnDays",
    "inspectionNoticeHours",
    "maxOccupants",
    "tenantExitNoticeDays",
    "increaseNoticeDays",
  ]) {
    const field = values[key];
    if (field) fields[key] = Number(field);
    else delete fields[key];
  }
  for (const key of [
    "paymentAccount",
    "paymentBankName",
    "paymentAccountOwner",
    "paymentReference",
    "landlordApprovalEmail",
    "advanceAmount",
    "earlyExitPenalty",
    "petsAllowed",
    "specialConditions",
  ]) {
    if (!values[key]) delete fields[key];
  }
  if (values.paymentMethod === "CASH") delete fields.paymentAccount;
  if (values.advancePaid !== "true") {
    delete fields.advanceAmount;
  }
  return fields;
}

export function LeaseAgreementFields({
  values,
  onChange,
  stage,
  managementMode = false,
  beforeContent,
}: {
  values: LeaseAgreementFormValues;
  onChange: (name: FieldName, value: string) => void;
  stage?: number;
  managementMode?: boolean;
  beforeContent?: ReactNode;
}) {
  const [addingUtility, setAddingUtility] = useState(false);
  const [newUtilityName, setNewUtilityName] = useState("");
  const [newUtilityIcon, setNewUtilityIcon] = useState<CustomUtilityIconName>("Sparkles");
  const [utilityError, setUtilityError] = useState("");

  return (
    <div className="lease-agreement-field-groups">
      {groups.map((group) => {
        const fields = stage === undefined
          ? group.fields
          : group.fields.filter((field) => stageFieldNames[stage]?.includes(field.name));
        if (!fields.length) return null;
        return (
          <fieldset className="lease-agreement-field-group" key={group.title}>
            <legend>{group.title}</legend>
            {stage === 3 && group.title === "Property inspection notes & special conditions" && beforeContent}
            <div className="property-onboarding-fields">
              {fields.map((field) => {
              if (!isFieldVisible(field, values, managementMode)) return null;
              const required = isFieldRequired(field, managementMode, values);
              const className = `landlord-field${field.wide ? " is-wide" : ""}`;
              if (field.type === "utilities") {
                const customUtilities = customUtilitiesFromJson(values.customUtilities || "[]");
                return (
                  <div className={`${className} lease-utilities-field`} key={field.name}>
                    <div className="lease-utilities-control">
                      <div className="lease-utilities-control-heading">
                        <small>Checked = paid by landlord</small>
                        {!addingUtility && (
                          <button
                            type="button"
                            className="lease-add-utility-button"
                            onClick={() => {
                              setUtilityError("");
                              setAddingUtility(true);
                            }}
                          >
                            <Plus size={13} aria-hidden="true" />
                            Add utility
                          </button>
                        )}
                      </div>
                      <div className="lease-utility-chips" role="group" aria-label="Utility payer">
                        {utilityOptions.map((utility) => {
                          const UtilityIcon = utility.icon;
                          const checked = values[utility.field] === "LANDLORD";
                          return (
                            <label
                              className={`lease-utility-chip${checked ? " is-checked" : ""}`}
                              key={utility.field}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                aria-label={`${utility.label} paid by landlord`}
                                onChange={(event) =>
                                  onChange(utility.field, event.target.checked ? "LANDLORD" : "TENANT")
                                }
                              />
                              <span className="lease-utility-chip-check" aria-hidden="true">
                                {checked && <span>✓</span>}
                              </span>
                              <UtilityIcon size={13} aria-hidden="true" />
                              <span>{utility.label}</span>
                            </label>
                          );
                        })}
                        {customUtilities.map((utility) => {
                          const UtilityIcon = customUtilityIcons[utility.icon];
                          return (
                            <span className="lease-custom-utility" key={utility.name.toLowerCase()}>
                              <label className={`lease-utility-chip${utility.payer === "LANDLORD" ? " is-checked" : ""}`}>
                                <input
                                  type="checkbox"
                                  checked={utility.payer === "LANDLORD"}
                                  aria-label={`${utility.name} paid by landlord`}
                                  onChange={(event) => {
                                    const nextUtilities = customUtilities.map((current) =>
                                      current.name === utility.name
                                        ? { ...current, payer: event.target.checked ? "LANDLORD" as const : "TENANT" as const }
                                        : current,
                                    );
                                    onChange("customUtilities", JSON.stringify(nextUtilities));
                                  }}
                                />
                                <span className="lease-utility-chip-check" aria-hidden="true">
                                  {utility.payer === "LANDLORD" && <span>✓</span>}
                                </span>
                                <UtilityIcon size={13} aria-hidden="true" />
                                <span>{utility.name}</span>
                              </label>
                              <button
                                type="button"
                                className="lease-remove-utility-button"
                                aria-label={`Remove ${utility.name}`}
                                onClick={() =>
                                  onChange(
                                    "customUtilities",
                                    JSON.stringify(customUtilities.filter((current) => current.name !== utility.name)),
                                  )
                                }
                              >
                                <X size={12} aria-hidden="true" />
                              </button>
                            </span>
                          );
                        })}
                      </div>
                      {addingUtility && (
                        <form
                          className="lease-add-utility-form"
                          onSubmit={(event) => {
                            event.preventDefault();
                            const name = newUtilityName.trim();
                            if (name.length < 2 || name.length > 80) {
                              setUtilityError("Enter a utility name between 2 and 80 characters.");
                              return;
                            }
                            if (
                              [...utilityOptions.map((utility) => utility.label), ...customUtilities.map((utility) => utility.name)]
                                .some((existingName) => existingName.toLowerCase() === name.toLowerCase())
                            ) {
                              setUtilityError("That utility has already been added.");
                              return;
                            }
                            onChange(
                              "customUtilities",
                              JSON.stringify([...customUtilities, { name, icon: newUtilityIcon, payer: "TENANT" }]),
                            );
                            setNewUtilityName("");
                            setUtilityError("");
                            setAddingUtility(false);
                          }}
                        >
                          <label className="landlord-field">
                            <span>Icon</span>
                            <select
                              value={newUtilityIcon}
                              onChange={(event) => setNewUtilityIcon(event.target.value as CustomUtilityIconName)}
                            >
                              {Object.keys(customUtilityIcons).map((icon) => (
                                <option key={icon} value={icon}>{icon}</option>
                              ))}
                            </select>
                          </label>
                          <label className="landlord-field">
                            <span>Utility name</span>
                            <input
                              autoFocus
                              maxLength={80}
                              value={newUtilityName}
                              onChange={(event) => setNewUtilityName(event.target.value)}
                            />
                          </label>
                          <div className="lease-add-utility-actions">
                            <button type="button" onClick={() => {
                              setAddingUtility(false);
                              setUtilityError("");
                            }}>Cancel</button>
                            <button type="submit">Save</button>
                          </div>
                          {utilityError && <p className="lease-utility-error" role="alert">{utilityError}</p>}
                        </form>
                      )}
                    </div>
                  </div>
                );
              }
              return (
                <label className={className} key={field.name}>
                  <span>{field.label}{required && <i aria-hidden="true"> *</i>}</span>
                  {field.type === "select" ? (
                    <select
                      required={required}
                      value={values[field.name] ?? ""}
                      onChange={(event) => onChange(field.name, event.target.value)}
                    >
                      {field.options?.map((option) => (
                        <option value={option.value} key={`${field.name}-${option.value}`}>{option.label}</option>
                      ))}
                    </select>
                  ) : field.type === "textarea" ? (
                    <textarea
                      maxLength={4000}
                      rows={3}
                      value={values[field.name] ?? ""}
                      onChange={(event) => onChange(field.name, event.target.value)}
                    />
                  ) : (
                    <input
                      type={field.type ?? "text"}
                      required={required}
                      min={field.min}
                      max={field.max}
                      step={field.step}
                      readOnly={field.readOnly}
                      placeholder={field.placeholder}
                      value={values[field.name] ?? ""}
                      onChange={(event) => onChange(field.name, event.target.value)}
                    />
                  )}
                </label>
              );
              })}
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}

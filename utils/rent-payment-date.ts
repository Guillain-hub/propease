function parseDateOnly(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const date = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date
    ? null
    : parsed;
}

export function leaseActivationDay(startDate: unknown): number | null {
  return parseDateOnly(startDate)?.getUTCDate() ?? null;
}

export function nextMonthlyPaymentDate(
  startDate: unknown,
  fromDate = new Date(),
  dueDay?: unknown,
): string | null {
  const activationDate = parseDateOnly(startDate);
  if (!activationDate) return null;

  // Use the due day agreed in the lease when there is one; fall back to the
  // lease start day for older leases.
  const agreedDueDay = Number(dueDay);
  const activationDay =
    Number.isInteger(agreedDueDay) && agreedDueDay >= 1 && agreedDueDay <= 31
      ? agreedDueDay
      : activationDate.getUTCDate();
  const today = Date.UTC(
    fromDate.getUTCFullYear(),
    fromDate.getUTCMonth(),
    fromDate.getUTCDate(),
  );
  let monthsAfterActivation = 1;

  while (true) {
    const monthStart = new Date(Date.UTC(
      activationDate.getUTCFullYear(),
      activationDate.getUTCMonth() + monthsAfterActivation,
      1,
    ));
    const year = monthStart.getUTCFullYear();
    const month = monthStart.getUTCMonth();
    const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const dueDate = new Date(Date.UTC(year, month, Math.min(activationDay, lastDay)));

    if (dueDate.getTime() >= today) return dueDate.toISOString().slice(0, 10);
    monthsAfterActivation += 1;
  }
}

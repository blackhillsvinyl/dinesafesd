/** Months since the last inspection, in the steps shown to readers. */
export type InspectionAge = 12 | 18 | 24;

/**
 * The step a place has reached, or null when its last inspection is under a
 * year old (or it has none on record). An age is only a fact about the
 * record: many places past 12 months are still open and inspected later, so
 * nothing is hidden or left out of counts because of it.
 */
export function inspectionAge(date: string | null | undefined, today: Date = new Date()): InspectionAge | null {
  if (!date) return null;
  const [y, m, d] = date.split('-').map(Number);
  const months =
    (today.getFullYear() - y) * 12 + (today.getMonth() + 1 - m) - (today.getDate() < d ? 1 : 0);
  return months >= 24 ? 24 : months >= 18 ? 18 : months >= 12 ? 12 : null;
}

export function ageLabel(age: InspectionAge): string {
  return `${age}+ months since last inspection`;
}

export const AGE_NOTE =
  'This place may have closed, or its next inspection may be late or not published yet.';

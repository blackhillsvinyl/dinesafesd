import { ageLabel, inspectionAge } from '@dinesafe/inspection/age';

/** Marks a place whose last inspection is 12, 18 or 24+ months old. */
export default function AgeChip({ date }: { date: string | null }) {
  const age = inspectionAge(date);
  return age && <span className="age-chip">{ageLabel(age)}</span>;
}

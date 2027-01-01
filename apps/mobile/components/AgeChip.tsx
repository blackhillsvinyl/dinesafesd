import { Text, StyleSheet } from 'react-native';
import { ageLabel, inspectionAge } from '@dinesafe/inspection/age';

/** Marks a place whose last inspection is 12, 18 or 24+ months old. */
export default function AgeChip({ date }: { date: string | null }) {
  const age = inspectionAge(date);
  return age ? <Text style={styles.chip}>{ageLabel(age)}</Text> : null;
}

const styles = StyleSheet.create({
  chip: {
    alignSelf: 'flex-start',
    marginTop: 3,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 10,
    backgroundColor: '#fff',
    color: '#475569',
    fontSize: 11,
    fontWeight: '700',
  },
});

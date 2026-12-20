import { View, Text } from 'react-native';
import type { Inspection } from '../../types';
import { inspectionFindings, findingsSentence } from '@dinesafe/inspection/inspection';

export default function ViolationSummaryCard({ inspection, source }: {
  inspection: Inspection;
  source: string;
}) {
  const findings = inspectionFindings({ ...inspection, violations: inspection.violations ?? [] }, source);
  const corrected = inspection.violations?.filter(v => v.corrected).length ?? 0;
  const critical = findings.kind === 'itemized' && findings.critical > 0;
  return (
    <View style={{ padding: 14, borderRadius: 12, backgroundColor: critical ? '#fef2f2' : '#f1f5f9' }}>
      <Text style={{ color: critical ? '#991b1b' : '#334155', fontSize: 15, lineHeight: 22 }}>
        {findingsSentence(findings, { source, score: inspection.score })}
      </Text>
      {corrected > 0 && (
        <Text style={{ color: '#166534', marginTop: 6 }}>{corrected} marked corrected on site</Text>
      )}
    </View>
  );
}

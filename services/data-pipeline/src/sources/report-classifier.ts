import pdfParse from 'pdf-parse';
import type { Classification } from '../lib/store.js';

/** The text of an inspection-report PDF. */
export async function reportText(pdfBuffer: Buffer): Promise<string> {
  return (await pdfParse(pdfBuffer)).text;
}

/**
 * Food or not, from an inspection report's text. The portal names the report
 * by program ("Retail Food Inspection Report").
 * Returns null when there is no readable text — unknown, which callers must
 * not treat as non-food.
 */
export function classifyReportText(text: string): Classification | null {
  const title = text
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!title) return null;
  // The title names the program inspected ("Retail Food Inspection Report",
  // "Aquatic Facilities Inspection Report"), and it decides. A hotel's pool
  // report still says "Est. Type: Food Service", so the establishment type is
  // consulted only when the title names no program at all.
  const namesProgram = /inspection report/i.test(title);
  const food = /food/i.test(title) || (!namesProgram && /Est\.\s*Type:\s*[^\n]*food/i.test(text));
  return { kind: food ? 'food' : 'non-food', title };
}

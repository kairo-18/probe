// Which programs may observe a real device for a gate, by the SHA-256 of their code. **None is reviewed yet**, so no
// evidence can pass G2 to G6 today, whatever a file claims. Add a digest only after someone else read the collector and
// its first rows, and record that review in report.md.
import type { GateId } from './attempt-row.ts';

export const REVIEWED_COLLECTORS: Record<GateId, string[]> = { G2: [], G3: [], G4: [], G5: [], G6: [] };

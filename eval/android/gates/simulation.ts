// What a controlled local simulation of a gate hands over. It makes evidence of the same shape as a device would, so
// that the rules can be exercised. `faults` are the ways it can go wrong on purpose.
export interface SimulatedAttempt<Evidence> {
  caseId: string;
  attempt: number;
  evidence: Evidence;
  buildDigest?: string;
}

export interface Simulation<Evidence, Fault extends string = string> {
  faults: readonly Fault[];
  /** `folder` is empty, private and removed afterwards. */
  run: (fault: Fault | null, folder: string) => Promise<SimulatedAttempt<Evidence>[]>;
}

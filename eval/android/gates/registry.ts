// The gates by name. G3 is the only one whose cases also come from a plan file.
import { SetupError } from '../setup-error.ts';
import type { GateId } from './attempt-row.ts';
import { readCompletionPlan } from './completion/completion-plan.ts';
import { createCompletionRules } from './completion/completion-rules.ts';
import { COMPLETION_SIMULATION } from './completion/completion-simulation.ts';
import type { GateRules } from './gate.ts';
import { HARNESS_RULES } from './harness/harness-rules.ts';
import { HARNESS_SIMULATION } from './harness/harness-simulation.ts';
import { NETWORK_RULES } from './network/network-rules.ts';
import { NETWORK_SIMULATION } from './network/network-simulation.ts';
import { RECORDING_RULES } from './recording/recording-rules.ts';
import { RECORDING_SIMULATION } from './recording/recording-simulation.ts';
import { SIGN_IN_RULES } from './sign-in/sign-in-rules.ts';
import { SIGN_IN_SIMULATION } from './sign-in/sign-in-simulation.ts';
import type { Simulation } from './simulation.ts';

const RULES = { G2: NETWORK_RULES, G4: RECORDING_RULES, G5: SIGN_IN_RULES, G6: HARNESS_RULES };
export const SIMULATIONS: Record<GateId, Simulation<unknown>> = {
  G2: NETWORK_SIMULATION as Simulation<unknown>,
  G3: COMPLETION_SIMULATION as Simulation<unknown>,
  G4: RECORDING_SIMULATION as Simulation<unknown>,
  G5: SIGN_IN_SIMULATION as Simulation<unknown>,
  G6: HARNESS_SIMULATION as Simulation<unknown>,
};

export async function loadRules(gate: GateId, planFile: string | undefined): Promise<GateRules<unknown>> {
  if (gate === 'G3') {
    if (!planFile) throw new SetupError('G3 needs --plan <file>');
    return createCompletionRules(await readCompletionPlan(planFile)) as GateRules<unknown>;
  }
  if (planFile) throw new SetupError('Only G3 has a plan file');
  return RULES[gate] as GateRules<unknown>;
}

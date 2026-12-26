import type { HarnessId, ModelInfo, RpcResult, Settings } from '@probe/contract';
import { detectFixAgents } from './executables.ts';
import type { HarnessAdapter } from './harness-adapter.ts';
import { createHarnessAdapters } from './installed-harnesses.ts';

type Detection = RpcResult<'harness.list'>;

/** Knows the harnesses on this computer. Detection takes seconds, so its result is kept. */
export class HarnessRegistry {
  private adapters: HarnessAdapter[];
  private detection?: Promise<Detection>;
  private readonly createAdapters: () => HarnessAdapter[];
  private readonly readHarnessPaths: () => Settings['harnessPaths'];

  /** `fixedAdapters` replaces the installed harnesses, for tests. */
  constructor(
    readHarnessPaths: () => Settings['harnessPaths'],
    shutdown: AbortSignal,
    fixedAdapters?: HarnessAdapter[],
  ) {
    this.readHarnessPaths = readHarnessPaths;
    this.createAdapters = () => fixedAdapters ?? createHarnessAdapters(readHarnessPaths(), shutdown);
    this.adapters = this.createAdapters();
  }

  detect(): Promise<Detection> {
    this.detection ??= this.detectAll();
    return this.detection;
  }

  /** Forgets what was detected, for example after the user changed a path. */
  reset() {
    this.adapters = this.createAdapters();
    this.detection = undefined;
  }

  async findModel(modelRef: string): Promise<ModelInfo | undefined> {
    const { harnesses } = await this.detect();
    return harnesses.flatMap((harness) => harness.models).find((model) => model.ref === modelRef);
  }

  adapterFor(harnessId: HarnessId) {
    return this.adapters.find((adapter) => adapter.id === harnessId)!;
  }

  /** Waits for a detection in progress, whatever its outcome. */
  async settled() {
    await Promise.allSettled([this.detection]);
  }

  private async detectAll(): Promise<Detection> {
    const harnesses = await Promise.all(this.adapters.map((adapter) => adapter.detect()));
    return { harnesses, fixAgents: detectFixAgents(this.readHarnessPaths()) };
  }
}

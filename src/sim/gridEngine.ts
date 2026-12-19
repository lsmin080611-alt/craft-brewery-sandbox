import {
  BLOCK_CATALOG,
  FLOOR_EXPAND_6X2_COST,
  INGREDIENT_BATCH_COST,
  type BlockKind,
} from '../data/catalog.ts';
import { evaluateSpirit, type SpiritResult } from '../data/spirits.ts';
import { FIXED_DT } from '../data/substances.ts';
import {
  acceptOffer,
  addBatchToCellar,
  advanceEconomyTime,
  createInitialEconomy,
  generateDailyOffers,
  haggleOffer,
  rejectOffer,
  renameCellarBatch,
  toggleBatchLock,
  type EconomyState,
} from './economy.ts';
import { BURNER_POWER } from './engine.ts';
import {
  createEnvironmentGrid,
  expandEnvironmentGrid,
  getCellIndex,
  stepEnvironment,
  type EnvBlockSnapshot,
  type GridCellEnv,
} from './environment.ts';
import { stepFermentationAndOxidation } from './fermentation.ts';
import {
  applyHeat,
  condenseVapor,
  getTotalLiquidMass,
  stepStillPhaseChange,
  transferLiquid,
} from './thermodynamics.ts';
import {
  cloneMix,
  createEmptyMix,
  createEmptyVapor,
  type DiverterTarget,
  type HeatLevel,
  type VaporStream,
  type VesselNode,
} from './types.ts';

export type PipeMedium = 'liquid' | 'vapor';

export interface GridBlock {
  id: string;
  kind: BlockKind;
  col: number;
  row: number;
  node?: VesselNode;
  heatLevel?: HeatLevel;
  diverterTarget?: DiverterTarget;
}

export interface PipeConnection {
  id: string;
  fromId: string;
  toId: string;
  medium: PipeMedium;
  enabled: boolean;
  weight: number;
  flowRate: number;
}

export interface GridSimState {
  cols: number;
  rows: number;
  ambientTemp: number;
  tick: number;
  timeSec: number;
  paused: boolean;
  speed: 1 | 2 | 4;
  env: GridCellEnv[];
  blocks: GridBlock[];
  pipes: PipeConnection[];
  economy: EconomyState;
  telemetry: {
    ventedMethanolTotal: number;
    condensedTotal: number;
    lostVaporTotal: number;
  };
  nextBlockSeq: number;
  nextPipeSeq: number;
}

function createVesselForKind(id: string, kind: BlockKind, ambientTemp: number): VesselNode | undefined {
  if (kind === 'fermenter') {
    return {
      id: 'fermenter',
      label: `발효조 (${id})`,
      liquid: createEmptyMix(),
      temperature: ambientTemp,
      thermalMassBase: 250,
      capacity: 800,
      ambientLossCoeff: 14,
      lidOpen: false,
    };
  }
  if (kind === 'still') {
    return {
      id: 'still',
      label: `구리 증류기 (${id})`,
      liquid: createEmptyMix(),
      temperature: ambientTemp,
      thermalMassBase: 100,
      capacity: 800,
      ambientLossCoeff: 7,
      heatLevel: 0,
    };
  }
  if (kind === 'condenser') {
    return {
      id: 'condenser',
      label: `냉각 코일 (${id})`,
      liquid: createEmptyMix(),
      temperature: Math.min(ambientTemp, 14),
      thermalMassBase: 400,
      capacity: 400,
      ambientLossCoeff: 22,
      coolingPower: 2600,
    };
  }
  if (kind === 'bottler') {
    return {
      id: 'bottler',
      label: `병입구 (${id})`,
      liquid: createEmptyMix(),
      temperature: ambientTemp,
      thermalMassBase: 120,
      capacity: 500,
      ambientLossCoeff: 10,
    };
  }
  return undefined;
}

function scaleVapor(vapor: VaporStream, factor: number): VaporStream {
  return {
    water: vapor.water * factor,
    ethanol: vapor.ethanol * factor,
    methanol: vapor.methanol * factor,
    scorch: vapor.scorch * factor,
  };
}

function vaporTotal(vapor: VaporStream): number {
  return vapor.water + vapor.ethanol + vapor.methanol + vapor.scorch;
}

function airCoolVaporIntoTarget(target: VesselNode, vapor: VaporStream, efficiency = 0.5): number {
  const spaceLeft = Math.max(0, target.capacity - getTotalLiquidMass(target.liquid));
  if (spaceLeft <= 0) return 0;

  const incoming = vaporTotal(vapor) * efficiency;
  if (incoming <= 0) return 0;

  const ratio = Math.min(1, spaceLeft / incoming) * efficiency;
  target.liquid.water += vapor.water * ratio;
  target.liquid.ethanol += vapor.ethanol * ratio;
  target.liquid.methanol += vapor.methanol * ratio;
  target.liquid.scorch += vapor.scorch * ratio;
  return vaporTotal(vapor) * ratio;
}

export class GridBreweryEngine {
  private state: GridSimState;
  private accumulator = 0;

  constructor() {
    this.state = this.createInitialState();
  }

  private createInitialState(): GridSimState {
    const ambientTemp = 16;
    const blocks: GridBlock[] = [
      {
        id: 'ferm-1',
        kind: 'fermenter',
        col: 0,
        row: 1,
        node: createVesselForKind('ferm-1', 'fermenter', ambientTemp),
      },
      {
        id: 'bot-1',
        kind: 'bottler',
        col: 3,
        row: 1,
        node: createVesselForKind('bot-1', 'bottler', ambientTemp),
      },
    ];

    const pipes: PipeConnection[] = [
      {
        id: 'pipe-1',
        fromId: 'ferm-1',
        toId: 'bot-1',
        medium: 'liquid',
        enabled: false,
        weight: 1,
        flowRate: 0,
      },
    ];

    return {
      cols: 4,
      rows: 2,
      ambientTemp,
      tick: 0,
      timeSec: 0,
      paused: false,
      speed: 1,
      env: createEnvironmentGrid(4, 2, ambientTemp),
      blocks,
      pipes,
      economy: createInitialEconomy(),
      telemetry: {
        ventedMethanolTotal: 0,
        condensedTotal: 0,
        lostVaporTotal: 0,
      },
      nextBlockSeq: 2,
      nextPipeSeq: 2,
    };
  }

  reset(): void {
    this.accumulator = 0;
    this.state = this.createInitialState();
  }

  getState(): GridSimState {
    return this.state;
  }

  setPaused(paused: boolean): void {
    this.state.paused = paused;
  }

  setSpeed(speed: 1 | 2 | 4): void {
    this.state.speed = speed;
  }

  private getBlock(id: string): GridBlock | undefined {
    return this.state.blocks.find((b) => b.id === id);
  }

  private getBlockAt(col: number, row: number): GridBlock | undefined {
    return this.state.blocks.find((b) => b.col === col && b.row === row);
  }

  private isInBounds(col: number, row: number): boolean {
    return col >= 0 && col < this.state.cols && row >= 0 && row < this.state.rows;
  }

  buyAndPlaceBlock(kind: BlockKind, col: number, row: number): GridBlock | null {
    if (!this.isInBounds(col, row)) return null;
    if (this.getBlockAt(col, row)) return null;

    const spec = BLOCK_CATALOG[kind];
    if (!spec || this.state.economy.cash < spec.cost) return null;

    this.state.economy.cash -= spec.cost;
    const id = `${kind}-${this.state.nextBlockSeq++}`;
    const cell = this.state.env[getCellIndex(col, row, this.state.cols)];
    const block: GridBlock = {
      id,
      kind,
      col,
      row,
      node: createVesselForKind(id, kind, cell.temperature),
      heatLevel: kind === 'stove' ? 0 : undefined,
      diverterTarget: kind === 'diverter' ? 'vent' : undefined,
    };

    this.state.blocks.push(block);
    return block;
  }

  moveBlock(blockId: string, col: number, row: number): boolean {
    if (!this.isInBounds(col, row)) return false;
    const block = this.getBlock(blockId);
    if (!block) return false;
    const existing = this.getBlockAt(col, row);
    if (existing && existing.id !== blockId) return false;
    block.col = col;
    block.row = row;
    return true;
  }

  removeBlock(blockId: string): boolean {
    const block = this.getBlock(blockId);
    if (!block) return false;

    if (block.kind === 'fermenter' || block.kind === 'bottler') {
      const count = this.state.blocks.filter((b) => b.kind === block.kind).length;
      if (count <= 1) return false;
    }

    const spec = BLOCK_CATALOG[block.kind];
    this.state.economy.cash += Math.round(spec.cost * 0.5);
    this.state.blocks = this.state.blocks.filter((b) => b.id !== blockId);
    this.state.pipes = this.state.pipes.filter((p) => p.fromId !== blockId && p.toId !== blockId);
    return true;
  }

  expandFloorTo6x2(): boolean {
    if (this.state.cols !== 4) return false;
    if (this.state.economy.cash < FLOOR_EXPAND_6X2_COST) return false;

    this.state.economy.cash -= FLOOR_EXPAND_6X2_COST;
    this.state.env = expandEnvironmentGrid(
      this.state.env,
      this.state.cols,
      6,
      this.state.rows,
      this.state.ambientTemp
    );
    this.state.cols = 6;
    return true;
  }

  connectPipe(fromId: string, toId: string, medium: PipeMedium): PipeConnection | null {
    if (fromId === toId) return null;
    const from = this.getBlock(fromId);
    const to = this.getBlock(toId);
    if (!from || !to) return null;

    const fromSpec = BLOCK_CATALOG[from.kind];
    const toSpec = BLOCK_CATALOG[to.kind];

    const compatible =
      medium === 'liquid'
        ? fromSpec.outputsLiquid && toSpec.acceptsLiquidIn
        : fromSpec.outputsVapor && toSpec.acceptsVaporIn;
    if (!compatible) return null;

    const dup = this.state.pipes.find(
      (p) => p.fromId === fromId && p.toId === toId && p.medium === medium
    );
    if (dup) return dup;

    const pipe: PipeConnection = {
      id: `pipe-${this.state.nextPipeSeq++}`,
      fromId,
      toId,
      medium,
      enabled: medium === 'vapor' || from.kind === 'condenser',
      weight: 1,
      flowRate: 0,
    };

    this.state.pipes.push(pipe);
    return pipe;
  }

  disconnectPipe(pipeId: string): boolean {
    const before = this.state.pipes.length;
    this.state.pipes = this.state.pipes.filter((p) => p.id !== pipeId);
    return this.state.pipes.length !== before;
  }

  togglePipe(pipeId: string): boolean {
    const pipe = this.state.pipes.find((p) => p.id === pipeId);
    if (!pipe) return false;
    pipe.enabled = !pipe.enabled;
    return pipe.enabled;
  }

  setPipeWeight(pipeId: string, weight: number): boolean {
    const pipe = this.state.pipes.find((p) => p.id === pipeId);
    if (!pipe || !Number.isFinite(weight) || weight <= 0) return false;
    pipe.weight = Math.min(10, Math.max(0.1, weight));
    return true;
  }

  addIngredients(fermenterId: string): boolean {
    const block = this.getBlock(fermenterId);
    if (!block || block.kind !== 'fermenter' || !block.node) return false;
    if (this.state.economy.cash < INGREDIENT_BATCH_COST) return false;

    const currentMass = getTotalLiquidMass(block.node.liquid);
    if (currentMass + 420 > block.node.capacity) return false;

    this.state.economy.cash -= INGREDIENT_BATCH_COST;
    block.node.liquid.water += 300;
    block.node.liquid.flavor += 120;
    block.node.liquid.yeast += 8;
    return true;
  }

  toggleLid(fermenterId: string): boolean {
    const block = this.getBlock(fermenterId);
    if (!block || block.kind !== 'fermenter' || !block.node) return false;
    block.node.lidOpen = !block.node.lidOpen;
    return block.node.lidOpen;
  }

  triggerTransfer(pipeId: string): boolean {
    const pipe = this.state.pipes.find((p) => p.id === pipeId);
    if (!pipe || pipe.medium !== 'liquid') return false;
    pipe.enabled = true;
    return true;
  }

  setStoveHeat(stoveId: string, level: HeatLevel): boolean {
    const block = this.getBlock(stoveId);
    if (!block || block.kind !== 'stove') return false;
    block.heatLevel = level;
    return true;
  }

  setDiverter(diverterId: string, target: DiverterTarget): boolean {
    const block = this.getBlock(diverterId);
    if (!block || block.kind !== 'diverter') return false;
    block.diverterTarget = target;
    return true;
  }

  bottleFrom(blockId: string, rng: () => number = Math.random): SpiritResult | null {
    const block = this.getBlock(blockId);
    if (!block || !block.node) return null;
    if (block.kind !== 'bottler' && block.kind !== 'fermenter') return null;

    const snapshot = cloneMix(block.node.liquid);
    const result = evaluateSpirit(snapshot);
    if (result.category === 'empty') {
      return result;
    }

    addBatchToCellar(this.state.economy, result);
    block.node.liquid = createEmptyMix();
    const cell = this.state.env[getCellIndex(block.col, block.row, this.state.cols)];
    block.node.temperature = cell.temperature;

    const hasOpenOffer = this.state.economy.offers.some((o) => o.status === 'open');
    if (!hasOpenOffer) {
      generateDailyOffers(this.state.economy, rng);
    }

    return result;
  }

  // Economy delegations
  acceptOffer(offerId: string): { ok: boolean; earned: number; repDelta: number } {
    return acceptOffer(this.state.economy, offerId);
  }

  haggleOffer(
    offerId: string,
    bumpPct = 0.2,
    roll?: number
  ): { ok: boolean; succeeded: boolean; newOfferTotal: number } {
    return haggleOffer(this.state.economy, offerId, bumpPct, roll);
  }

  rejectOffer(offerId: string): boolean {
    return rejectOffer(this.state.economy, offerId);
  }

  toggleBatchLock(batchId: string): boolean {
    return toggleBatchLock(this.state.economy, batchId);
  }

  renameCellarBatch(batchId: string, name: string): boolean {
    return renameCellarBatch(this.state.economy, batchId, name);
  }

  advance(realDt: number): void {
    if (this.state.paused) return;
    const clampedDt = Math.min(Math.max(realDt, 0), 0.5);
    this.accumulator += clampedDt * this.state.speed;

    while (this.accumulator >= FIXED_DT) {
      this.stepFixed(FIXED_DT);
      this.accumulator -= FIXED_DT;
    }
  }

  private routeVaporFromBlock(
    source: GridBlock,
    vapor: VaporStream,
    extraFume: Map<string, number>,
    extraHeat: Map<string, number>,
    dt: number,
    depth: number
  ): void {
    const totalV = vaporTotal(vapor);
    if (totalV <= 0.0001) return;

    const safeDt = dt > 0 ? dt : FIXED_DT;
    const addEnvLeak = (block: GridBlock, leakVapor: VaporStream): void => {
      const m = vaporTotal(leakVapor);
      if (m <= 0) return;
      const cell = this.state.env[getCellIndex(block.col, block.row, this.state.cols)];
      const ventFactor = cell.hasWindow ? 0.15 : 1.0;
      const fumeAdd = ((leakVapor.methanol * 18 + leakVapor.ethanol * 4 + leakVapor.scorch * 12) / safeDt) * ventFactor;
      const heatAdd = (m * 2.2) / safeDt;
      extraFume.set(block.id, (extraFume.get(block.id) ?? 0) + fumeAdd);
      extraHeat.set(block.id, (extraHeat.get(block.id) ?? 0) + heatAdd);
      this.state.telemetry.lostVaporTotal += m;
    };

    if (depth > 3) {
      addEnvLeak(source, vapor);
      return;
    }

    const vaporPipes = this.state.pipes.filter(
      (p) => p.fromId === source.id && p.medium === 'vapor' && p.enabled
    );

    if (vaporPipes.length === 0) {
      // If a still has no vapor pipe, check outgoing liquid pipes for direct air-cooled condensation
      if (source.kind === 'still') {
        const directLiqPipes = this.state.pipes.filter(
          (p) => p.fromId === source.id && p.medium === 'liquid' && p.enabled
        );
        if (directLiqPipes.length > 0) {
          const totalW = directLiqPipes.reduce((acc, p) => acc + p.weight, 0);
          for (const pipe of directLiqPipes) {
            const target = this.getBlock(pipe.toId);
            if (!target?.node) continue;
            const share = pipe.weight / totalW;
            const part = scaleVapor(vapor, share);
            const condensed = airCoolVaporIntoTarget(target.node, part, 0.5);
            this.state.telemetry.condensedTotal += condensed;
            pipe.flowRate = condensed / safeDt;
            addEnvLeak(source, scaleVapor(part, 0.5));
          }
          return;
        }
      }

      addEnvLeak(source, vapor);
      return;
    }

    const totalWeight = vaporPipes.reduce((acc, p) => acc + p.weight, 0);

    for (const pipe of vaporPipes) {
      const target = this.getBlock(pipe.toId);
      if (!target) continue;
      const share = pipe.weight / totalWeight;
      const part = scaleVapor(vapor, share);
      pipe.flowRate = vaporTotal(part) / safeDt;

      if (target.kind === 'diverter') {
        if ((target.diverterTarget ?? 'vent') === 'vent') {
          this.state.telemetry.ventedMethanolTotal += part.methanol;
          addEnvLeak(target, part);
        } else {
          this.routeVaporFromBlock(target, part, extraFume, extraHeat, dt, depth + 1);
        }
      } else if (target.kind === 'condenser' && target.node) {
        const cell = this.state.env[getCellIndex(target.col, target.row, this.state.cols)];
        const efficiency =
          cell.temperature > 28
            ? Math.max(0.45, 1 - (cell.temperature - 28) * 0.02)
            : 1.0;

        const condensedPart = scaleVapor(part, efficiency);
        const lostPart = scaleVapor(part, 1 - efficiency);

        // Condense into condenser's temporary buffer using local cell temp as ambient
        const tempReceiver: VesselNode = {
          id: 'bottler',
          label: 'buffer',
          liquid: createEmptyMix(),
          temperature: cell.temperature,
          thermalMassBase: 120,
          capacity: 500,
          ambientLossCoeff: 10,
        };
        const condensed = condenseVapor(target.node, tempReceiver, condensedPart, cell.temperature, dt);
        this.state.telemetry.condensedTotal += condensed;

        // Route freshly condensed liquid to enabled outgoing liquid pipes, else store in condenser
        const drainPipes = this.state.pipes.filter(
          (p) => p.fromId === target.id && p.medium === 'liquid' && p.enabled
        );
        if (drainPipes.length > 0) {
          const dTotalW = drainPipes.reduce((acc, p) => acc + p.weight, 0);
          for (const dPipe of drainPipes) {
            const dTarget = this.getBlock(dPipe.toId);
            if (!dTarget?.node) continue;
            const moved = transferLiquid(
              tempReceiver,
              dTarget.node,
              condensed * (dPipe.weight / dTotalW)
            );
            dPipe.flowRate = moved / safeDt;
          }
          // Any leftover (e.g. target full) stays in condenser buffer
          if (getTotalLiquidMass(tempReceiver.liquid) > 0.001) {
            transferLiquid(tempReceiver, target.node, getTotalLiquidMass(tempReceiver.liquid));
          }
        } else {
          transferLiquid(tempReceiver, target.node, getTotalLiquidMass(tempReceiver.liquid));
        }

        if (vaporTotal(lostPart) > 0) {
          addEnvLeak(target, lostPart);
        }
      } else if (target.kind === 'bottler' && target.node) {
        const condensed = airCoolVaporIntoTarget(target.node, part, 0.5);
        this.state.telemetry.condensedTotal += condensed;
        addEnvLeak(target, scaleVapor(part, 0.5));
      } else {
        addEnvLeak(target, part);
      }
    }
  }

  stepFixed(dt: number = FIXED_DT, rng: () => number = Math.random): void {
    const safeDt = dt > 0 ? dt : FIXED_DT;

    // Reset per-tick pipe flow telemetry
    for (const p of this.state.pipes) {
      p.flowRate = 0;
    }

    const extraFume = new Map<string, number>();
    const extraHeat = new Map<string, number>();

    // 1. Fermenters (4x faster starter fermentation so 16°C reaches C-grade fermented drink in ~20s)
    for (const block of this.state.blocks) {
      if (block.kind !== 'fermenter' || !block.node) continue;
      const cell = this.state.env[getCellIndex(block.col, block.row, this.state.cols)];
      stepFermentationAndOxidation(block.node, safeDt * 4.0);
      applyHeat(block.node, 0, cell.temperature, safeDt);
    }

    // 2. Stoves apply direct upward heat to the block right above (with subtle wood-stove variance)
    for (const block of this.state.blocks) {
      if (block.kind !== 'stove') continue;
      const heatLevel = block.heatLevel ?? 0;
      if (heatLevel <= 0 || block.row <= 0) continue;

      const above = this.getBlockAt(block.col, block.row - 1);
      if (!above?.node) continue;
      const variance = 1 + 0.05 * Math.sin(this.state.timeSec * 1.7 + block.col);
      const power = BURNER_POWER[heatLevel] * variance;
      applyHeat(above.node, power * safeDt, above.node.temperature, safeDt);
    }

    // 3. Stills: ambient loss to cell temp, phase separation & vapor routing
    for (const block of this.state.blocks) {
      if (block.kind !== 'still' || !block.node) continue;
      const cell = this.state.env[getCellIndex(block.col, block.row, this.state.cols)];
      applyHeat(block.node, 0, cell.temperature, safeDt);
      const { vaporMass } = stepStillPhaseChange(block.node, safeDt);
      this.routeVaporFromBlock(block, vaporMass, extraFume, extraHeat, safeDt, 0);
    }

    // 4. Liquid pipes (A-option 1:N proportional split & N:1 merge)
    const outgoingByBlock = new Map<string, PipeConnection[]>();
    for (const pipe of this.state.pipes) {
      if (pipe.medium !== 'liquid' || !pipe.enabled) continue;
      const list = outgoingByBlock.get(pipe.fromId);
      if (list) list.push(pipe);
      else outgoingByBlock.set(pipe.fromId, [pipe]);
    }

    for (const [fromId, pipes] of outgoingByBlock.entries()) {
      const from = this.getBlock(fromId);
      if (!from?.node) continue;

      const startMass = getTotalLiquidMass(from.node.liquid);
      const totalWeight = pipes.reduce((acc, p) => acc + p.weight, 0);
      const maxBatchOut = Math.min(startMass, 38 * safeDt);
      const snapshotNode: VesselNode = {
        ...from.node,
        liquid: cloneMix(from.node.liquid),
      };

      let totalMoved = 0;
      let anyTargetHasSpace = false;

      for (const pipe of pipes) {
        const to = this.getBlock(pipe.toId);
        if (!to?.node) continue;
        const space = to.node.capacity - getTotalLiquidMass(to.node.liquid);
        if (space > 0.1) anyTargetHasSpace = true;

        const targetShare = maxBatchOut * (pipe.weight / totalWeight);
        if (targetShare <= 0.0001) continue;

        // Transfer from snapshot proportion so 1:N weights remain exact
        const actualSpace = Math.max(0, space);
        const amount = Math.min(targetShare, actualSpace);
        if (amount <= 0.0001) continue;

        const moved = transferLiquid(snapshotNode, to.node, amount);
        pipe.flowRate = moved / safeDt;
        totalMoved += moved;
      }

      if (totalMoved > 0 && startMass > 0.0001) {
        const remainingRatio = Math.max(0, (startMass - totalMoved) / startMass);
        from.node.liquid.water *= remainingRatio;
        from.node.liquid.ethanol *= remainingRatio;
        from.node.liquid.methanol *= remainingRatio;
        from.node.liquid.flavor *= remainingRatio;
        from.node.liquid.acidity *= remainingRatio;
        from.node.liquid.scorch *= remainingRatio;
        from.node.liquid.yeast *= remainingRatio;
      }

      // One-touch auto-close for fermenter transfers
      if (from.kind === 'fermenter') {
        const leftMass = getTotalLiquidMass(from.node.liquid);
        if (leftMass < 0.5 || !anyTargetHasSpace) {
          for (const pipe of pipes) {
            pipe.enabled = false;
          }
        }
      }
    }

    // 5. Passive ambient cooling for bottlers & condensers
    for (const block of this.state.blocks) {
      if ((block.kind === 'bottler' || block.kind === 'condenser') && block.node) {
        const cell = this.state.env[getCellIndex(block.col, block.row, this.state.cols)];
        applyHeat(block.node, 0, cell.temperature, safeDt);
      }
    }

    // 6. Step per-cell thermal diffusion & fume ventilation
    const snapshots: EnvBlockSnapshot[] = this.state.blocks.map((b) => ({
      col: b.col,
      row: b.row,
      kind: b.kind,
      heatLevel: b.heatLevel,
      fumeEmit: extraFume.get(b.id) ?? 0,
      heatEmit: extraHeat.get(b.id) ?? 0,
    }));
    stepEnvironment(this.state.env, this.state.cols, this.state.rows, snapshots, safeDt, 15);

    // 7. Economy time progression
    const avgFume =
      this.state.env.length > 0
        ? this.state.env.reduce((sum, c) => sum + c.fume, 0) / this.state.env.length
        : 0;
    advanceEconomyTime(this.state.economy, safeDt, avgFume, rng);

    this.state.tick += 1;
    this.state.timeSec = Math.round(this.state.tick * FIXED_DT * 10) / 10;
  }
}

export { createEmptyVapor };

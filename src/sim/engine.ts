import { evaluateSpirit, type SpiritResult } from '../data/spirits.ts';
import { AMBIENT_TEMP, FIXED_DT } from '../data/substances.ts';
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
  type SimState,
  type VesselNode,
} from './types.ts';

export const BURNER_POWER: Record<HeatLevel, number> = {
  0: 0,
  1: 2200,
  2: 5200,
};

function createInitialNodes(): SimState['nodes'] {
  return {
    fermenter: {
      id: 'fermenter',
      label: '발효조',
      liquid: createEmptyMix(),
      temperature: AMBIENT_TEMP,
      thermalMassBase: 250,
      capacity: 800,
      ambientLossCoeff: 14,
      lidOpen: false,
    },
    still: {
      id: 'still',
      label: '구리 증류기',
      liquid: createEmptyMix(),
      temperature: AMBIENT_TEMP,
      thermalMassBase: 100,
      capacity: 800,
      ambientLossCoeff: 7,
      heatLevel: 0,
    },
    condenser: {
      id: 'condenser',
      label: '냉각 코일',
      liquid: createEmptyMix(),
      temperature: 14,
      thermalMassBase: 400,
      capacity: 200,
      ambientLossCoeff: 22,
      coolingPower: 2600,
    },
    bottler: {
      id: 'bottler',
      label: '병입구',
      liquid: createEmptyMix(),
      temperature: AMBIENT_TEMP,
      thermalMassBase: 120,
      capacity: 500,
      ambientLossCoeff: 10,
    },
  };
}

export class BreweryEngine {
  private state: SimState;
  private accumulator = 0;

  constructor() {
    this.state = this.createInitialState();
  }

  private createInitialState(): SimState {
    return {
      tick: 0,
      timeSec: 0,
      paused: false,
      speed: 1,
      ambientTemp: AMBIENT_TEMP,
      nodes: createInitialNodes(),
      fermenterToStillValve: false,
      diverter: 'vent',
      vaporStream: createEmptyVapor(),
      telemetry: {
        co2Rate: 0,
        methanolVaporRate: 0,
        ethanolVaporRate: 0,
        waterVaporRate: 0,
        scorchRate: 0,
        transferRate: 0,
        condenseRate: 0,
        ventedMethanolTotal: 0,
        condensedTotal: 0,
      },
    };
  }

  reset(): void {
    this.accumulator = 0;
    this.state = this.createInitialState();
  }

  getState(): SimState {
    return this.state;
  }

  setPaused(paused: boolean): void {
    this.state.paused = paused;
  }

  setSpeed(speed: 1 | 2 | 4): void {
    this.state.speed = speed;
  }

  /**
   * Adds a standard batch of water, sugar/flavor, and yeast into the fermenter.
   */
  addIngredients(): boolean {
    const ferm = this.state.nodes.fermenter;
    const currentMass = getTotalLiquidMass(ferm.liquid);
    if (currentMass + 420 > ferm.capacity) {
      return false;
    }

    ferm.liquid.water += 300;
    ferm.liquid.flavor += 120;
    ferm.liquid.yeast += 8;
    return true;
  }

  setLidOpen(open: boolean): void {
    this.state.nodes.fermenter.lidOpen = open;
  }

  toggleLid(): void {
    this.state.nodes.fermenter.lidOpen = !this.state.nodes.fermenter.lidOpen;
  }

  setTransferValve(open: boolean): void {
    this.state.fermenterToStillValve = open;
  }

  toggleTransferValve(): void {
    this.state.fermenterToStillValve = !this.state.fermenterToStillValve;
  }

  setHeatLevel(level: HeatLevel): void {
    this.state.nodes.still.heatLevel = level;
  }

  setDiverter(target: DiverterTarget): void {
    this.state.diverter = target;
  }

  /**
   * Evaluates and optionally drains the target vessel into a final bottle.
   */
  bottle(source: 'bottler' | 'fermenter' = 'bottler', consume = true): SpiritResult {
    const node: VesselNode = this.state.nodes[source];
    const snapshot = cloneMix(node.liquid);
    const result = evaluateSpirit(snapshot);

    if (consume && result.category !== 'empty') {
      node.liquid = createEmptyMix();
      node.temperature = this.state.ambientTemp;
      if (source === 'bottler') {
        this.state.telemetry.condensedTotal = 0;
      }
    }

    return result;
  }

  /**
   * Advances simulation using fixed timesteps (FIXED_DT).
   */
  advance(realDt: number): void {
    if (this.state.paused) return;
    const clampedDt = Math.min(Math.max(realDt, 0), 0.5);
    this.accumulator += clampedDt * this.state.speed;

    while (this.accumulator >= FIXED_DT) {
      this.stepFixed(FIXED_DT);
      this.accumulator -= FIXED_DT;
    }
  }

  stepFixed(dt: number = FIXED_DT): void {
    const { nodes, ambientTemp } = this.state;
    const ferm = nodes.fermenter;
    const still = nodes.still;
    const condenser = nodes.condenser;
    const bottler = nodes.bottler;

    // 1. Fermentation & oxidation in fermenter
    const { co2Rate } = stepFermentationAndOxidation(ferm, dt);
    applyHeat(ferm, 0, ambientTemp, dt);

    // 2. Fermenter -> Still transfer valve
    let transferred = 0;
    if (this.state.fermenterToStillValve) {
      transferred = transferLiquid(ferm, still, 35 * dt);
    }

    // 3. Burner heat + ambient loss on copper still
    const heatPower = BURNER_POWER[still.heatLevel ?? 0];
    applyHeat(still, heatPower * dt, ambientTemp, dt);

    // 4. Phase change & scorching inside still
    const { vaporMass, scorchProduced } = stepStillPhaseChange(still, dt);

    const safeDt = dt > 0 ? dt : FIXED_DT;
    this.state.vaporStream = {
      methanol: vaporMass.methanol / safeDt,
      ethanol: vaporMass.ethanol / safeDt,
      water: vaporMass.water / safeDt,
      scorch: vaporMass.scorch / safeDt,
    };

    // 5. Diverter routing: Vent (exhaust) vs Condenser coil -> Bottler
    let condensed = 0;
    if (this.state.diverter === 'vent') {
      this.state.telemetry.ventedMethanolTotal += vaporMass.methanol;
      applyHeat(condenser, -(condenser.coolingPower ?? 2600) * 0.25 * dt, 14, dt);
    } else {
      condensed = condenseVapor(condenser, bottler, vaporMass, 14, dt);
      this.state.telemetry.condensedTotal += condensed;
    }

    // Ambient cooling on bottler
    applyHeat(bottler, 0, ambientTemp, dt);

    // Update telemetry
    this.state.telemetry.co2Rate = co2Rate;
    this.state.telemetry.methanolVaporRate = this.state.vaporStream.methanol;
    this.state.telemetry.ethanolVaporRate = this.state.vaporStream.ethanol;
    this.state.telemetry.waterVaporRate = this.state.vaporStream.water;
    this.state.telemetry.scorchRate = scorchProduced / safeDt + this.state.vaporStream.scorch;
    this.state.telemetry.transferRate = transferred / safeDt;
    this.state.telemetry.condenseRate = condensed / safeDt;

    this.state.tick += 1;
    this.state.timeSec = Math.round(this.state.tick * FIXED_DT * 10) / 10;
  }
}

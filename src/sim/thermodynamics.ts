import {
  ACIDITY_SPECIFIC_HEAT,
  SCORCH_SPECIFIC_HEAT,
  SCORCH_TEMP_THRESHOLD,
  SUBSTANCES,
} from '../data/substances.ts';
import { createEmptyVapor, type LiquidMix, type VaporStream, type VesselNode } from './types.ts';

const MIN_TEMP_C = -120;
const MAX_TEMP_C = 260;

export function getTotalLiquidMass(mix: LiquidMix): number {
  return mix.water + mix.ethanol + mix.methanol + mix.flavor + mix.acidity + mix.scorch;
}

export function getHeatCapacity(node: VesselNode): number {
  const m = node.liquid;
  const liquidC =
    m.water * SUBSTANCES.water.specificHeat +
    m.ethanol * SUBSTANCES.ethanol.specificHeat +
    m.methanol * SUBSTANCES.methanol.specificHeat +
    m.flavor * SUBSTANCES.flavor.specificHeat +
    m.acidity * ACIDITY_SPECIFIC_HEAT +
    m.scorch * SCORCH_SPECIFIC_HEAT;
  return Math.max(node.thermalMassBase, node.thermalMassBase + liquidC);
}

function clampTemp(temp: number): number {
  if (temp < MIN_TEMP_C) return MIN_TEMP_C;
  if (temp > MAX_TEMP_C) return MAX_TEMP_C;
  return temp;
}

/**
 * Applies external heat dQ (J) and ambient heat exchange over dt (s) using dT = dQ / C.
 */
export function applyHeat(node: VesselNode, dQExternal: number, ambientTemp: number, dt: number): void {
  const c = getHeatCapacity(node);
  const dQAmbient = -node.ambientLossCoeff * (node.temperature - ambientTemp) * dt;
  node.temperature = clampTemp(node.temperature + (dQExternal + dQAmbient) / c);
}

/**
 * Handles scorching (>85°C) and boiling-point phase separation for methanol (65°C),
 * ethanol (78°C), and water (100°C).
 */
export function stepStillPhaseChange(
  still: VesselNode,
  dt: number
): { vaporMass: VaporStream; scorchProduced: number } {
  const vaporMass = createEmptyVapor();
  let scorchProduced = 0;

  // Flavor compounds & yeast lees degrade into burnt/scorch notes above 85°C
  if (still.temperature > SCORCH_TEMP_THRESHOLD) {
    const excessT = still.temperature - SCORCH_TEMP_THRESHOLD;
    if (still.liquid.flavor > 0) {
      const degraded = Math.min(
        still.liquid.flavor,
        (still.liquid.flavor * 0.05 * excessT + 0.25 * excessT) * dt
      );
      still.liquid.flavor -= degraded;
      still.liquid.scorch += degraded;
      scorchProduced += degraded;
    }
    if (still.liquid.yeast > 0) {
      const charredYeast = Math.min(still.liquid.yeast, still.liquid.yeast * 0.08 * excessT * dt);
      still.liquid.yeast -= charredYeast;
      still.liquid.scorch += charredYeast * 1.4;
      scorchProduced += charredYeast * 1.4;
    }
  }

  // Scorched volatiles can carry over into the vapor stream above 85°C
  if (still.temperature > SCORCH_TEMP_THRESHOLD && still.liquid.scorch > 0) {
    const excessT = still.temperature - SCORCH_TEMP_THRESHOLD;
    const scorchVap = Math.min(
      still.liquid.scorch,
      (still.liquid.scorch * 0.022 * excessT + 0.06 * excessT) * dt
    );
    still.liquid.scorch -= scorchVap;
    vaporMass.scorch += scorchVap;
  }

  const volatileOrder: Array<'methanol' | 'ethanol' | 'water'> = ['methanol', 'ethanol', 'water'];

  for (const key of volatileOrder) {
    const sub = SUBSTANCES[key];
    if (sub.boilingPoint === null) continue;
    const available = still.liquid[key];
    if (available <= 0 || still.temperature <= sub.boilingPoint) continue;

    const c = getHeatCapacity(still);
    const over = still.temperature - sub.boilingPoint;
    const energyAvail = c * over;
    const maxByEnergy = (energyAvail * 0.78) / sub.latentHeat;
    const rateLimit =
      key === 'methanol'
        ? (0.9 + 0.5 * over) * dt
        : key === 'ethanol'
          ? (1.3 + 0.65 * over) * dt
          : (0.45 + 0.22 * over) * dt;
    const boiled = Math.min(available, maxByEnergy, rateLimit);

    if (boiled > 0) {
      still.liquid[key] -= boiled;
      still.temperature = clampTemp(still.temperature - (boiled * sub.latentHeat) / c);
      vaporMass[key] += boiled;

      if (key === 'ethanol' && still.liquid.water > 0) {
        const coWater = Math.min(still.liquid.water, boiled * 0.75);
        still.liquid.water -= coWater;
        vaporMass.water += coWater;
        still.temperature = clampTemp(still.temperature - (coWater * 350) / c);
      }
    }
  }

  return { vaporMass, scorchProduced };
}

/**
 * Condenses vapor inside the cooling coil and drains condensed liquid into the bottler.
 */
export function condenseVapor(
  condenser: VesselNode,
  bottler: VesselNode,
  vaporMass: VaporStream,
  ambientTemp: number,
  dt: number
): number {
  const incomingLatentHeat =
    vaporMass.methanol * SUBSTANCES.methanol.latentHeat +
    vaporMass.ethanol * SUBSTANCES.ethanol.latentHeat +
    vaporMass.water * SUBSTANCES.water.latentHeat;

  const coolingDQ = -(condenser.coolingPower ?? 2600) * dt;
  applyHeat(condenser, incomingLatentHeat + coolingDQ, ambientTemp, dt);

  const totalIncoming = vaporMass.methanol + vaporMass.ethanol + vaporMass.water + vaporMass.scorch;
  if (totalIncoming <= 0) return 0;

  const bottlerMass = getTotalLiquidMass(bottler.liquid);
  const spaceLeft = Math.max(0, bottler.capacity - bottlerMass);
  if (spaceLeft <= 0) return 0;

  const ratio = Math.min(1, spaceLeft / totalIncoming);
  const addedMethanol = vaporMass.methanol * ratio;
  const addedEthanol = vaporMass.ethanol * ratio;
  const addedWater = vaporMass.water * ratio;
  const addedScorch = vaporMass.scorch * ratio;
  const addedTotal = addedMethanol + addedEthanol + addedWater + addedScorch;

  const prevC = getHeatCapacity(bottler);
  bottler.liquid.methanol += addedMethanol;
  bottler.liquid.ethanol += addedEthanol;
  bottler.liquid.water += addedWater;
  bottler.liquid.scorch += addedScorch;

  const condensedTemp = Math.max(ambientTemp, Math.min(55, condenser.temperature + 8));
  const addedC =
    addedMethanol * SUBSTANCES.methanol.specificHeat +
    addedEthanol * SUBSTANCES.ethanol.specificHeat +
    addedWater * SUBSTANCES.water.specificHeat +
    addedScorch * SCORCH_SPECIFIC_HEAT;

  bottler.temperature = clampTemp((bottler.temperature * prevC + condensedTemp * addedC) / (prevC + addedC));

  return addedTotal;
}

/**
 * Transfers liquid proportionally from source vessel to target vessel,
 * preserving composition ratios and mixing temperature by heat capacity.
 */
export function transferLiquid(from: VesselNode, to: VesselNode, maxMass: number): number {
  const fromMass = getTotalLiquidMass(from.liquid);
  if (fromMass <= 0.0001 || maxMass <= 0) return 0;

  const toMass = getTotalLiquidMass(to.liquid);
  const spaceLeft = Math.max(0, to.capacity - toMass);
  const transferMass = Math.min(fromMass, maxMass, spaceLeft);
  if (transferMass <= 0.0001) return 0;

  const frac = transferMass / fromMass;
  const prevToC = getHeatCapacity(to);

  const keys: Array<keyof LiquidMix> = [
    'water',
    'ethanol',
    'methanol',
    'flavor',
    'acidity',
    'scorch',
    'yeast',
  ];

  const moved: LiquidMix = {
    water: 0,
    ethanol: 0,
    methanol: 0,
    flavor: 0,
    acidity: 0,
    scorch: 0,
    yeast: 0,
  };

  for (const key of keys) {
    const amount = from.liquid[key] * frac;
    from.liquid[key] -= amount;
    to.liquid[key] += amount;
    moved[key] = amount;
  }

  const movedC =
    moved.water * SUBSTANCES.water.specificHeat +
    moved.ethanol * SUBSTANCES.ethanol.specificHeat +
    moved.methanol * SUBSTANCES.methanol.specificHeat +
    moved.flavor * SUBSTANCES.flavor.specificHeat +
    moved.acidity * ACIDITY_SPECIFIC_HEAT +
    moved.scorch * SCORCH_SPECIFIC_HEAT;

  if (prevToC + movedC > 0) {
    to.temperature = clampTemp((to.temperature * prevToC + from.temperature * movedC) / (prevToC + movedC));
  }

  return transferMass;
}

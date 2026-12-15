import { getHeatCapacity } from './thermodynamics.ts';
import type { VesselNode } from './types.ts';

/**
 * Steps yeast fermentation (12~32°C) and open-lid oxidation (ethanol -> acidity).
 * High temperatures (>=25°C) accelerate fermentation at the cost of increased methanol & acidity.
 */
export function stepFermentationAndOxidation(
  node: VesselNode,
  dt: number
): { co2Rate: number } {
  const t = node.temperature;
  let co2Mass = 0;

  // Yeast heat death above 42°C
  if (t > 42 && node.liquid.yeast > 0) {
    node.liquid.yeast = Math.max(0, node.liquid.yeast - node.liquid.yeast * 0.2 * dt);
  }

  // Fermentation active between 12°C and 32°C
  if (t >= 12 && t <= 32 && node.liquid.yeast > 0.01 && node.liquid.flavor > 0.01 && node.liquid.water > 10) {
    const yeastFactor = Math.min(1.5, node.liquid.yeast / 5);
    const sugarFactor = node.liquid.flavor / (node.liquid.flavor + 20);
    const baseRate = 0.55 * yeastFactor * sugarFactor; // g flavor / s

    const tempFactor =
      t < 25
        ? 0.45 + 0.55 * ((t - 12) / 13)
        : 1.0 + 1.4 * ((t - 25) / 7);

    const consumedFlavor = Math.min(node.liquid.flavor, baseRate * tempFactor * dt);

    let ethanolFrac = 0.52;
    let methanolFrac = 0.022;
    let acidFrac = 0.005;

    if (t >= 25) {
      const stress = (t - 25) / 7;
      methanolFrac += 0.06 * stress;
      acidFrac += 0.095 * stress;
      ethanolFrac = Math.max(0.24, ethanolFrac - 0.09 * stress);
    }

    const co2Frac = Math.max(0.2, 1 - ethanolFrac - methanolFrac - acidFrac);

    node.liquid.flavor -= consumedFlavor;
    node.liquid.ethanol += consumedFlavor * ethanolFrac;
    node.liquid.methanol += consumedFlavor * methanolFrac;
    node.liquid.acidity += consumedFlavor * acidFrac;
    co2Mass = consumedFlavor * co2Frac;

    // Exothermic fermentation heat: dT = dQ / C
    const fermHeatDQ = consumedFlavor * 180;
    const c = getHeatCapacity(node);
    node.temperature += fermHeatDQ / c;
  }

  // Open-lid oxidation: air contact turns ethanol into acetic acid (vinegar)
  if (node.lidOpen && node.liquid.ethanol > 0.01 && t >= 10 && t <= 40) {
    const oxidized = Math.min(
      node.liquid.ethanol,
      (0.045 * node.liquid.ethanol + 0.22) * dt
    );
    node.liquid.ethanol -= oxidized;
    node.liquid.acidity += oxidized * 1.15;

    const oxidationHeatDQ = oxidized * 120;
    const c = getHeatCapacity(node);
    node.temperature += oxidationHeatDQ / c;
  }

  return {
    co2Rate: dt > 0 ? co2Mass / dt : 0,
  };
}

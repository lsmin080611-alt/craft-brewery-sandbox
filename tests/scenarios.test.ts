import { describe, expect, it } from 'vitest';
import { BOTTLE_VOLUME_ML, calcBottleCount } from '../src/data/spirits.ts';
import { FIXED_DT } from '../src/data/substances.ts';
import { BreweryEngine } from '../src/sim/engine.ts';
import { getTotalLiquidMass } from '../src/sim/thermodynamics.ts';

function stepSeconds(engine: BreweryEngine, seconds: number): void {
  const ticks = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < ticks; i++) {
    engine.stepFixed(FIXED_DT);
  }
}

describe('Craft Brewery Sandbox — Pure Physics & MVP Scenarios', () => {
  it('follows dT = dQ / C: lower liquid mass heats up faster under identical burner power', () => {
    const fullEngine = new BreweryEngine();
    fullEngine.addIngredients();
    fullEngine.setTransferValve(true);
    stepSeconds(fullEngine, 15);
    fullEngine.setTransferValve(false);
    fullEngine.setHeatLevel(1);
    stepSeconds(fullEngine, 10);

    const halfEngine = new BreweryEngine();
    halfEngine.addIngredients();
    halfEngine.setTransferValve(true);
    stepSeconds(halfEngine, 4);
    halfEngine.setTransferValve(false);
    halfEngine.setHeatLevel(1);
    stepSeconds(halfEngine, 10);

    expect(halfEngine.getState().nodes.still.temperature).toBeGreaterThan(
      fullEngine.getState().nodes.still.temperature
    );
  });

  it('produces significantly more methanol and acidity during high-temp fermentation (28°C vs 20°C)', () => {
    const cool = new BreweryEngine();
    cool.addIngredients();
    cool.getState().nodes.fermenter.temperature = 20;
    stepSeconds(cool, 60);

    const hot = new BreweryEngine();
    hot.addIngredients();
    hot.getState().nodes.fermenter.temperature = 28;
    stepSeconds(hot, 60);

    const coolFerm = cool.getState().nodes.fermenter.liquid;
    const hotFerm = hot.getState().nodes.fermenter.liquid;

    expect(hotFerm.methanol).toBeGreaterThan(coolFerm.methanol * 1.8);
    expect(hotFerm.acidity).toBeGreaterThan(coolFerm.acidity * 3);
  });

  it('produces 달달한 발효 주스 when bottled immediately before fermentation', () => {
    const engine = new BreweryEngine();
    engine.addIngredients();
    const result = engine.bottle('fermenter');

    expect(result.name).toBe('달달한 발효 주스');
    expect(result.metrics.sweetness).toBeGreaterThanOrEqual(30);
    expect(result.metrics.abv).toBeLessThan(15);
  });

  it('MVP Scenario 1: leaving fermenter lid open turns alcohol into 수제 과일 식초', () => {
    const engine = new BreweryEngine();
    engine.addIngredients();
    engine.setLidOpen(true);

    stepSeconds(engine, 240);

    const result = engine.bottle('fermenter');
    expect(result.name).toBe('수제 과일 식초');
    expect(result.metrics.acidity).toBeGreaterThanOrEqual(30);
  });

  it('MVP Scenario 2: venting 65°C methanol vapor then condensing 78°C ethanol produces 수제 증류주', () => {
    const engine = new BreweryEngine();
    engine.addIngredients();
    engine.setLidOpen(false);

    // 1. Ferment with lid closed
    stepSeconds(engine, 180);

    // 2. Transfer to still and close transfer valve
    engine.setTransferValve(true);
    stepSeconds(engine, 15);
    engine.setTransferValve(false);

    // 3. Vent early methanol (~65°C) out the exhaust
    engine.setDiverter('vent');
    engine.setHeatLevel(1);

    let safetyTicks = 0;
    while (safetyTicks < 2000) {
      engine.stepFixed(FIXED_DT);
      safetyTicks++;
      const still = engine.getState().nodes.still;
      if (still.temperature >= 76 && still.liquid.methanol < 0.4) {
        break;
      }
    }

    expect(engine.getState().telemetry.ventedMethanolTotal).toBeGreaterThan(1);

    // 4. Switch diverter to cooling coil to collect ethanol (~78°C)
    engine.setDiverter('condenser');

    let collectTicks = 0;
    while (collectTicks < 1500) {
      engine.stepFixed(FIXED_DT);
      collectTicks++;
      const state = engine.getState();
      const collected = getTotalLiquidMass(state.nodes.bottler.liquid);
      if (collected >= 25 || state.nodes.still.temperature >= 84.5) {
        break;
      }
    }

    engine.setHeatLevel(0);
    const result = engine.bottle('bottler');

    expect(result.name).toBe('수제 증류주');
    expect(result.metrics.abv).toBeGreaterThanOrEqual(35);
    expect(result.metrics.toxicity).toBeLessThan(20);
    expect(result.metrics.scorch).toBeLessThan(20);
  });

  it('MVP Scenario 3A: leaving burner on 강불 (>85°C) scorches flavor into 그을린 스모키 밀주', () => {
    const engine = new BreweryEngine();
    engine.addIngredients();
    engine.setLidOpen(false);
    stepSeconds(engine, 120);

    engine.setTransferValve(true);
    stepSeconds(engine, 15);
    engine.setTransferValve(false);

    // Vent methanol first so toxicity doesn't mask scorch
    engine.setDiverter('vent');
    engine.setHeatLevel(1);
    let ticks = 0;
    while (ticks < 2000) {
      engine.stepFixed(FIXED_DT);
      ticks++;
      const still = engine.getState().nodes.still;
      if (still.temperature >= 76 && still.liquid.methanol < 0.4) {
        break;
      }
    }

    // Switch to condenser and blast high heat past 85°C
    engine.setDiverter('condenser');
    engine.setHeatLevel(2);
    stepSeconds(engine, 90);

    expect(engine.getState().nodes.still.temperature).toBeGreaterThan(85);
    const result = engine.bottle('bottler');
    expect(result.name).toBe('그을린 스모키 밀주');
    expect(result.metrics.scorch).toBeGreaterThanOrEqual(30);
  });

  it('MVP Scenario 3B: skipping methanol venting produces 공업용 독주', () => {
    const engine = new BreweryEngine();
    engine.addIngredients();
    engine.setLidOpen(false);
    stepSeconds(engine, 180);

    engine.setTransferValve(true);
    stepSeconds(engine, 15);
    engine.setTransferValve(false);

    // Forget to vent: route directly to condenser from the start
    engine.setDiverter('condenser');
    engine.setHeatLevel(1);
    stepSeconds(engine, 75);

    const result = engine.bottle('bottler');
    expect(result.name).toBe('공업용 독주');
    expect(result.metrics.toxicity).toBeGreaterThanOrEqual(35);
  });

  it('calculates standard bottle count using 1 bottle = 50mL', () => {
    expect(BOTTLE_VOLUME_ML).toBe(50);
    expect(calcBottleCount(0)).toBe(0);
    expect(calcBottleCount(49)).toBe(0);
    expect(calcBottleCount(50)).toBe(1);
    expect(calcBottleCount(155)).toBe(3);

    const engine = new BreweryEngine();
    engine.addIngredients();
    const result = engine.bottle('fermenter');
    expect(result.bottleCount).toBe(Math.floor(result.volumeMl / BOTTLE_VOLUME_ML));
    expect(result.bottleCount).toBeGreaterThanOrEqual(8);
  });

  it('produces >= 1 bottle (50mL+) of 수제 증류주 before reaching 85°C after 60s fermentation', () => {
    const engine = new BreweryEngine();
    engine.addIngredients();
    stepSeconds(engine, 60);

    engine.setTransferValve(true);
    stepSeconds(engine, 15);
    engine.setTransferValve(false);

    engine.setDiverter('vent');
    engine.setHeatLevel(1);

    for (let i = 0; i < 600; i++) {
      engine.stepFixed(FIXED_DT);
      const still = engine.getState().nodes.still;
      if (still.temperature >= 75 && still.liquid.methanol < 0.4) {
        break;
      }
    }

    engine.setDiverter('condenser');
    for (let i = 0; i < 400; i++) {
      engine.stepFixed(FIXED_DT);
      const state = engine.getState();
      if (state.nodes.still.temperature >= 84.5 || state.nodes.still.liquid.ethanol < 0.1) {
        break;
      }
    }

    expect(engine.getState().nodes.still.temperature).toBeLessThan(85);
    const result = engine.bottle('bottler');
    expect(result.name).toBe('수제 증류주');
    expect(result.bottleCount).toBeGreaterThanOrEqual(1);
    expect(result.metrics.abv).toBeGreaterThanOrEqual(50);
    expect(result.metrics.abv).toBeLessThanOrEqual(65);
  });
});

import { describe, expect, it } from 'vitest';
import {
  DAY_DURATION_SEC,
  INGREDIENT_BATCH_COST,
  RENT_INTERVAL_DAYS,
  STARTING_CASH,
  WEEKLY_RENT_BASE,
} from '../src/data/catalog.ts';
import { evaluateSpirit } from '../src/data/spirits.ts';
import { FIXED_DT } from '../src/data/substances.ts';
import {
  acceptOffer,
  addBatchToCellar,
  advanceEconomyTime,
  createInitialEconomy,
  generateDailyOffers,
  haggleOffer,
  toggleBatchLock,
} from '../src/sim/economy.ts';
import {
  createEnvironmentGrid,
  getCellIndex,
  stepEnvironment,
  type EnvBlockSnapshot,
} from '../src/sim/environment.ts';
import { GridBreweryEngine } from '../src/sim/gridEngine.ts';
import { getTotalLiquidMass } from '../src/sim/thermodynamics.ts';

function stepGridSeconds(engine: GridBreweryEngine, seconds: number, rng: () => number = () => 0.1): void {
  const ticks = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < ticks; i++) {
    engine.stepFixed(FIXED_DT, rng);
  }
}

describe('Step 4B-1 — Modular Grid Factory, Environment & Cellar Economy', () => {
  it('completes starter 4x2 Day-1 loop: ferment -> auto-close transfer -> cellar -> retail sale', () => {
    const engine = new GridBreweryEngine();
    const state = engine.getState();

    expect(state.cols).toBe(4);
    expect(state.rows).toBe(2);
    expect(state.blocks.map((b) => b.kind).sort()).toEqual(['bottler', 'fermenter']);
    expect(state.economy.cash).toBe(STARTING_CASH);

    // Add ingredients deducts cost
    expect(engine.addIngredients('ferm-1')).toBe(true);
    expect(engine.getState().economy.cash).toBe(STARTING_CASH - INGREDIENT_BATCH_COST);

    // ~20s starter fermentation yields C-grade fermented drink
    stepGridSeconds(engine, 22);

    // One-touch transfer auto-closes once fermenter drains
    expect(engine.triggerTransfer('pipe-1')).toBe(true);
    stepGridSeconds(engine, 20);
    expect(engine.getState().pipes[0].enabled).toBe(false);

    // Bottle into cellar
    const result = engine.bottleFrom('bot-1', () => 0.2);
    expect(result).not.toBeNull();
    expect(result!.grade).toBe('C');
    expect(result!.category).toBe('fermented');
    expect(engine.getState().economy.cellar.length).toBe(1);
    expect(engine.getState().economy.offers.length).toBeGreaterThanOrEqual(1);

    // Sell to generated customer for cash profit
    const cashBeforeSale = engine.getState().economy.cash;
    const offer = engine.getState().economy.offers[0];
    const sale = engine.acceptOffer(offer.id);
    expect(sale.ok).toBe(true);
    expect(sale.earned).toBeGreaterThan(0);
    expect(engine.getState().economy.cash).toBe(cashBeforeSale + sale.earned);
  });

  it('models thermal diffusion and insulator blocking between stove and neighbor fermenter', () => {
    const runWithInsulator = (withInsulator: boolean): number => {
      const grid = createEnvironmentGrid(4, 2, 16);
      const blocks: EnvBlockSnapshot[] = [
        { col: 0, row: 1, kind: 'stove', heatLevel: 2 },
        { col: 2, row: 1, kind: 'fermenter' },
      ];
      if (withInsulator) {
        blocks.push({ col: 1, row: 0, kind: 'insulator' });
        blocks.push({ col: 1, row: 1, kind: 'insulator' });
      }
      for (let i = 0; i < 500; i++) {
        stepEnvironment(grid, 4, 2, blocks, FIXED_DT, 15);
      }
      return grid[getCellIndex(2, 1, 4)].temperature;
    };

    const uninsulated = runWithInsulator(false);
    const insulated = runWithInsulator(true);

    expect(uninsulated).toBeGreaterThan(28);
    expect(insulated).toBeLessThan(uninsulated - 10);
  });

  it('supports vertical stove-below-still heating and condenser yield vs air-cooled loss', () => {
    const setupStillRun = (withCondenser: boolean): { bottledMass: number; lostVapor: number } => {
      const engine = new GridBreweryEngine();
      engine.getState().economy.cash = 1000;

      const stove = engine.buyAndPlaceBlock('stove', 1, 1)!;
      const still = engine.buyAndPlaceBlock('still', 1, 0)!;
      expect(stove).not.toBeNull();
      expect(still).not.toBeNull();

      // Pre-load fermented wash directly into still for deterministic comparison
      still.node!.liquid = {
        water: 260,
        ethanol: 55,
        methanol: 0.1,
        flavor: 20,
        acidity: 0,
        scorch: 0,
        yeast: 4,
      };

      if (withCondenser) {
        const cond = engine.buyAndPlaceBlock('condenser', 3, 0)!;
        engine.connectPipe(still.id, cond.id, 'vapor');
        engine.connectPipe(cond.id, 'bot-1', 'liquid');
      } else {
        // Direct air-cooled vapor route to bottler
        engine.connectPipe(still.id, 'bot-1', 'vapor');
      }

      engine.setStoveHeat(stove.id, 1);
      stepGridSeconds(engine, 45);

      const bot = engine.getState().blocks.find((b) => b.id === 'bot-1')!;
      return {
        bottledMass: getTotalLiquidMass(bot.node!.liquid),
        lostVapor: engine.getState().telemetry.lostVaporTotal,
      };
    };

    const airCooled = setupStillRun(false);
    const condensed = setupStillRun(true);

    expect(condensed.bottledMass).toBeGreaterThan(airCooled.bottledMass * 1.4);
    expect(condensed.lostVapor).toBeLessThan(airCooled.lostVapor * 0.25);
  });

  it('enforces D -> B single-pot ceiling via diverter and unlocks A/S only with refine/age options', () => {
    const runDistill = (useVentCut: boolean) => {
      const engine = new GridBreweryEngine();
      engine.getState().economy.cash = 1000;

      const stove = engine.buyAndPlaceBlock('stove', 1, 1)!;
      const still = engine.buyAndPlaceBlock('still', 1, 0)!;
      const diverter = engine.buyAndPlaceBlock('diverter', 2, 0)!;
      const condenser = engine.buyAndPlaceBlock('condenser', 3, 0)!;

      engine.connectPipe(still.id, diverter.id, 'vapor');
      engine.connectPipe(diverter.id, condenser.id, 'vapor');
      engine.connectPipe(condenser.id, 'bot-1', 'liquid');

      still.node!.liquid = {
        water: 240,
        ethanol: 55,
        methanol: 3.0,
        flavor: 25,
        acidity: 0,
        scorch: 0,
        yeast: 4,
      };

      engine.setStoveHeat(stove.id, 1);

      if (useVentCut) {
        engine.setDiverter(diverter.id, 'vent');
        for (let i = 0; i < 600; i++) {
          engine.stepFixed(FIXED_DT);
          if (still.node!.temperature >= 75 && still.node!.liquid.methanol < 0.4) {
            break;
          }
        }
        engine.setDiverter(diverter.id, 'condenser');
        for (let i = 0; i < 400; i++) {
          engine.stepFixed(FIXED_DT);
          if (still.node!.temperature >= 84.5 || still.node!.liquid.ethanol < 0.2) {
            break;
          }
        }
      } else {
        engine.setDiverter(diverter.id, 'condenser');
        stepGridSeconds(engine, 55);
      }

      engine.setStoveHeat(stove.id, 0);
      return engine.bottleFrom('bot-1', () => 0.2)!;
    };

    const unvented = runDistill(false);
    expect(unvented.name).toBe('공업용 독주');
    expect(unvented.grade).toBe('D');

    const cutSpirit = runDistill(true);
    expect(cutSpirit.name).toBe('수제 증류주');
    expect(cutSpirit.grade).toBe('B');

    // Pure-physics option gating for A and S grades
    const cleanMix = {
      water: 45,
      ethanol: 55,
      methanol: 0.05,
      flavor: 0,
      acidity: 0,
      scorch: 0,
      yeast: 0,
    };
    expect(evaluateSpirit(cleanMix).grade).toBe('B');
    expect(evaluateSpirit(cleanMix, { refined: true }).grade).toBe('A');
    expect(evaluateSpirit(cleanMix, { refined: true, aged: true }).grade).toBe('S');
  });

  it('splits liquid proportionally (1:N by weight) and merges multiple sources (N:1) without splitter blocks', () => {
    // 1:N proportional split (2:1)
    const splitEngine = new GridBreweryEngine();
    splitEngine.getState().economy.cash = 1000;
    const bot2 = splitEngine.buyAndPlaceBlock('bottler', 2, 1)!;
    const p1 = splitEngine.getState().pipes[0]; // ferm-1 -> bot-1
    const p2 = splitEngine.connectPipe('ferm-1', bot2.id, 'liquid')!;
    splitEngine.setPipeWeight(p1.id, 2);
    splitEngine.setPipeWeight(p2.id, 1);

    splitEngine.addIngredients('ferm-1');
    splitEngine.triggerTransfer(p1.id);
    splitEngine.triggerTransfer(p2.id);
    stepGridSeconds(splitEngine, 6);

    const m1 = getTotalLiquidMass(splitEngine.getState().blocks.find((b) => b.id === 'bot-1')!.node!.liquid);
    const m2 = getTotalLiquidMass(bot2.node!.liquid);
    expect(m1).toBeGreaterThan(0);
    expect(m2).toBeGreaterThan(0);
    expect(m1 / m2).toBeCloseTo(2, 1);

    // N:1 merge/blending into one bottler
    const mergeEngine = new GridBreweryEngine();
    mergeEngine.getState().economy.cash = 1000;
    const ferm2 = mergeEngine.buyAndPlaceBlock('fermenter', 1, 1)!;
    const pm1 = mergeEngine.getState().pipes[0]; // ferm-1 -> bot-1
    const pm2 = mergeEngine.connectPipe(ferm2.id, 'bot-1', 'liquid')!;

    mergeEngine.addIngredients('ferm-1');
    mergeEngine.addIngredients(ferm2.id);
    // Make ferm-2 acidic/fermented to verify blended output
    ferm2.node!.liquid.ethanol = 50;
    ferm2.node!.liquid.acidity = 12;

    mergeEngine.triggerTransfer(pm1.id);
    mergeEngine.triggerTransfer(pm2.id);
    stepGridSeconds(mergeEngine, 5);

    const bot = mergeEngine.getState().blocks.find((b) => b.id === 'bot-1')!.node!;
    expect(bot.liquid.flavor).toBeGreaterThan(10); // from ferm-1
    expect(bot.liquid.ethanol).toBeGreaterThan(5); // from ferm-2
    expect(bot.liquid.acidity).toBeGreaterThan(1); // from ferm-2
  });

  it('handles cellar locking, haggle success/failure, VIP premiums, and 5-day rent charge', () => {
    const econ = createInitialEconomy();
    const bGradeResult = evaluateSpirit({
      water: 45,
      ethanol: 55,
      methanol: 0.2,
      flavor: 0,
      acidity: 0,
      scorch: 0,
      yeast: 0,
    });
    expect(bGradeResult.grade).toBe('B');

    const batch = addBatchToCellar(econ, {
      ...bGradeResult,
      volumeMl: 100,
      bottleCount: 2,
    })!;
    expect(toggleBatchLock(econ, batch.id)).toBe(true);

    // Locked batch is protected from regular offers, still eligible for VIP premium
    const offers = generateDailyOffers(econ, () => 0.1);
    expect(offers.every((o) => o.customerKind === 'vip')).toBe(true);
    const vip = offers[0];
    expect(vip.baseOfferTotal).toBeGreaterThanOrEqual(
      Math.round(batch.basePricePerBottle * vip.bottlesWanted * 1.8)
    );

    // Deterministic haggle success
    const haggleWin = haggleOffer(econ, vip.id, 0.2, 0.1);
    expect(haggleWin.ok).toBe(true);
    expect(haggleWin.succeeded).toBe(true);
    expect(haggleWin.newOfferTotal).toBe(Math.round(vip.baseOfferTotal * 1.2));

    // Accept VIP sale
    const cashBefore = econ.cash;
    const sale = acceptOffer(econ, vip.id);
    expect(sale.ok).toBe(true);
    expect(sale.repDelta).toBe(4);
    expect(econ.cash).toBe(cashBefore + haggleWin.newOfferTotal);

    // Deterministic haggle failure -> customer walks away
    const secondBatch = addBatchToCellar(econ, {
      ...bGradeResult,
      volumeMl: 100,
      bottleCount: 2,
    })!;
    const offers2 = generateDailyOffers(econ, () => 0.1);
    const regOffer = offers2.find((o) => o.batchId === secondBatch.id && o.customerKind === 'regular')!;
    const haggleFail = haggleOffer(econ, regOffer.id, 0.25, 0.99);
    expect(haggleFail.ok).toBe(true);
    expect(haggleFail.succeeded).toBe(false);
    expect(regOffer.status).toBe('walked');

    // Rent charge after RENT_INTERVAL_DAYS (5 days)
    const cashBeforeRent = econ.cash;
    const tickRes = advanceEconomyTime(econ, DAY_DURATION_SEC * RENT_INTERVAL_DAYS, 0, () => 0.5);
    expect(tickRes.dayChanged).toBe(true);
    expect(tickRes.rentCharged).toBe(true);
    expect(econ.cash).toBe(cashBeforeRent - WEEKLY_RENT_BASE);
  });
});

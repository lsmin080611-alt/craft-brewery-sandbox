import { calcBottleCount } from '../data/spirits.ts';
import type { BreweryEngine } from '../sim/engine.ts';
import { getTotalLiquidMass } from '../sim/thermodynamics.ts';
import type { DiverterTarget, HeatLevel, SimState } from '../sim/types.ts';

export interface ControlsCallbacks {
  onBottle: (source: 'bottler' | 'fermenter') => void;
  onReset: () => void;
}

export class ControlsUI {
  private topHud: HTMLElement;
  private bottomControls: HTMLElement;
  private engine: BreweryEngine;
  private callbacks: ControlsCallbacks;

  private clockEl!: HTMLElement;
  private pauseBtn!: HTMLButtonElement;
  private speedBtns: Map<1 | 2 | 4, HTMLButtonElement> = new Map();

  private addBtn!: HTMLButtonElement;
  private lidBtn!: HTMLButtonElement;
  private transferBtn!: HTMLButtonElement;
  private heatBtns: Map<HeatLevel, HTMLButtonElement> = new Map();
  private diverterBtns: Map<DiverterTarget, HTMLButtonElement> = new Map();
  private bottleStillBtn!: HTMLButtonElement;
  private bottleFermBtn!: HTMLButtonElement;

  constructor(
    topHud: HTMLElement,
    bottomControls: HTMLElement,
    engine: BreweryEngine,
    callbacks: ControlsCallbacks
  ) {
    this.topHud = topHud;
    this.bottomControls = bottomControls;
    this.engine = engine;
    this.callbacks = callbacks;
    this.renderStatic();
  }

  private renderStatic(): void {
    this.topHud.innerHTML = `
      <div class="hud-brand">
        <span class="hud-title">Craft Brewery Sandbox</span>
        <span class="hud-clock" id="hud-clock">00:00</span>
      </div>
      <div class="hud-actions">
        <button type="button" class="btn btn-sm" id="btn-pause">일시정지</button>
        <div class="seg-group">
          <button type="button" class="btn btn-sm" data-speed="1">1x</button>
          <button type="button" class="btn btn-sm" data-speed="2">2x</button>
          <button type="button" class="btn btn-sm" data-speed="4">4x</button>
        </div>
        <button type="button" class="btn btn-sm btn-danger" id="btn-reset">초기화</button>
      </div>
    `;

    this.bottomControls.innerHTML = `
      <section class="ctrl-group">
        <span class="ctrl-label">발효조</span>
        <div class="ctrl-row">
          <button type="button" class="btn" id="btn-add">원료 투입</button>
          <button type="button" class="btn" id="btn-lid">뚜껑: 닫힘</button>
          <button type="button" class="btn" id="btn-transfer">이송: 닫힘</button>
        </div>
      </section>
      <section class="ctrl-group">
        <span class="ctrl-label">장작 화덕</span>
        <div class="ctrl-row seg-group">
          <button type="button" class="btn" data-heat="0">꺼짐</button>
          <button type="button" class="btn" data-heat="1">약불</button>
          <button type="button" class="btn" data-heat="2">강불</button>
        </div>
      </section>
      <section class="ctrl-group">
        <span class="ctrl-label">분기 밸브</span>
        <div class="ctrl-row seg-group">
          <button type="button" class="btn" data-diverter="vent">환풍구</button>
          <button type="button" class="btn" data-diverter="condenser">냉각 코일</button>
        </div>
      </section>
      <section class="ctrl-group">
        <span class="ctrl-label">병입구</span>
        <div class="ctrl-row">
          <button type="button" class="btn btn-primary" id="btn-bottle-still">증류액 병입</button>
          <button type="button" class="btn" id="btn-bottle-ferm">발효조 병입</button>
        </div>
      </section>
    `;

    this.clockEl = this.topHud.querySelector('#hud-clock')!;
    this.pauseBtn = this.topHud.querySelector('#btn-pause')!;
    this.pauseBtn.addEventListener('click', () => {
      const s = this.engine.getState();
      this.engine.setPaused(!s.paused);
    });

    this.topHud.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((btn) => {
      const spd = Number(btn.dataset.speed) as 1 | 2 | 4;
      this.speedBtns.set(spd, btn);
      btn.addEventListener('click', () => this.engine.setSpeed(spd));
    });

    this.topHud.querySelector('#btn-reset')?.addEventListener('click', () => {
      this.callbacks.onReset();
    });

    this.addBtn = this.bottomControls.querySelector('#btn-add')!;
    this.lidBtn = this.bottomControls.querySelector('#btn-lid')!;
    this.transferBtn = this.bottomControls.querySelector('#btn-transfer')!;
    this.bottleStillBtn = this.bottomControls.querySelector('#btn-bottle-still')!;
    this.bottleFermBtn = this.bottomControls.querySelector('#btn-bottle-ferm')!;

    this.addBtn.addEventListener('click', () => this.engine.addIngredients());
    this.lidBtn.addEventListener('click', () => this.engine.toggleLid());
    this.transferBtn.addEventListener('click', () => this.engine.toggleTransferValve());

    this.bottomControls.querySelectorAll<HTMLButtonElement>('[data-heat]').forEach((btn) => {
      const level = Number(btn.dataset.heat) as HeatLevel;
      this.heatBtns.set(level, btn);
      btn.addEventListener('click', () => this.engine.setHeatLevel(level));
    });

    this.bottomControls.querySelectorAll<HTMLButtonElement>('[data-diverter]').forEach((btn) => {
      const target = btn.dataset.diverter as DiverterTarget;
      this.diverterBtns.set(target, btn);
      btn.addEventListener('click', () => this.engine.setDiverter(target));
    });

    this.bottleStillBtn.addEventListener('click', () => this.callbacks.onBottle('bottler'));
    this.bottleFermBtn.addEventListener('click', () => this.callbacks.onBottle('fermenter'));
  }

  sync(state: SimState): void {
    const mins = Math.floor(state.timeSec / 60);
    const secs = Math.floor(state.timeSec % 60);
    this.clockEl.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

    this.pauseBtn.textContent = state.paused ? '재생' : '일시정지';
    this.pauseBtn.classList.toggle('is-active', state.paused);

    this.speedBtns.forEach((btn, spd) => {
      btn.classList.toggle('is-active', state.speed === spd);
    });

    const ferm = state.nodes.fermenter;
    const fermMass = getTotalLiquidMass(ferm.liquid);
    this.addBtn.disabled = fermMass + 420 > ferm.capacity;

    this.lidBtn.textContent = ferm.lidOpen ? '뚜껑: 열림' : '뚜껑: 닫힘';
    this.lidBtn.classList.toggle('is-warn', Boolean(ferm.lidOpen));

    this.transferBtn.textContent = state.fermenterToStillValve ? '이송: 열림' : '이송: 닫힘';
    this.transferBtn.classList.toggle('is-active', state.fermenterToStillValve);

    const heatLevel = state.nodes.still.heatLevel ?? 0;
    this.heatBtns.forEach((btn, lvl) => {
      btn.classList.toggle('is-active', heatLevel === lvl);
      btn.classList.toggle('is-danger', lvl === 2 && heatLevel === 2);
    });

    this.diverterBtns.forEach((btn, target) => {
      btn.classList.toggle('is-active', state.diverter === target);
    });

    const bottlerMass = getTotalLiquidMass(state.nodes.bottler.liquid);
    const stillBottles = calcBottleCount(bottlerMass);
    const fermBottles = calcBottleCount(fermMass);

    this.bottleStillBtn.disabled = bottlerMass < 5;
    this.bottleStillBtn.textContent =
      bottlerMass >= 5
        ? `증류액 병입 (${stillBottles > 0 ? `${stillBottles}병` : `${Math.round(bottlerMass)}mL`})`
        : '증류액 병입';

    this.bottleFermBtn.disabled = fermMass < 5;
    this.bottleFermBtn.textContent =
      fermMass >= 5
        ? `발효조 병입 (${fermBottles > 0 ? `${fermBottles}병` : `${Math.round(fermMass)}mL`})`
        : '발효조 병입';
  }
}

import { calcBottleCount } from '../data/spirits.ts';
import { getGuideMessage, type GuideActionHint, type GuideTone } from '../render/stageHud.ts';
import type { BreweryEngine } from '../sim/engine.ts';
import { getTotalLiquidMass } from '../sim/thermodynamics.ts';
import type { DiverterTarget, HeatLevel, SimState } from '../sim/types.ts';

export interface ControlsCallbacks {
  onBottle: (source: 'bottler' | 'fermenter') => void;
  onReset: () => void;
}

const SVG_PAUSE =
  '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>';
const SVG_PLAY =
  '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><polygon points="6,4 20,12 6,20"/></svg>';
const SVG_RESET =
  '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>';
const SVG_PLUS =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
const SVG_LID =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11h16M9 11V8a3 3 0 0 1 6 0v3M6 11v7a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-7"/></svg>';
const SVG_VALVE =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="7"/><path d="M12 5v14M5 12h14"/></svg>';
const SVG_VENT =
  '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>';
const SVG_COIL =
  '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v18M4.5 7.5l15 9M19.5 7.5l-15 9"/></svg>';
const SVG_BOTTLE =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 3h4v3l3 4v9a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-9l3-4V3z"/></svg>';
const SVG_JAR =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="6" width="12" height="15" rx="2"/><path d="M8 3h8v3H8z"/></svg>';

export class ControlsUI {
  private topHud: HTMLElement;
  private bottomControls: HTMLElement;
  private engine: BreweryEngine;
  private callbacks: ControlsCallbacks;

  private clockEl!: HTMLElement;
  private guidePillEl!: HTMLElement;
  private guideTextEl!: HTMLElement;
  private pauseBtn!: HTMLButtonElement;
  private speedBtns: Map<1 | 2 | 4, HTMLButtonElement> = new Map();

  private addBtn!: HTMLButtonElement;
  private lidBtn!: HTMLButtonElement;
  private transferBtn!: HTMLButtonElement;
  private heatBtns: Map<HeatLevel, HTMLButtonElement> = new Map();
  private diverterBtns: Map<DiverterTarget, HTMLButtonElement> = new Map();
  private bottleStillBtn!: HTMLButtonElement;
  private bottleStillBadge!: HTMLElement;
  private bottleFermBtn!: HTMLButtonElement;
  private bottleFermBadge!: HTMLElement;

  // Cached sync values to avoid 60fps DOM churn
  private lastClock = '';
  private lastPaused: boolean | null = null;
  private lastSpeed: 1 | 2 | 4 | null = null;
  private lastGuideText = '';
  private lastGuideTone: GuideTone | '' = '';
  private lastHint: GuideActionHint | 'unset' = 'unset';
  private lastAddDisabled: boolean | null = null;
  private lastLidOpen: boolean | null = null;
  private lastTransfer: boolean | null = null;
  private lastHeat: HeatLevel | null = null;
  private lastDiverter: DiverterTarget | null = null;
  private lastStillDisabled: boolean | null = null;
  private lastStillBadge = '__init__';
  private lastFermDisabled: boolean | null = null;
  private lastFermBadge = '__init__';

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
      <div class="hud-pill hud-clock-pill">
        <span class="brand-dot" aria-hidden="true"></span>
        <span class="hud-clock" id="hud-clock">00:00</span>
      </div>
      <div class="hud-pill hud-guide" id="hud-guide" data-tone="info" role="status" aria-live="polite">
        <span class="guide-dot" aria-hidden="true"></span>
        <span class="guide-text" id="hud-guide-text"></span>
      </div>
      <div class="hud-pill hud-actions">
        <button type="button" class="btn btn-icon" id="btn-pause" aria-label="일시정지/재생" title="일시정지/재생">${SVG_PAUSE}</button>
        <div class="seg-track seg-speed" role="group" aria-label="배속">
          <button type="button" class="seg-btn" data-speed="1">1x</button>
          <button type="button" class="seg-btn" data-speed="2">2x</button>
          <button type="button" class="seg-btn" data-speed="4">4x</button>
        </div>
        <span class="pill-divider" aria-hidden="true"></span>
        <button type="button" class="btn btn-icon btn-danger-ghost" id="btn-reset" aria-label="초기화" title="초기화">${SVG_RESET}</button>
      </div>
    `;

    this.bottomControls.innerHTML = `
      <div class="control-dock">
        <section class="dock-pod">
          <span class="pod-label">발효조</span>
          <div class="pod-row">
            <button type="button" class="btn dock-btn" id="btn-add">${SVG_PLUS}<span>원료</span></button>
            <button type="button" class="btn dock-btn" id="btn-lid">${SVG_LID}<span>뚜껑</span><span class="status-dot" aria-hidden="true"></span></button>
            <button type="button" class="btn dock-btn" id="btn-transfer">${SVG_VALVE}<span>이송</span><span class="status-dot" aria-hidden="true"></span></button>
          </div>
        </section>
        <span class="dock-divider" aria-hidden="true"></span>
        <section class="dock-pod">
          <span class="pod-label">화덕</span>
          <div class="seg-track dock-seg" role="group" aria-label="화덕 화력">
            <button type="button" class="seg-btn" data-heat="0">꺼짐</button>
            <button type="button" class="seg-btn" data-heat="1">약불</button>
            <button type="button" class="seg-btn" data-heat="2">강불</button>
          </div>
        </section>
        <span class="dock-divider" aria-hidden="true"></span>
        <section class="dock-pod">
          <span class="pod-label">분기</span>
          <div class="seg-track dock-seg" role="group" aria-label="증기 분기">
            <button type="button" class="seg-btn" data-diverter="vent">${SVG_VENT}<span>환풍</span></button>
            <button type="button" class="seg-btn" data-diverter="condenser">${SVG_COIL}<span>코일</span></button>
          </div>
        </section>
        <span class="dock-divider" aria-hidden="true"></span>
        <section class="dock-pod">
          <span class="pod-label">병입</span>
          <div class="pod-row">
            <button type="button" class="btn dock-btn btn-primary" id="btn-bottle-still">
              ${SVG_BOTTLE}<span>증류</span><span class="btn-badge hidden" id="badge-still"></span>
            </button>
            <button type="button" class="btn dock-btn" id="btn-bottle-ferm">
              ${SVG_JAR}<span>발효</span><span class="btn-badge hidden" id="badge-ferm"></span>
            </button>
          </div>
        </section>
      </div>
    `;

    this.clockEl = this.topHud.querySelector('#hud-clock')!;
    this.guidePillEl = this.topHud.querySelector('#hud-guide')!;
    this.guideTextEl = this.topHud.querySelector('#hud-guide-text')!;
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
    this.bottleStillBadge = this.bottomControls.querySelector('#badge-still')!;
    this.bottleFermBtn = this.bottomControls.querySelector('#btn-bottle-ferm')!;
    this.bottleFermBadge = this.bottomControls.querySelector('#badge-ferm')!;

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
    const clockStr = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    if (clockStr !== this.lastClock) {
      this.lastClock = clockStr;
      this.clockEl.textContent = clockStr;
    }

    if (state.paused !== this.lastPaused) {
      this.lastPaused = state.paused;
      this.pauseBtn.innerHTML = state.paused ? SVG_PLAY : SVG_PAUSE;
      this.pauseBtn.classList.toggle('is-active', state.paused);
    }

    if (state.speed !== this.lastSpeed) {
      this.lastSpeed = state.speed;
      this.speedBtns.forEach((btn, spd) => {
        btn.classList.toggle('is-active', state.speed === spd);
      });
    }

    const guide = getGuideMessage(state);
    if (guide.text !== this.lastGuideText) {
      this.lastGuideText = guide.text;
      this.guideTextEl.textContent = guide.text;
    }
    if (guide.tone !== this.lastGuideTone) {
      this.lastGuideTone = guide.tone;
      this.guidePillEl.dataset.tone = guide.tone;
    }

    const ferm = state.nodes.fermenter;
    const fermMass = getTotalLiquidMass(ferm.liquid);
    const addDisabled = fermMass + 420 > ferm.capacity;
    if (addDisabled !== this.lastAddDisabled) {
      this.lastAddDisabled = addDisabled;
      this.addBtn.disabled = addDisabled;
    }

    const lidOpen = Boolean(ferm.lidOpen);
    if (lidOpen !== this.lastLidOpen) {
      this.lastLidOpen = lidOpen;
      this.lidBtn.classList.toggle('is-warn', lidOpen);
      this.lidBtn.setAttribute('aria-pressed', String(lidOpen));
      this.lidBtn.title = lidOpen ? '뚜껑 열림 (산화 중)' : '뚜껑 닫힘 (발효)';
    }

    const transferOpen = Boolean(state.fermenterToStillValve);
    if (transferOpen !== this.lastTransfer) {
      this.lastTransfer = transferOpen;
      this.transferBtn.classList.toggle('is-active', transferOpen);
      this.transferBtn.setAttribute('aria-pressed', String(transferOpen));
    }

    const heatLevel = state.nodes.still.heatLevel ?? 0;
    if (heatLevel !== this.lastHeat) {
      this.lastHeat = heatLevel;
      this.heatBtns.forEach((btn, lvl) => {
        btn.classList.toggle('is-active', heatLevel === lvl);
        btn.classList.toggle('is-warm', lvl === 1 && heatLevel === 1);
        btn.classList.toggle('is-danger', lvl === 2 && heatLevel === 2);
      });
    }

    if (state.diverter !== this.lastDiverter) {
      this.lastDiverter = state.diverter;
      this.diverterBtns.forEach((btn, target) => {
        btn.classList.toggle('is-active', state.diverter === target);
      });
    }

    const bottlerMass = getTotalLiquidMass(state.nodes.bottler.liquid);
    const stillDisabled = bottlerMass < 5;
    const stillBottles = calcBottleCount(bottlerMass);
    const stillBadge = stillDisabled
      ? ''
      : stillBottles > 0
        ? `${stillBottles}병`
        : `${Math.round(bottlerMass)}mL`;

    if (stillDisabled !== this.lastStillDisabled) {
      this.lastStillDisabled = stillDisabled;
      this.bottleStillBtn.disabled = stillDisabled;
    }
    if (stillBadge !== this.lastStillBadge) {
      this.lastStillBadge = stillBadge;
      this.bottleStillBadge.textContent = stillBadge;
      this.bottleStillBadge.classList.toggle('hidden', stillBadge.length === 0);
    }

    const fermDisabled = fermMass < 5;
    const fermBottles = calcBottleCount(fermMass);
    const fermBadge = fermDisabled
      ? ''
      : fermBottles > 0
        ? `${fermBottles}병`
        : `${Math.round(fermMass)}mL`;

    if (fermDisabled !== this.lastFermDisabled) {
      this.lastFermDisabled = fermDisabled;
      this.bottleFermBtn.disabled = fermDisabled;
    }
    if (fermBadge !== this.lastFermBadge) {
      this.lastFermBadge = fermBadge;
      this.bottleFermBadge.textContent = fermBadge;
      this.bottleFermBadge.classList.toggle('hidden', fermBadge.length === 0);
    }

    if (guide.hint !== this.lastHint) {
      this.lastHint = guide.hint;
      this.addBtn.classList.toggle('is-hint', guide.hint === 'add' && !addDisabled);
      this.transferBtn.classList.toggle('is-hint', guide.hint === 'transfer');
      this.heatBtns.get(0)?.classList.toggle('is-hint', guide.hint === 'heat-off');
      this.heatBtns.get(1)?.classList.toggle('is-hint', guide.hint === 'heat');
      this.heatBtns.get(2)?.classList.toggle('is-hint', guide.hint === 'heat');
      this.diverterBtns.get('vent')?.classList.toggle('is-hint', guide.hint === 'vent');
      this.diverterBtns.get('condenser')?.classList.toggle('is-hint', guide.hint === 'condenser');
      this.bottleStillBtn.classList.toggle(
        'is-hint',
        guide.hint === 'bottle-still' && !stillDisabled
      );
      this.bottleFermBtn.classList.toggle(
        'is-hint',
        guide.hint === 'bottle-ferm' && !fermDisabled
      );
    }
  }
}

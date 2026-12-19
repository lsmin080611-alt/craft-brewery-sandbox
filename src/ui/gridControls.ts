import {
  BLOCK_CATALOG,
  FLOOR_EXPAND_6X2_COST,
  INGREDIENT_BATCH_COST,
  type BlockKind,
} from '../data/catalog.ts';
import { calcBottleCount } from '../data/spirits.ts';
import type { GridMode } from '../render/gridRenderer.ts';
import type { CellarBatch, CustomerOffer } from '../sim/economy.ts';
import type { GridBreweryEngine, GridSimState } from '../sim/gridEngine.ts';
import { getTotalLiquidMass } from '../sim/thermodynamics.ts';
import type { HeatLevel } from '../sim/types.ts';

export interface GridUIState {
  mode: GridMode;
  selectedBlockId: string | null;
  selectedPipeId: string | null;
  pendingBuildKind: BlockKind | null;
  movingBlockId: string | null;
  removingMode: boolean;
  pipeSourceId: string | null;
  showEnvOverlay: boolean;
  drawerOpen: boolean;
}

export interface GridControlsCallbacks {
  onBottle: (blockId: string) => void;
  onReset: () => void;
  onStateChange: () => void;
}

const SVG_PAUSE =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>';
const SVG_PLAY =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><polygon points="6,4 20,12 6,20"/></svg>';
const SVG_RESET =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>';
const SVG_THERM =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 14.76V3.5a2.5 2.5 0 0 0-5 0v11.26a4.5 4.5 0 1 0 5 0z"/></svg>';

const SHOP_ORDER: BlockKind[] = [
  'stove',
  'still',
  'condenser',
  'diverter',
  'fermenter',
  'insulator',
  'fan',
  'icebox',
  'bottler',
];

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function customerBadge(kind: CustomerOffer['customerKind']): { label: string; cls: string } {
  switch (kind) {
    case 'vip':
      return { label: '★ VIP', cls: 'cust-vip' };
    case 'chef':
      return { label: '셰프', cls: 'cust-chef' };
    case 'shady':
      return { label: '밀거래', cls: 'cust-shady' };
    default:
      return { label: '단골', cls: 'cust-regular' };
  }
}

export class GridControlsUI {
  private topHud: HTMLElement;
  private bottomControls: HTMLElement;
  private drawerRoot: HTMLElement;
  private engine: GridBreweryEngine;
  private ui: GridUIState;
  private callbacks: GridControlsCallbacks;

  private statDayEl!: HTMLElement;
  private statCashEl!: HTMLElement;
  private statRentEl!: HTMLElement;
  private statRepEl!: HTMLElement;
  private guidePillEl!: HTMLElement;
  private guideTextEl!: HTMLElement;
  private envToggleBtn!: HTMLButtonElement;
  private pauseBtn!: HTMLButtonElement;
  private speedBtns: Map<1 | 2 | 4, HTMLButtonElement> = new Map();

  private subBarEl!: HTMLElement;
  private modeBtns: Map<GridMode, HTMLButtonElement> = new Map();
  private cellarBtn!: HTMLButtonElement;
  private cellarBadgeEl!: HTMLElement;

  private editingBatchId: string | null = null;
  private toastText = '';
  private toastTone: 'info' | 'ok' | 'bad' = 'info';

  // Signatures to eliminate 60fps DOM churn
  private lastStatsSig = '';
  private lastGuideSig = '';
  private lastTopBtnsSig = '';
  private lastDockSig = '';
  private lastSubBarSig = '';
  private lastDrawerSig = '';
  private wasBankrupt = false;
  private keydownHandler: ((e: KeyboardEvent) => void) | null = null;

  constructor(
    topHud: HTMLElement,
    bottomControls: HTMLElement,
    drawerRoot: HTMLElement,
    engine: GridBreweryEngine,
    ui: GridUIState,
    callbacks: GridControlsCallbacks
  ) {
    this.topHud = topHud;
    this.bottomControls = bottomControls;
    this.drawerRoot = drawerRoot;
    this.engine = engine;
    this.ui = ui;
    this.callbacks = callbacks;
    this.renderStatic();
  }

  private renderStatic(): void {
    this.topHud.innerHTML = `
      <div class="hud-pill hud-stats" aria-label="경영 지표">
        <span class="stat-item stat-day" id="stat-day">Day 1</span>
        <span class="stat-sep"></span>
        <span class="stat-item stat-cash" id="stat-cash">120G</span>
        <span class="stat-sep"></span>
        <span class="stat-item stat-rent" id="stat-rent">D-5</span>
        <span class="stat-sep hide-narrow"></span>
        <span class="stat-item stat-rep hide-narrow" id="stat-rep">★10</span>
      </div>
      <div class="hud-pill hud-guide" id="hud-guide" data-tone="info" role="status" aria-live="polite">
        <span class="guide-dot" aria-hidden="true"></span>
        <span class="guide-text" id="hud-guide-text"></span>
      </div>
      <div class="hud-pill hud-actions">
        <button type="button" class="btn btn-icon" id="btn-env-toggle" aria-label="열/독가스 보기" title="열/독가스 보기">${SVG_THERM}</button>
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
      <div class="sub-bar hidden" id="sub-bar"></div>
      <div class="control-dock grid-dock">
        <button type="button" class="btn dock-mode-btn" data-mode="operate">운전</button>
        <button type="button" class="btn dock-mode-btn" data-mode="build">배치·상점</button>
        <button type="button" class="btn dock-mode-btn" data-mode="pipe">배관</button>
        <span class="dock-divider-sm" aria-hidden="true"></span>
        <button type="button" class="btn dock-mode-btn btn-primary" id="btn-open-cellar">
          <span>저장고·판매</span>
          <span class="btn-badge hidden" id="cellar-badge">0</span>
        </button>
      </div>
    `;

    this.statDayEl = this.topHud.querySelector('#stat-day')!;
    this.statCashEl = this.topHud.querySelector('#stat-cash')!;
    this.statRentEl = this.topHud.querySelector('#stat-rent')!;
    this.statRepEl = this.topHud.querySelector('#stat-rep')!;
    this.guidePillEl = this.topHud.querySelector('#hud-guide')!;
    this.guideTextEl = this.topHud.querySelector('#hud-guide-text')!;
    this.envToggleBtn = this.topHud.querySelector('#btn-env-toggle')!;
    this.pauseBtn = this.topHud.querySelector('#btn-pause')!;
    this.subBarEl = this.bottomControls.querySelector('#sub-bar')!;
    this.cellarBtn = this.bottomControls.querySelector('#btn-open-cellar')!;
    this.cellarBadgeEl = this.bottomControls.querySelector('#cellar-badge')!;

    this.envToggleBtn.addEventListener('click', () => {
      this.ui.showEnvOverlay = !this.ui.showEnvOverlay;
      this.callbacks.onStateChange();
    });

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
      this.ui.drawerOpen = false;
      this.editingBatchId = null;
      this.toastText = '';
      this.callbacks.onReset();
    });

    this.bottomControls.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((btn) => {
      const mode = btn.dataset.mode as GridMode;
      this.modeBtns.set(mode, btn);
      btn.addEventListener('click', () => {
        this.ui.mode = mode;
        this.ui.drawerOpen = false;
        this.ui.pendingBuildKind = null;
        this.ui.movingBlockId = null;
        this.ui.removingMode = false;
        this.ui.pipeSourceId = null;
        if (mode !== 'operate') {
          this.ui.selectedBlockId = null;
        }
        if (mode === 'build') {
          this.ui.selectedPipeId = null;
        }
        this.callbacks.onStateChange();
      });
    });

    this.cellarBtn.addEventListener('click', () => {
      this.ui.drawerOpen = !this.ui.drawerOpen;
      if (this.ui.drawerOpen) {
        this.toastText = '';
      }
      this.syncDrawerVisibility();
      this.callbacks.onStateChange();
    });

    // Backdrop click on drawer
    this.drawerRoot.addEventListener('click', (e) => {
      if (e.target === this.drawerRoot && !this.engine.getState().economy.bankrupt) {
        this.ui.drawerOpen = false;
        this.editingBatchId = null;
        this.syncDrawerVisibility();
        this.callbacks.onStateChange();
      }
    });

    this.keydownHandler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && this.ui.drawerOpen && !this.engine.getState().economy.bankrupt) {
        this.ui.drawerOpen = false;
        this.editingBatchId = null;
        this.syncDrawerVisibility();
        this.callbacks.onStateChange();
      }
    };
    window.addEventListener('keydown', this.keydownHandler);
  }

  private syncDrawerVisibility(): void {
    const show = this.ui.drawerOpen || this.engine.getState().economy.bankrupt;
    this.drawerRoot.classList.toggle('hidden', !show);
    this.drawerRoot.setAttribute('aria-hidden', String(!show));
  }

  private getGuide(state: GridSimState): { text: string; tone: 'info' | 'action' | 'warn' | 'danger' | 'success' } {
    if (state.economy.bankrupt) {
      return { text: '파산! 임대료를 지불하지 못했습니다', tone: 'danger' };
    }
    if (this.ui.mode === 'build') {
      if (this.ui.removingMode) return { text: '철거할 설비를 탭하세요 (50% 환급)', tone: 'danger' };
      if (this.ui.movingBlockId) return { text: '이동할 빈 칸을 탭하세요', tone: 'action' };
      if (this.ui.pendingBuildKind) {
        const spec = BLOCK_CATALOG[this.ui.pendingBuildKind];
        return { text: `${spec.name} 설치: 빈 칸을 탭하세요`, tone: 'action' };
      }
      return { text: '상점에서 부품을 골라 배치하세요', tone: 'info' };
    }
    if (this.ui.mode === 'pipe') {
      if (this.ui.pipeSourceId) {
        return { text: '연결할 대상 설비를 탭하세요 (증기/액체 자동)', tone: 'action' };
      }
      if (this.ui.selectedPipeId) {
        return { text: '파이프 ON/OFF · 분배 비율 조절 가능', tone: 'info' };
      }
      return { text: '출력 설비 → 입력 설비를 순서대로 탭', tone: 'info' };
    }

    const openOffers = state.economy.offers.filter((o) => o.status === 'open').length;
    if (openOffers > 0) {
      return { text: `손님 ${openOffers}명 대기! 저장고·판매를 열어 거래하세요`, tone: 'success' };
    }

    const ferm = state.blocks.find((b) => b.kind === 'fermenter' && b.node);
    const bot = state.blocks.find((b) => b.kind === 'bottler' && b.node);
    const botMass = bot?.node ? getTotalLiquidMass(bot.node.liquid) : 0;
    const fermMass = ferm?.node ? getTotalLiquidMass(ferm.node.liquid) : 0;

    if (botMass >= 5) {
      return { text: '병입구에 액체 도착! 탭해서 저장고에 병입하세요', tone: 'success' };
    }

    const stillOver = state.blocks.find(
      (b) => b.kind === 'still' && b.node && b.node.temperature > 85 && getTotalLiquidMass(b.node.liquid) >= 5
    );
    if (stillOver) {
      return { text: '위험! 증류기 85°C 초과 — 화덕 화력을 줄이세요', tone: 'danger' };
    }

    if (ferm && fermMass < 1 && state.economy.cellar.length === 0) {
      return { text: `발효조를 탭해 원료를 투입하세요 (${INGREDIENT_BATCH_COST}G)`, tone: 'info' };
    }

    if (ferm && fermMass >= 5) {
      if (ferm.node!.lidOpen) {
        return { text: '뚜껑 열림: 식초 산화 중 (완료 후 병입)', tone: 'warn' };
      }
      if (ferm.node!.liquid.ethanol >= 25) {
        return { text: '발효 완료! 이송하거나 바로 발효 병입하세요', tone: 'action' };
      }
      return { text: '발효 진행 중... 완료 후 이송 또는 병입', tone: 'info' };
    }

    return { text: '설비를 탭해 조작 · 배치·상점으로 공장 확장', tone: 'info' };
  }

  private renderSubBar(state: GridSimState): void {
    const selBlk = this.ui.selectedBlockId
      ? state.blocks.find((b) => b.id === this.ui.selectedBlockId)
      : undefined;
    const selPipe = this.ui.selectedPipeId
      ? state.pipes.find((p) => p.id === this.ui.selectedPipeId)
      : undefined;

    if (this.ui.mode === 'build') {
      const itemsHtml = SHOP_ORDER.map((kind) => {
        const spec = BLOCK_CATALOG[kind];
        const affordable = state.economy.cash >= spec.cost;
        const active = this.ui.pendingBuildKind === kind;
        return `<button type="button" class="btn sub-btn shop-item ${active ? 'is-active' : ''}" data-buy="${kind}" ${affordable || active ? '' : 'disabled'} title="${escapeHtml(spec.description)}">${spec.name} <span class="price-tag">${spec.cost}G</span></button>`;
      }).join('');

      const expandHtml =
        state.cols === 4
          ? `<button type="button" class="btn sub-btn btn-expand" id="btn-expand-floor" ${state.economy.cash >= FLOOR_EXPAND_6X2_COST ? '' : 'disabled'}>6×2 확장 <span class="price-tag">${FLOOR_EXPAND_6X2_COST}G</span></button>`
          : '';

      this.subBarEl.innerHTML = `
        <div class="sub-shop-wrap">
          <div class="sub-scroll">
            ${itemsHtml}
          </div>
          <span class="sub-sep"></span>
          <div class="sub-tools">
            ${expandHtml}
            <button type="button" class="btn sub-btn ${this.ui.movingBlockId !== null ? 'is-active' : ''}" id="btn-move-mode">이동</button>
            <button type="button" class="btn sub-btn ${this.ui.removingMode ? 'is-danger-btn' : ''}" id="btn-remove-mode">철거</button>
          </div>
        </div>
      `;
      this.subBarEl.classList.remove('hidden');

      this.subBarEl.querySelectorAll<HTMLButtonElement>('[data-buy]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const kind = btn.dataset.buy as BlockKind;
          this.ui.pendingBuildKind = this.ui.pendingBuildKind === kind ? null : kind;
          this.ui.movingBlockId = null;
          this.ui.removingMode = false;
          this.callbacks.onStateChange();
        });
      });

      this.subBarEl.querySelector('#btn-expand-floor')?.addEventListener('click', () => {
        if (this.engine.expandFloorTo6x2()) {
          this.callbacks.onStateChange();
        }
      });

      this.subBarEl.querySelector('#btn-move-mode')?.addEventListener('click', () => {
        this.ui.pendingBuildKind = null;
        this.ui.removingMode = false;
        this.ui.movingBlockId = this.ui.movingBlockId !== null ? null : '';
        this.callbacks.onStateChange();
      });

      this.subBarEl.querySelector('#btn-remove-mode')?.addEventListener('click', () => {
        this.ui.pendingBuildKind = null;
        this.ui.movingBlockId = null;
        this.ui.removingMode = !this.ui.removingMode;
        this.callbacks.onStateChange();
      });
      return;
    }

    if (selPipe) {
      this.subBarEl.innerHTML = `
        <div class="sub-inline">
          <span class="sub-title">${selPipe.medium === 'vapor' ? '증기 파이프' : '액체 파이프'}</span>
          <button type="button" class="btn sub-btn ${selPipe.enabled ? 'is-active' : ''}" id="btn-pipe-toggle">${selPipe.enabled ? '흐름 ON' : '흐름 OFF'}</button>
          <div class="seg-track dock-seg">
            <button type="button" class="seg-btn ${selPipe.weight === 1 ? 'is-active' : ''}" data-pw="1">1x</button>
            <button type="button" class="seg-btn ${selPipe.weight === 2 ? 'is-active' : ''}" data-pw="2">2x</button>
            <button type="button" class="seg-btn ${selPipe.weight === 3 ? 'is-active' : ''}" data-pw="3">3x</button>
          </div>
          <button type="button" class="btn sub-btn btn-danger-btn" id="btn-pipe-del">연결 해제</button>
        </div>
      `;
      this.subBarEl.classList.remove('hidden');

      this.subBarEl.querySelector('#btn-pipe-toggle')?.addEventListener('click', () => {
        this.engine.togglePipe(selPipe.id);
        this.callbacks.onStateChange();
      });
      this.subBarEl.querySelectorAll<HTMLButtonElement>('[data-pw]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.engine.setPipeWeight(selPipe.id, Number(btn.dataset.pw));
          this.callbacks.onStateChange();
        });
      });
      this.subBarEl.querySelector('#btn-pipe-del')?.addEventListener('click', () => {
        this.engine.disconnectPipe(selPipe.id);
        this.ui.selectedPipeId = null;
        this.callbacks.onStateChange();
      });
      return;
    }

    if (this.ui.mode === 'operate' && selBlk) {
      if (selBlk.kind === 'fermenter' && selBlk.node) {
        const mass = getTotalLiquidMass(selBlk.node.liquid);
        const canAdd = mass + 420 <= selBlk.node.capacity && state.economy.cash >= INGREDIENT_BATCH_COST;
        const outPipe = state.pipes.find((p) => p.fromId === selBlk.id && p.medium === 'liquid');
        const bottles = calcBottleCount(mass);

        this.subBarEl.innerHTML = `
          <div class="sub-inline">
            <span class="sub-title">발효조</span>
            <button type="button" class="btn sub-btn btn-primary" id="btn-ctx-add" ${canAdd ? '' : 'disabled'}>+ 원료 ${INGREDIENT_BATCH_COST}G</button>
            <button type="button" class="btn sub-btn ${selBlk.node.lidOpen ? 'is-warn' : ''}" id="btn-ctx-lid">${selBlk.node.lidOpen ? '뚜껑 열림' : '뚜껑 닫힘'}</button>
            ${outPipe ? `<button type="button" class="btn sub-btn ${outPipe.enabled ? 'is-active' : ''}" id="btn-ctx-xfer" ${mass >= 1 ? '' : 'disabled'}>${outPipe.enabled ? '이송 중…' : '이송 ▶'}</button>` : ''}
            <button type="button" class="btn sub-btn" id="btn-ctx-bf" ${mass >= 5 ? '' : 'disabled'}>발효 병입${mass >= 5 ? ` (${Math.max(1, bottles)}병)` : ''}</button>
          </div>
        `;
        this.subBarEl.classList.remove('hidden');

        this.subBarEl.querySelector('#btn-ctx-add')?.addEventListener('click', () => {
          this.engine.addIngredients(selBlk.id);
          this.callbacks.onStateChange();
        });
        this.subBarEl.querySelector('#btn-ctx-lid')?.addEventListener('click', () => {
          this.engine.toggleLid(selBlk.id);
          this.callbacks.onStateChange();
        });
        this.subBarEl.querySelector('#btn-ctx-xfer')?.addEventListener('click', () => {
          if (outPipe) {
            if (outPipe.enabled) this.engine.togglePipe(outPipe.id);
            else this.engine.triggerTransfer(outPipe.id);
            this.callbacks.onStateChange();
          }
        });
        this.subBarEl.querySelector('#btn-ctx-bf')?.addEventListener('click', () => {
          this.callbacks.onBottle(selBlk.id);
        });
        return;
      }

      if (selBlk.kind === 'stove') {
        const heat = selBlk.heatLevel ?? 0;
        this.subBarEl.innerHTML = `
          <div class="sub-inline">
            <span class="sub-title">장작 화덕</span>
            <div class="seg-track dock-seg">
              <button type="button" class="seg-btn ${heat === 0 ? 'is-active' : ''}" data-hl="0">꺼짐</button>
              <button type="button" class="seg-btn ${heat === 1 ? 'is-active is-warm' : ''}" data-hl="1">약불</button>
              <button type="button" class="seg-btn ${heat === 2 ? 'is-active is-danger' : ''}" data-hl="2">강불</button>
            </div>
          </div>
        `;
        this.subBarEl.classList.remove('hidden');
        this.subBarEl.querySelectorAll<HTMLButtonElement>('[data-hl]').forEach((btn) => {
          btn.addEventListener('click', () => {
            this.engine.setStoveHeat(selBlk.id, Number(btn.dataset.hl) as HeatLevel);
            this.callbacks.onStateChange();
          });
        });
        return;
      }

      if (selBlk.kind === 'diverter') {
        const target = selBlk.diverterTarget ?? 'vent';
        this.subBarEl.innerHTML = `
          <div class="sub-inline">
            <span class="sub-title">분기 밸브</span>
            <div class="seg-track dock-seg">
              <button type="button" class="seg-btn ${target === 'vent' ? 'is-active' : ''}" data-dv="vent">↑ 환풍 배출</button>
              <button type="button" class="seg-btn ${target === 'condenser' ? 'is-active' : ''}" data-dv="condenser">→ 냉각 코일</button>
            </div>
          </div>
        `;
        this.subBarEl.classList.remove('hidden');
        this.subBarEl.querySelectorAll<HTMLButtonElement>('[data-dv]').forEach((btn) => {
          btn.addEventListener('click', () => {
            this.engine.setDiverter(selBlk.id, btn.dataset.dv as 'vent' | 'condenser');
            this.callbacks.onStateChange();
          });
        });
        return;
      }

      if (selBlk.kind === 'bottler' && selBlk.node) {
        const mass = getTotalLiquidMass(selBlk.node.liquid);
        const bottles = calcBottleCount(mass);
        this.subBarEl.innerHTML = `
          <div class="sub-inline">
            <span class="sub-title">병입구</span>
            <span class="sub-stat">${Math.round(mass)} mL</span>
            <button type="button" class="btn sub-btn btn-primary" id="btn-ctx-bs" ${mass >= 5 ? '' : 'disabled'}>병입${mass >= 5 ? ` (${Math.max(1, bottles)}병)` : ''}</button>
          </div>
        `;
        this.subBarEl.classList.remove('hidden');
        this.subBarEl.querySelector('#btn-ctx-bs')?.addEventListener('click', () => {
          this.callbacks.onBottle(selBlk.id);
        });
        return;
      }

      if (selBlk.kind === 'still' && selBlk.node) {
        const n = selBlk.node;
        const mass = getTotalLiquidMass(n.liquid);
        this.subBarEl.innerHTML = `
          <div class="sub-inline">
            <span class="sub-title">구리 증류기</span>
            <span class="sub-stat">${n.temperature.toFixed(1)}°C · ${Math.round(mass)}g</span>
            <span class="sub-stat">MeOH ${n.liquid.methanol.toFixed(1)}g · EtOH ${n.liquid.ethanol.toFixed(0)}g</span>
          </div>
        `;
        this.subBarEl.classList.remove('hidden');
        return;
      }

      const spec = BLOCK_CATALOG[selBlk.kind];
      this.subBarEl.innerHTML = `
        <div class="sub-inline">
          <span class="sub-title">${spec.name}</span>
          <span class="sub-stat">${escapeHtml(spec.description)}</span>
        </div>
      `;
      this.subBarEl.classList.remove('hidden');
      return;
    }

    this.subBarEl.innerHTML = '';
    this.subBarEl.classList.add('hidden');
  }

  private renderDrawer(state: GridSimState): void {
    const econ = state.economy;

    if (econ.bankrupt) {
      this.drawerRoot.innerHTML = `
        <div class="modal-card bankrupt-card" role="dialog" aria-modal="true">
          <div class="grade-pill grade-D">파산</div>
          <h2 class="modal-title">임대료를 지불하지 못했습니다</h2>
          <p class="modal-comment">Day ${econ.day}까지 총 <strong>${econ.totalEarned}G</strong> 수익, <strong>${econ.totalBottlesSold}병</strong>을 판매했습니다.</p>
          <button type="button" class="btn btn-primary modal-close-btn" id="btn-restart-bankrupt">새 양조장 시작</button>
        </div>
      `;
      this.drawerRoot.querySelector('#btn-restart-bankrupt')?.addEventListener('click', () => {
        this.ui.drawerOpen = false;
        this.callbacks.onReset();
      });
      return;
    }

    const batchById = new Map<string, CellarBatch>();
    econ.cellar.forEach((b) => batchById.set(b.id, b));

    const cellarHtml =
      econ.cellar.length === 0
        ? `<div class="drawer-empty">아직 병입된 술이 없습니다.<br/>발효조에서 양조해 병입해 보세요!</div>`
        : econ.cellar
            .map((b) => {
              const isEditing = this.editingBatchId === b.id;
              const nameHtml = isEditing
                ? `<div class="rename-row"><input type="text" class="rename-input" id="rename-input-${b.id}" maxlength="24" value="${escapeHtml(b.customName)}" /><button type="button" class="btn btn-xs btn-primary" data-rename-save="${b.id}">저장</button></div>`
                : `<button type="button" class="batch-name-btn" data-rename-open="${b.id}" title="이름 변경">${escapeHtml(b.customName)} <span class="edit-glyph">✎</span></button>`;
              return `
                <div class="cellar-card ${b.locked ? 'is-locked' : ''}">
                  <div class="cellar-top">
                    <span class="grade-pill grade-${b.grade}">${b.grade}급</span>
                    ${nameHtml}
                    <button type="button" class="btn btn-xs lock-btn ${b.locked ? 'is-locked' : ''}" data-lock="${b.id}" title="소장 잠금">${b.locked ? '★ 잠금' : '☆ 잠금'}</button>
                  </div>
                  <div class="cellar-meta">
                    <span>잔여 <strong>${b.bottlesRemaining}병</strong></span>
                    <span>기준 <strong>${b.basePricePerBottle}G/병</strong></span>
                    <span>ABV ${b.metrics.abv.toFixed(0)}%</span>
                    ${b.metrics.toxicity >= 15 ? `<span class="meta-toxic">독성 ${b.metrics.toxicity.toFixed(0)}%</span>` : ''}
                  </div>
                </div>
              `;
            })
            .join('');

    const openOffers = econ.offers.filter((o) => o.status === 'open');
    const offersHtml =
      openOffers.length === 0
        ? `<div class="drawer-empty">대기 중인 손님이 없습니다.<br/>술을 병입하거나 다음 날을 기다리세요!</div>`
        : openOffers
            .map((o) => {
              const badge = customerBadge(o.customerKind);
              const batch = batchById.get(o.batchId);
              const pct = Math.round(o.haggleSuccessChance * 100);
              return `
                <div class="offer-card ${o.customerKind === 'vip' ? 'is-vip' : ''}">
                  <div class="offer-top">
                    <span class="cust-badge ${badge.cls}">${badge.label}</span>
                    <strong class="offer-name">${escapeHtml(o.customerName)}</strong>
                    <span class="offer-price">${o.currentOfferTotal}G</span>
                  </div>
                  <div class="offer-req">
                    요청: <strong>${batch ? escapeHtml(batch.customName) : '배치'}</strong> ${o.bottlesWanted}병
                  </div>
                  <p class="offer-comment">"${escapeHtml(o.comment)}"</p>
                  <div class="offer-actions">
                    <button type="button" class="btn btn-xs btn-primary" data-accept="${o.id}">판매</button>
                    <button type="button" class="btn btn-xs btn-haggle" data-haggle="${o.id}" ${o.haggleStage === 0 ? '' : 'disabled'}>흥정 +20% (${pct}%)</button>
                    <button type="button" class="btn btn-xs btn-danger-ghost" data-reject="${o.id}">거절</button>
                  </div>
                </div>
              `;
            })
            .join('');

    const toastHtml = this.toastText
      ? `<div class="drawer-toast tone-${this.toastTone}">${escapeHtml(this.toastText)}</div>`
      : '';

    this.drawerRoot.innerHTML = `
      <div class="drawer-card" role="dialog" aria-modal="true" aria-label="저장고 및 판매">
        <div class="drawer-header">
          <div class="drawer-title-row">
            <h2>저장고 & 오늘의 손님</h2>
            <span class="drawer-sub">보유 ${econ.cash}G · 평판 ★${econ.reputation}</span>
          </div>
          ${toastHtml}
          <button type="button" class="btn btn-xs" id="btn-close-drawer">닫기 ✕</button>
        </div>
        <div class="drawer-grid">
          <section class="drawer-col">
            <h3 class="col-title">양조장 저장고 (${econ.cellar.length})</h3>
            <div class="drawer-list">${cellarHtml}</div>
          </section>
          <section class="drawer-col">
            <h3 class="col-title">방문 손님 (${openOffers.length})</h3>
            <div class="drawer-list">${offersHtml}</div>
          </section>
        </div>
      </div>
    `;

    this.drawerRoot.querySelector('#btn-close-drawer')?.addEventListener('click', () => {
      this.ui.drawerOpen = false;
      this.editingBatchId = null;
      this.syncDrawerVisibility();
      this.callbacks.onStateChange();
    });

    this.drawerRoot.querySelectorAll<HTMLButtonElement>('[data-lock]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.engine.toggleBatchLock(btn.dataset.lock!);
        this.lastDrawerSig = '';
        this.callbacks.onStateChange();
      });
    });

    this.drawerRoot.querySelectorAll<HTMLButtonElement>('[data-rename-open]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.editingBatchId = btn.dataset.renameOpen!;
        this.lastDrawerSig = '';
        this.sync(this.engine.getState());
        const input = this.drawerRoot.querySelector<HTMLInputElement>(`#rename-input-${this.editingBatchId}`);
        input?.focus();
      });
    });

    this.drawerRoot.querySelectorAll<HTMLButtonElement>('[data-rename-save]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.renameSave!;
        const input = this.drawerRoot.querySelector<HTMLInputElement>(`#rename-input-${id}`);
        if (input && input.value.trim()) {
          this.engine.renameCellarBatch(id, input.value);
        }
        this.editingBatchId = null;
        this.lastDrawerSig = '';
        this.callbacks.onStateChange();
      });
    });

    this.drawerRoot.querySelectorAll<HTMLButtonElement>('[data-accept]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const res = this.engine.acceptOffer(btn.dataset.accept!);
        if (res.ok) {
          this.toastText = `+${res.earned}G 판매 완료! (평판 ${res.repDelta >= 0 ? '+' : ''}${res.repDelta})`;
          this.toastTone = 'ok';
        }
        this.lastDrawerSig = '';
        this.callbacks.onStateChange();
      });
    });

    this.drawerRoot.querySelectorAll<HTMLButtonElement>('[data-haggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const res = this.engine.haggleOffer(btn.dataset.haggle!, 0.2);
        if (res.ok) {
          if (res.succeeded) {
            this.toastText = `흥정 성공! 제안가가 ${res.newOfferTotal}G로 올랐습니다.`;
            this.toastTone = 'ok';
          } else {
            this.toastText = '흥정 실패… 손님이 자리를 떠났습니다.';
            this.toastTone = 'bad';
          }
        }
        this.lastDrawerSig = '';
        this.callbacks.onStateChange();
      });
    });

    this.drawerRoot.querySelectorAll<HTMLButtonElement>('[data-reject]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.engine.rejectOffer(btn.dataset.reject!);
        this.toastText = '제안을 거절했습니다.';
        this.toastTone = 'info';
        this.lastDrawerSig = '';
        this.callbacks.onStateChange();
      });
    });
  }

  sync(state: GridSimState): void {
    const econ = state.economy;

    // 1. Top stats
    const statsSig = `${econ.day}|${econ.cash}|${econ.daysUntilRent}|${econ.reputation}`;
    if (statsSig !== this.lastStatsSig) {
      this.lastStatsSig = statsSig;
      this.statDayEl.textContent = `Day ${econ.day}`;
      this.statCashEl.textContent = `${econ.cash}G`;
      this.statRentEl.textContent = `임대 D-${econ.daysUntilRent}`;
      this.statRepEl.textContent = `★${econ.reputation}`;
    }

    // 2. Guide pill
    const guide = this.getGuide(state);
    const guideSig = `${guide.tone}|${guide.text}`;
    if (guideSig !== this.lastGuideSig) {
      this.lastGuideSig = guideSig;
      this.guidePillEl.dataset.tone = guide.tone;
      this.guideTextEl.textContent = guide.text;
    }

    // 3. Top buttons
    const topBtnsSig = `${this.ui.showEnvOverlay}|${state.paused}|${state.speed}`;
    if (topBtnsSig !== this.lastTopBtnsSig) {
      this.lastTopBtnsSig = topBtnsSig;
      this.envToggleBtn.classList.toggle('is-active', this.ui.showEnvOverlay);
      this.pauseBtn.innerHTML = state.paused ? SVG_PLAY : SVG_PAUSE;
      this.pauseBtn.classList.toggle('is-active', state.paused);
      this.speedBtns.forEach((btn, spd) => {
        btn.classList.toggle('is-active', state.speed === spd);
      });
    }

    // 4. Main dock mode buttons & badge
    const openOffersCount = econ.offers.filter((o) => o.status === 'open').length;
    const badgeCount = openOffersCount > 0 ? openOffersCount : econ.cellar.length;
    const dockSig = `${this.ui.mode}|${this.ui.drawerOpen}|${openOffersCount}|${econ.cellar.length}`;
    if (dockSig !== this.lastDockSig) {
      this.lastDockSig = dockSig;
      this.modeBtns.forEach((btn, m) => {
        btn.classList.toggle('is-active', !this.ui.drawerOpen && this.ui.mode === m);
      });
      this.cellarBtn.classList.toggle('is-hint', openOffersCount > 0 && !this.ui.drawerOpen);
      this.cellarBadgeEl.textContent = String(badgeCount);
      this.cellarBadgeEl.classList.toggle('hidden', badgeCount === 0);
    }

    // 5. Contextual sub-bar (coarse signature avoids thrashing during smooth ticks)
    const selBlk = this.ui.selectedBlockId
      ? state.blocks.find((b) => b.id === this.ui.selectedBlockId)
      : undefined;
    const selPipe = this.ui.selectedPipeId
      ? state.pipes.find((p) => p.id === this.ui.selectedPipeId)
      : undefined;
    const subSig = [
      this.ui.mode,
      this.ui.pendingBuildKind ?? '',
      this.ui.movingBlockId ?? 'none',
      this.ui.removingMode ? 'rm' : '',
      state.cols,
      econ.cash,
      selBlk
        ? `${selBlk.id}:${selBlk.kind}:${selBlk.heatLevel ?? ''}:${selBlk.diverterTarget ?? ''}:${selBlk.node ? `${Math.round(selBlk.node.temperature)}:${Math.round(getTotalLiquidMass(selBlk.node.liquid))}:${selBlk.node.lidOpen ? 1 : 0}:${selBlk.node.liquid.methanol.toFixed(1)}:${Math.round(selBlk.node.liquid.ethanol)}` : ''}`
        : '',
      selPipe ? `${selPipe.id}:${selPipe.enabled ? 1 : 0}:${selPipe.weight}` : '',
      selBlk?.kind === 'fermenter'
        ? state.pipes
            .filter((p) => p.fromId === selBlk.id && p.medium === 'liquid')
            .map((p) => `${p.id}:${p.enabled ? 1 : 0}`)
            .join(',')
        : '',
    ].join('|');

    if (subSig !== this.lastSubBarSig) {
      this.lastSubBarSig = subSig;
      this.renderSubBar(state);
    }

    // 6. Bankrupt transition / Drawer content
    if (econ.bankrupt !== this.wasBankrupt) {
      this.wasBankrupt = econ.bankrupt;
      this.syncDrawerVisibility();
      this.lastDrawerSig = '';
    }

    if (this.ui.drawerOpen || econ.bankrupt) {
      const drawerSig = [
        econ.bankrupt ? 'bankrupt' : 'open',
        econ.cash,
        econ.reputation,
        econ.day,
        this.editingBatchId ?? '',
        this.toastText,
        econ.cellar.map((b) => `${b.id}:${b.customName}:${b.bottlesRemaining}:${b.locked ? 1 : 0}`).join(','),
        econ.offers.map((o) => `${o.id}:${o.status}:${o.currentOfferTotal}:${o.haggleStage}`).join(','),
      ].join('|');

      if (drawerSig !== this.lastDrawerSig) {
        this.lastDrawerSig = drawerSig;
        this.renderDrawer(state);
      }
    }
  }
}

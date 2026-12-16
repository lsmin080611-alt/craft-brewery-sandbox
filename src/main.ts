import './style.css';
import { CanvasRenderer } from './render/canvasRenderer.ts';
import type { CanvasHitTarget } from './render/stageLayout.ts';
import { BreweryEngine } from './sim/engine.ts';
import { getTotalLiquidMass } from './sim/thermodynamics.ts';
import type { HeatLevel } from './sim/types.ts';
import { ControlsUI } from './ui/controls.ts';
import { ResultModal } from './ui/resultModal.ts';

const topHud = document.getElementById('top-hud');
const canvas = document.getElementById('brewery-canvas') as HTMLCanvasElement | null;
const bottomControls = document.getElementById('bottom-controls');
const modalRoot = document.getElementById('modal-root');

if (!topHud || !canvas || !bottomControls || !modalRoot) {
  throw new Error('Required DOM containers are missing.');
}

const canvasEl = canvas;
const modalRootEl = modalRoot;

const engine = new BreweryEngine();
const renderer = new CanvasRenderer(canvasEl, topHud, bottomControls);

const modal = new ResultModal(modalRootEl, () => {
  engine.setPaused(false);
});

function openBottleModal(source: 'bottler' | 'fermenter'): void {
  engine.setPaused(true);
  const result = engine.bottle(source, true);
  modal.show(result);
}

const controls = new ControlsUI(topHud, bottomControls, engine, {
  onBottle: openBottleModal,
  onReset: () => {
    engine.reset();
    renderer.resetParticles();
    modal.hide();
  },
});

function handleStageTap(target: CanvasHitTarget, clientX: number, clientY: number): void {
  switch (target) {
    case 'fermenter-lid':
      engine.toggleLid();
      renderer.triggerTapFeedback(clientX, clientY, '#fbbf24');
      break;
    case 'fermenter-body':
      if (!engine.addIngredients()) {
        engine.toggleLid();
      }
      renderer.triggerTapFeedback(clientX, clientY, '#4ade80');
      break;
    case 'transfer-valve':
      engine.toggleTransferValve();
      renderer.triggerTapFeedback(clientX, clientY, '#4ade80');
      break;
    case 'stove': {
      const currentHeat = engine.getState().nodes.still.heatLevel ?? 0;
      const nextHeat = ((currentHeat + 1) % 3) as HeatLevel;
      engine.setHeatLevel(nextHeat);
      renderer.triggerTapFeedback(
        clientX,
        clientY,
        nextHeat === 2 ? '#ef4444' : nextHeat === 1 ? '#f59e0b' : '#94a3b8'
      );
      break;
    }
    case 'diverter-valve': {
      const cur = engine.getState().diverter;
      const next = cur === 'vent' ? 'condenser' : 'vent';
      engine.setDiverter(next);
      renderer.triggerTapFeedback(clientX, clientY, next === 'condenser' ? '#38bdf8' : '#fde68a');
      break;
    }
    case 'bottler': {
      const bottlerMass = getTotalLiquidMass(engine.getState().nodes.bottler.liquid);
      if (bottlerMass >= 5) {
        renderer.triggerTapFeedback(clientX, clientY, '#fde68a');
        openBottleModal('bottler');
      }
      break;
    }
  }
}

let pointerDownPos: { id: number; x: number; y: number } | null = null;

canvasEl.addEventListener('pointerdown', (e) => {
  if (!e.isPrimary) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  pointerDownPos = { id: e.pointerId, x: e.clientX, y: e.clientY };
});

canvasEl.addEventListener('pointercancel', () => {
  pointerDownPos = null;
});

canvasEl.addEventListener('pointerup', (e) => {
  if (!pointerDownPos || pointerDownPos.id !== e.pointerId) return;
  const dx = e.clientX - pointerDownPos.x;
  const dy = e.clientY - pointerDownPos.y;
  pointerDownPos = null;

  if (Math.hypot(dx, dy) > 14) return;
  if (!modalRootEl.classList.contains('hidden')) return;

  const target = renderer.hitTest(e.clientX, e.clientY);
  if (target) {
    handleStageTap(target, e.clientX, e.clientY);
  }
});

canvasEl.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'touch') return;
  if (!modalRootEl.classList.contains('hidden')) {
    canvasEl.style.cursor = 'default';
    return;
  }
  const target = renderer.hitTest(e.clientX, e.clientY);
  canvasEl.style.cursor = target ? 'pointer' : 'default';
});

window.addEventListener('resize', () => renderer.resize());

let lastTime = performance.now();

function frame(now: number): void {
  const dt = (now - lastTime) / 1000;
  lastTime = now;

  engine.advance(dt);
  const state = engine.getState();
  renderer.render(state, dt);
  controls.sync(state);

  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);

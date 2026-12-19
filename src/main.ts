import './style.css';
import { BLOCK_CATALOG } from './data/catalog.ts';
import { GridCanvasRenderer } from './render/gridRenderer.ts';
import { GridBreweryEngine } from './sim/gridEngine.ts';
import { getTotalLiquidMass } from './sim/thermodynamics.ts';
import type { HeatLevel } from './sim/types.ts';
import { GridControlsUI, type GridUIState } from './ui/gridControls.ts';
import { ResultModal } from './ui/resultModal.ts';

const topHud = document.getElementById('top-hud');
const canvas = document.getElementById('brewery-canvas') as HTMLCanvasElement | null;
const bottomControls = document.getElementById('bottom-controls');
const modalRoot = document.getElementById('modal-root');
const drawerRoot = document.getElementById('drawer-root');

if (!topHud || !canvas || !bottomControls || !modalRoot || !drawerRoot) {
  throw new Error('Required DOM containers are missing.');
}

const canvasEl = canvas;
const modalRootEl = modalRoot;
const drawerRootEl = drawerRoot;

const engine = new GridBreweryEngine();
const renderer = new GridCanvasRenderer(canvasEl, topHud, bottomControls);

const uiState: GridUIState = {
  mode: 'operate',
  selectedBlockId: 'ferm-1',
  selectedPipeId: null,
  pendingBuildKind: null,
  movingBlockId: null,
  removingMode: false,
  pipeSourceId: null,
  showEnvOverlay: false,
  drawerOpen: false,
};

const modal = new ResultModal(modalRootEl, () => {
  engine.setPaused(false);
});

function openBottleModal(blockId: string): void {
  const result = engine.bottleFrom(blockId);
  if (!result || result.category === 'empty') return;
  engine.setPaused(true);
  modal.show(result);
  controls.sync(engine.getState());
}

const controls = new GridControlsUI(topHud, bottomControls, drawerRootEl, engine, uiState, {
  onBottle: openBottleModal,
  onReset: () => {
    engine.reset();
    renderer.resetEffects();
    modal.hide();
    uiState.mode = 'operate';
    uiState.selectedBlockId = 'ferm-1';
    uiState.selectedPipeId = null;
    uiState.pendingBuildKind = null;
    uiState.movingBlockId = null;
    uiState.removingMode = false;
    uiState.pipeSourceId = null;
    uiState.drawerOpen = false;
    drawerRootEl.classList.add('hidden');
    drawerRootEl.setAttribute('aria-hidden', 'true');
    controls.sync(engine.getState());
  },
  onStateChange: () => {
    controls.sync(engine.getState());
  },
});

function handleStageTap(clientX: number, clientY: number): void {
  const hit = renderer.hitTest(clientX, clientY, uiState);
  if (!hit) {
    if (uiState.mode === 'operate') {
      uiState.selectedBlockId = null;
      uiState.selectedPipeId = null;
      controls.sync(engine.getState());
    }
    return;
  }

  const state = engine.getState();

  // 1. Pipe midpoint badge hit
  if (hit.kind === 'pipe') {
    const pipe = state.pipes.find((p) => p.id === hit.pipeId);
    if (!pipe) return;
    uiState.selectedPipeId = pipe.id;
    uiState.selectedBlockId = null;
    if (uiState.mode === 'operate') {
      const fromBlk = state.blocks.find((b) => b.id === pipe.fromId);
      if (fromBlk?.kind === 'fermenter' && !pipe.enabled) {
        engine.triggerTransfer(pipe.id);
      } else {
        engine.togglePipe(pipe.id);
      }
    }
    renderer.triggerTapFeedback(clientX, clientY, pipe.enabled ? '#4ade80' : '#94a3b8');
    controls.sync(engine.getState());
    return;
  }

  // 2. Build mode (buy / move / remove)
  if (uiState.mode === 'build') {
    if (uiState.removingMode) {
      if (hit.blockId && engine.removeBlock(hit.blockId)) {
        renderer.triggerTapFeedback(clientX, clientY, '#f87171');
      }
      controls.sync(engine.getState());
      return;
    }

    if (uiState.movingBlockId !== null) {
      if (!uiState.movingBlockId) {
        if (hit.blockId) {
          uiState.movingBlockId = hit.blockId;
          renderer.triggerTapFeedback(clientX, clientY, '#fde68a');
        }
      } else if (!hit.blockId) {
        if (engine.moveBlock(uiState.movingBlockId, hit.col, hit.row)) {
          renderer.triggerTapFeedback(clientX, clientY, '#4ade80');
          uiState.movingBlockId = null;
        }
      } else if (hit.blockId === uiState.movingBlockId) {
        uiState.movingBlockId = null;
      } else {
        uiState.movingBlockId = hit.blockId;
      }
      controls.sync(engine.getState());
      return;
    }

    if (uiState.pendingBuildKind && !hit.blockId) {
      const placed = engine.buyAndPlaceBlock(uiState.pendingBuildKind, hit.col, hit.row);
      if (placed) {
        renderer.triggerTapFeedback(clientX, clientY, '#4ade80');
        uiState.pendingBuildKind = null;
        uiState.selectedBlockId = placed.id;
      } else {
        renderer.triggerTapFeedback(clientX, clientY, '#f87171');
      }
      controls.sync(engine.getState());
      return;
    }

    if (hit.blockId) {
      uiState.selectedBlockId = hit.blockId;
      renderer.triggerTapFeedback(clientX, clientY, '#fde68a');
      controls.sync(engine.getState());
    }
    return;
  }

  // 3. Pipe mode (2-tap auto routing)
  if (uiState.mode === 'pipe') {
    if (!hit.blockId) {
      uiState.pipeSourceId = null;
      uiState.selectedPipeId = null;
      controls.sync(engine.getState());
      return;
    }

    if (!uiState.pipeSourceId) {
      const blk = state.blocks.find((b) => b.id === hit.blockId);
      if (!blk) return;
      const spec = BLOCK_CATALOG[blk.kind];
      if (spec.outputsLiquid || spec.outputsVapor) {
        uiState.pipeSourceId = blk.id;
        uiState.selectedPipeId = null;
        renderer.triggerTapFeedback(clientX, clientY, '#38bdf8');
      } else {
        renderer.triggerTapFeedback(clientX, clientY, '#f87171');
      }
      controls.sync(engine.getState());
      return;
    }

    if (uiState.pipeSourceId === hit.blockId) {
      uiState.pipeSourceId = null;
      controls.sync(engine.getState());
      return;
    }

    const fromBlk = state.blocks.find((b) => b.id === uiState.pipeSourceId);
    const toBlk = state.blocks.find((b) => b.id === hit.blockId);
    if (fromBlk && toBlk) {
      const fromSpec = BLOCK_CATALOG[fromBlk.kind];
      const toSpec = BLOCK_CATALOG[toBlk.kind];
      const medium =
        fromSpec.outputsVapor && toSpec.acceptsVaporIn
          ? 'vapor'
          : fromSpec.outputsLiquid && toSpec.acceptsLiquidIn
            ? 'liquid'
            : null;
      if (medium) {
        const pipe = engine.connectPipe(fromBlk.id, toBlk.id, medium);
        if (pipe) {
          uiState.selectedPipeId = pipe.id;
          renderer.triggerTapFeedback(clientX, clientY, '#4ade80');
        }
      } else {
        renderer.triggerTapFeedback(clientX, clientY, '#f87171');
      }
    }
    uiState.pipeSourceId = null;
    controls.sync(engine.getState());
    return;
  }

  // 4. Operate mode (select + smart quick action)
  if (!hit.blockId) {
    uiState.selectedBlockId = null;
    uiState.selectedPipeId = null;
    controls.sync(engine.getState());
    return;
  }

  const blk = state.blocks.find((b) => b.id === hit.blockId);
  if (!blk) return;

  const wasSelected = uiState.selectedBlockId === blk.id;
  uiState.selectedBlockId = blk.id;
  uiState.selectedPipeId = null;

  switch (blk.kind) {
    case 'stove': {
      const cur = blk.heatLevel ?? 0;
      const next = ((cur + 1) % 3) as HeatLevel;
      engine.setStoveHeat(blk.id, next);
      renderer.triggerTapFeedback(
        clientX,
        clientY,
        next === 2 ? '#ef4444' : next === 1 ? '#f59e0b' : '#94a3b8'
      );
      break;
    }
    case 'diverter': {
      const next = (blk.diverterTarget ?? 'vent') === 'vent' ? 'condenser' : 'vent';
      engine.setDiverter(blk.id, next);
      renderer.triggerTapFeedback(clientX, clientY, next === 'condenser' ? '#38bdf8' : '#fde68a');
      break;
    }
    case 'bottler': {
      const mass = blk.node ? getTotalLiquidMass(blk.node.liquid) : 0;
      if (mass >= 5) {
        renderer.triggerTapFeedback(clientX, clientY, '#fde68a');
        openBottleModal(blk.id);
      } else {
        renderer.triggerTapFeedback(clientX, clientY, '#cbd5e1');
      }
      break;
    }
    case 'fermenter': {
      const mass = blk.node ? getTotalLiquidMass(blk.node.liquid) : 0;
      if (wasSelected && mass < 1 && engine.addIngredients(blk.id)) {
        renderer.triggerTapFeedback(clientX, clientY, '#4ade80');
      } else {
        renderer.triggerTapFeedback(clientX, clientY, '#fde68a');
      }
      break;
    }
    default:
      renderer.triggerTapFeedback(clientX, clientY, '#fde68a');
      break;
  }

  controls.sync(engine.getState());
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
  if (!modalRootEl.classList.contains('hidden') || !drawerRootEl.classList.contains('hidden')) return;

  handleStageTap(e.clientX, e.clientY);
});

canvasEl.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'touch') return;
  if (!modalRootEl.classList.contains('hidden') || !drawerRootEl.classList.contains('hidden')) {
    canvasEl.style.cursor = 'default';
    return;
  }
  const hit = renderer.hitTest(e.clientX, e.clientY, uiState);
  canvasEl.style.cursor = hit ? 'pointer' : 'default';
});

window.addEventListener('resize', () => renderer.resize());

let lastTime = performance.now();

function frame(now: number): void {
  const dt = (now - lastTime) / 1000;
  lastTime = now;

  engine.advance(dt);
  const state = engine.getState();
  renderer.render(state, dt, uiState);
  controls.sync(state);

  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);

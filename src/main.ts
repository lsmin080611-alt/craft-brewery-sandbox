import './style.css';
import { CanvasRenderer } from './render/canvasRenderer.ts';
import { BreweryEngine } from './sim/engine.ts';
import { ControlsUI } from './ui/controls.ts';
import { ResultModal } from './ui/resultModal.ts';

const topHud = document.getElementById('top-hud');
const canvas = document.getElementById('brewery-canvas') as HTMLCanvasElement | null;
const bottomControls = document.getElementById('bottom-controls');
const modalRoot = document.getElementById('modal-root');

if (!topHud || !canvas || !bottomControls || !modalRoot) {
  throw new Error('Required DOM containers are missing.');
}

const engine = new BreweryEngine();
const renderer = new CanvasRenderer(canvas);

const modal = new ResultModal(modalRoot, () => {
  engine.setPaused(false);
});

const controls = new ControlsUI(topHud, bottomControls, engine, {
  onBottle: (source) => {
    engine.setPaused(true);
    const result = engine.bottle(source, true);
    modal.show(result);
  },
  onReset: () => {
    engine.reset();
    renderer.resetParticles();
    modal.hide();
  },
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

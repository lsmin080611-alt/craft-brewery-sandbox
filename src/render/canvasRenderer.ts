import { calculateMetrics, evaluateSpirit } from '../data/spirits.ts';
import { getTotalLiquidMass } from '../sim/thermodynamics.ts';
import type { SimState } from '../sim/types.ts';
import { ParticleSystem } from './particles.ts';
import { drawProcessGuide, drawThermometer } from './stageHud.ts';

const VIRTUAL_W = 1200;
const VIRTUAL_H = 675;

export class CanvasRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private particles = new ParticleSystem();
  private brickPattern: CanvasPattern | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Failed to acquire 2D canvas context');
    }
    this.ctx = context;
    this.brickPattern = this.createBrickPattern();
    this.resize();
  }

  resetParticles(): void {
    this.particles.reset();
  }

  resize(): void {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(320, Math.floor(rect.width));
    const height = Math.max(200, Math.floor(rect.height));

    if (this.canvas.width !== Math.floor(width * dpr) || this.canvas.height !== Math.floor(height * dpr)) {
      this.canvas.width = Math.floor(width * dpr);
      this.canvas.height = Math.floor(height * dpr);
    }
  }

  private createBrickPattern(): CanvasPattern | null {
    const off = document.createElement('canvas');
    off.width = 64;
    off.height = 32;
    const octx = off.getContext('2d');
    if (!octx) return null;

    octx.fillStyle = '#241814';
    octx.fillRect(0, 0, 64, 32);

    octx.fillStyle = '#31201a';
    octx.fillRect(1, 1, 30, 14);
    octx.fillRect(33, 1, 30, 14);
    octx.fillRect(-15, 17, 30, 14);
    octx.fillRect(17, 17, 30, 14);
    octx.fillRect(49, 17, 30, 14);

    return this.ctx.createPattern(off, 'repeat');
  }

  render(state: SimState, dt: number): void {
    this.resize();
    this.particles.update(state, dt);

    const ctx = this.ctx;
    const cw = this.canvas.width;
    const ch = this.canvas.height;

    ctx.save();
    ctx.clearRect(0, 0, cw, ch);

    // Letterbox / fit 16:9 virtual stage inside canvas
    const scale = Math.min(cw / VIRTUAL_W, ch / VIRTUAL_H);
    const offsetX = (cw - VIRTUAL_W * scale) / 2;
    const offsetY = (ch - VIRTUAL_H * scale) / 2;

    ctx.fillStyle = '#150f0c';
    ctx.fillRect(0, 0, cw, ch);

    ctx.translate(offsetX, offsetY);
    ctx.scale(scale, scale);

    this.drawWarehouseBackground(ctx);
    this.drawPipesAndValve(ctx, state);
    this.drawFermenter(ctx, state);
    this.drawStillAndStove(ctx, state);
    drawThermometer(ctx, state.nodes.still.temperature);
    this.drawCondenser(ctx, state);
    this.drawBottler(ctx, state);
    this.particles.draw(ctx);
    drawProcessGuide(ctx, state);

    ctx.restore();
  }

  private drawWarehouseBackground(ctx: CanvasRenderingContext2D): void {
    // Brick wall
    if (this.brickPattern) {
      ctx.fillStyle = this.brickPattern;
      ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);
    } else {
      ctx.fillStyle = '#241814';
      ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);
    }

    // Warm warehouse overhead glow
    const glow = ctx.createRadialGradient(540, 260, 40, 540, 300, 620);
    glow.addColorStop(0, 'rgba(255, 178, 92, 0.14)');
    glow.addColorStop(1, 'rgba(12, 8, 6, 0.55)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);

    // Heavy timber workbench
    ctx.fillStyle = '#472c1d';
    ctx.fillRect(0, 545, VIRTUAL_W, 24);
    ctx.fillStyle = '#2d1b12';
    ctx.fillRect(0, 569, VIRTUAL_W, VIRTUAL_H - 569);
    ctx.strokeStyle = '#6c452d';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, 545);
    ctx.lineTo(VIRTUAL_W, 545);
    ctx.stroke();

    // Overhead exhaust hood
    ctx.fillStyle = '#3b4248';
    ctx.beginPath();
    ctx.moveTo(650, 0);
    ctx.lineTo(770, 0);
    ctx.lineTo(790, 95);
    ctx.lineTo(630, 95);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#65717a';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#cbd5e1';
    ctx.font = 'bold 14px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('환풍구 (배출)', 710, 52);
  }

  private drawFermenter(ctx: CanvasRenderingContext2D, state: SimState): void {
    const ferm = state.nodes.fermenter;
    const mass = getTotalLiquidMass(ferm.liquid);
    const fillRatio = Math.min(1, mass / ferm.capacity);

    // Tank stand
    ctx.fillStyle = '#3f2e24';
    ctx.fillRect(104, 495, 16, 50);
    ctx.fillRect(240, 495, 16, 50);

    // Glass/oak cutaway body
    ctx.fillStyle = 'rgba(30, 38, 42, 0.85)';
    ctx.strokeStyle = '#9e734e';
    ctx.lineWidth = 5;
    this.roundRect(ctx, 96, 250, 168, 250, 14);
    ctx.fill();
    ctx.stroke();

    // Liquid inside fermenter
    if (fillRatio > 0.005) {
      const liqH = 225 * fillRatio;
      const liqY = 492 - liqH;
      const metrics = calculateMetrics(ferm.liquid);
      const liqColor =
        metrics.acidity > 28
          ? 'rgba(225, 195, 86, 0.85)'
          : 'rgba(196, 128, 52, 0.85)';
      ctx.fillStyle = liqColor;
      this.roundRect(ctx, 102, liqY, 156, liqH, 8);
      ctx.fill();

      // Active fermentation foam/krausen layer
      if (state.telemetry.co2Rate > 0.02) {
        ctx.fillStyle = 'rgba(255, 247, 224, 0.55)';
        for (let i = 0; i < 8; i++) {
          const fx = 113 + i * 19;
          const fy = liqY + 3 + Math.sin(state.timeSec * 4 + i) * 2;
          const fr = 8 + (i % 3) * 2;
          ctx.beginPath();
          ctx.arc(fx, fy, fr, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Hinged lid
    ctx.save();
    ctx.translate(96, 250);
    if (ferm.lidOpen) {
      ctx.rotate(-0.78);
    }
    ctx.fillStyle = '#8b5a36';
    ctx.strokeStyle = '#c79263';
    ctx.lineWidth = 3;
    ctx.fillRect(-4, -18, 176, 18);
    ctx.strokeRect(-4, -18, 176, 18);
    ctx.restore();

    // Label & readouts
    ctx.fillStyle = '#f5e6d3';
    ctx.font = 'bold 18px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('1. 발효조', 180, 212);

    ctx.font = '14px monospace';
    ctx.fillStyle = ferm.lidOpen ? '#fbbf24' : '#86efac';
    ctx.fillText(ferm.lidOpen ? '뚜껑: 열림 (산화 중)' : '뚜껑: 닫힘 (발효)', 180, 524);

    // Translucent HUD card inside upper fermenter
    ctx.fillStyle = 'rgba(15, 11, 9, 0.78)';
    ctx.strokeStyle = 'rgba(199, 146, 99, 0.45)';
    ctx.lineWidth = 1.5;
    this.roundRect(ctx, 104, 264, 152, 62, 8);
    ctx.fill();
    ctx.stroke();

    ctx.font = '13px monospace';
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(`${ferm.temperature.toFixed(1)}°C | ${Math.round(mass)}g`, 180, 282);

    if (mass >= 1) {
      const estimatedUsedSugar = (ferm.liquid.ethanol + ferm.liquid.acidity / 1.15) / 0.52;
      const totalSugar = ferm.liquid.flavor + estimatedUsedSugar;
      const progressPct =
        totalSugar > 0.1 ? Math.min(100, Math.round((estimatedUsedSugar / totalSugar) * 100)) : 0;

      const isOxidizing = Boolean(ferm.lidOpen && ferm.liquid.acidity >= 1);
      const isDone = !isOxidizing && progressPct >= 85;

      ctx.font = 'bold 11px monospace';
      if (isOxidizing) {
        ctx.fillStyle = '#fde047';
        ctx.fillText(`산화 중 · 산도 ${ferm.liquid.acidity.toFixed(1)}g`, 180, 300);
      } else if (isDone) {
        ctx.fillStyle = '#4ade80';
        ctx.fillText(`발효 완료! (${progressPct}%)`, 180, 300);
      } else {
        ctx.fillStyle = '#bbf7d0';
        ctx.fillText(`발효 중 ${progressPct}% · EtOH ${ferm.liquid.ethanol.toFixed(1)}g`, 180, 300);
      }

      // Progress bar
      ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      this.roundRect(ctx, 114, 310, 132, 8, 4);
      ctx.fill();

      if (progressPct > 0) {
        ctx.fillStyle = isDone ? '#22c55e' : isOxidizing ? '#eab308' : '#38bdf8';
        this.roundRect(ctx, 114, 310, Math.max(4, (132 * progressPct) / 100), 8, 4);
        ctx.fill();
      }
    }
  }

  private drawStillAndStove(ctx: CanvasRenderingContext2D, state: SimState): void {
    const still = state.nodes.still;
    const mass = getTotalLiquidMass(still.liquid);
    const fillRatio = Math.min(1, mass / still.capacity);

    // Wood stove base
    ctx.fillStyle = '#2c2523';
    ctx.strokeStyle = '#574a44';
    ctx.lineWidth = 3;
    this.roundRect(ctx, 404, 468, 152, 77, 8);
    ctx.fill();
    ctx.stroke();

    // Firebox opening
    ctx.fillStyle = (still.heatLevel ?? 0) > 0 ? '#3f160c' : '#161210';
    this.roundRect(ctx, 424, 488, 112, 46, 6);
    ctx.fill();

    // Copper alembic pot still
    const copperGrad = ctx.createLinearGradient(390, 240, 570, 470);
    copperGrad.addColorStop(0, '#d98a4e');
    copperGrad.addColorStop(0.5, '#b8642d');
    copperGrad.addColorStop(1, '#7c3f19');
    ctx.fillStyle = copperGrad;
    ctx.strokeStyle = '#f2b880';
    ctx.lineWidth = 3;

    // Pot body
    this.roundRect(ctx, 392, 290, 176, 178, 28);
    ctx.fill();
    ctx.stroke();

    // Alembic onion dome & swan neck base
    ctx.beginPath();
    ctx.moveTo(432, 290);
    ctx.quadraticCurveTo(435, 222, 464, 212);
    ctx.lineTo(496, 212);
    ctx.quadraticCurveTo(525, 222, 528, 290);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Cutaway sight glass showing liquid
    ctx.fillStyle = 'rgba(20, 16, 14, 0.8)';
    ctx.strokeStyle = '#e5a973';
    ctx.lineWidth = 2;
    this.roundRect(ctx, 418, 322, 124, 124, 12);
    ctx.fill();
    ctx.stroke();

    if (fillRatio > 0.005) {
      const liqH = 116 * fillRatio;
      const liqY = 442 - liqH;
      ctx.fillStyle =
        still.temperature > 85 ? 'rgba(110, 62, 34, 0.92)' : 'rgba(218, 145, 58, 0.88)';
      this.roundRect(ctx, 422, liqY, 116, liqH, 8);
      ctx.fill();
    }

    // Labels
    ctx.fillStyle = '#f5e6d3';
    ctx.font = 'bold 18px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('2. 구리 증류기 + 화덕', 480, 194);

    ctx.font = '14px monospace';
    ctx.fillStyle = '#fef3c7';
    ctx.fillText(`${still.temperature.toFixed(1)}°C | ${Math.round(mass)}g`, 480, 314);

    if (mass >= 1) {
      ctx.font = '11px monospace';
      ctx.fillStyle = still.liquid.methanol >= 0.4 ? '#86efac' : '#fde68a';
      ctx.fillText(
        `MeOH ${still.liquid.methanol.toFixed(1)}g | EtOH ${still.liquid.ethanol.toFixed(1)}g`,
        480,
        338
      );
    }

    const heatNames = ['꺼짐', '약불', '강불'];
    const heatIdx = still.heatLevel ?? 0;
    ctx.font = '14px monospace';
    ctx.fillStyle = heatIdx === 2 ? '#fca5a5' : heatIdx === 1 ? '#fdba74' : '#94a3b8';
    ctx.fillText(`화력: ${heatNames[heatIdx]}`, 480, 565);
  }

  private drawPipesAndValve(ctx: CanvasRenderingContext2D, state: SimState): void {
    // 1. Fermenter -> Still transfer pipe
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 14;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(264, 440);
    ctx.lineTo(392, 440);
    ctx.stroke();

    if (state.fermenterToStillValve && state.telemetry.transferRate > 0.05) {
      ctx.strokeStyle = 'rgba(218, 152, 66, 0.85)';
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(264, 440);
      ctx.lineTo(392, 440);
      ctx.stroke();
    }

    // Transfer valve handle
    ctx.fillStyle = state.fermenterToStillValve ? '#22c55e' : '#ef4444';
    ctx.beginPath();
    ctx.arc(328, 440, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(state.fermenterToStillValve ? '이송 ON' : '이송 OFF', 328, 472);

    // 2. Swan neck vapor pipe from Still -> T-Diverter
    ctx.strokeStyle = '#b8642d';
    ctx.lineWidth = 16;
    ctx.beginPath();
    ctx.moveTo(480, 212);
    ctx.lineTo(480, 165);
    ctx.lineTo(710, 165);
    ctx.stroke();

    // Branch A: Up to exhaust vent
    ctx.strokeStyle = state.diverter === 'vent' ? '#94a3b8' : '#475569';
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.moveTo(710, 165);
    ctx.lineTo(710, 102);
    ctx.stroke();

    // Branch B: Right to condenser
    ctx.strokeStyle = state.diverter === 'condenser' ? '#cbd5e1' : '#475569';
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.moveTo(710, 165);
    ctx.lineTo(870, 165);
    ctx.lineTo(870, 240);
    ctx.stroke();

    // Live vapor color inside active pipe
    const { methanolVaporRate, ethanolVaporRate, scorchRate } = state.telemetry;
    const totalVapor = methanolVaporRate + ethanolVaporRate + scorchRate;
    if (totalVapor > 0.02) {
      let vaporColor = 'rgba(247, 201, 72, 0.78)';
      if (scorchRate > 0.08) vaporColor = 'rgba(40, 34, 30, 0.85)';
      else if (methanolVaporRate > ethanolVaporRate) vaporColor = 'rgba(92, 230, 122, 0.82)';

      ctx.strokeStyle = vaporColor;
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(480, 212);
      ctx.lineTo(480, 165);
      ctx.lineTo(710, 165);
      if (state.diverter === 'vent') {
        ctx.lineTo(710, 102);
      } else {
        ctx.lineTo(870, 165);
        ctx.lineTo(870, 240);
      }
      ctx.stroke();
    }

    // Manual Diverter Valve Indicator
    ctx.fillStyle = '#1e293b';
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(710, 165, 20, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(710, 165);
    if (state.diverter === 'vent') {
      ctx.lineTo(710, 146);
    } else {
      ctx.lineTo(729, 165);
    }
    ctx.stroke();

    ctx.fillStyle = '#fde68a';
    ctx.font = 'bold 14px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(
      state.diverter === 'vent' ? '분기: 환풍구 (초류 배출)' : '분기: 냉각 코일 (포집)',
      710,
      208
    );
  }

  private drawCondenser(ctx: CanvasRenderingContext2D, state: SimState): void {
    // Cold water bath tank
    ctx.fillStyle = 'rgba(56, 189, 248, 0.25)';
    ctx.strokeStyle = '#60a5fa';
    ctx.lineWidth = 3;
    this.roundRect(ctx, 810, 240, 120, 190, 12);
    ctx.fill();
    ctx.stroke();

    // Copper cooling coil spirals
    ctx.strokeStyle = '#d98a4e';
    ctx.lineWidth = 7;
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const cy = 268 + i * 34;
      ctx.moveTo(835, cy);
      ctx.lineTo(905, cy + 16);
    }
    ctx.stroke();

    // Drain pipe from condenser to bottler
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(930, 355);
    ctx.lineTo(1030, 355);
    ctx.lineTo(1030, 365);
    ctx.stroke();

    ctx.fillStyle = '#f5e6d3';
    ctx.font = 'bold 16px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('3. 냉각 코일', 870, 458);

    ctx.font = '13px monospace';
    ctx.fillStyle = '#bae6fd';
    ctx.fillText(`${state.nodes.condenser.temperature.toFixed(1)}°C`, 870, 480);
  }

  private drawBottler(ctx: CanvasRenderingContext2D, state: SimState): void {
    const bottler = state.nodes.bottler;
    const mass = getTotalLiquidMass(bottler.liquid);
    const fillRatio = Math.min(1, mass / 220);

    // Bottle neck & body
    ctx.fillStyle = 'rgba(28, 36, 42, 0.78)';
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 3;
    ctx.fillRect(1014, 372, 32, 28);
    ctx.strokeRect(1014, 372, 32, 28);

    this.roundRect(ctx, 984, 400, 92, 145, 16);
    ctx.fill();
    ctx.stroke();

    if (fillRatio > 0.005) {
      const liqH = 132 * fillRatio;
      const liqY = 540 - liqH;
      const metrics = calculateMetrics(bottler.liquid);
      let color = 'rgba(246, 224, 155, 0.88)';
      if (metrics.toxicity >= 35) color = 'rgba(92, 230, 122, 0.82)';
      else if (metrics.scorch >= 30) color = 'rgba(105, 68, 42, 0.9)';

      ctx.fillStyle = color;
      this.roundRect(ctx, 989, liqY, 82, liqH, 10);
      ctx.fill();
    }

    const preview = evaluateSpirit(bottler.liquid);

    ctx.fillStyle = '#f5e6d3';
    ctx.font = 'bold 18px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('4. 병입구', 1030, 345);

    ctx.font = '14px monospace';
    ctx.fillStyle = '#fde68a';
    ctx.fillText(`${Math.round(mass)} mL (${preview.bottleCount}병)`, 1030, 568);

    if (mass >= 5) {
      let previewColor = '#e2e8f0';
      if (preview.category === 'toxic') previewColor = '#86efac';
      else if (preview.category === 'smoky') previewColor = '#fca5a5';
      else if (preview.category === 'spirit') previewColor = '#fde68a';

      ctx.font = 'bold 13px sans-serif';
      ctx.fillStyle = previewColor;
      ctx.fillText(`예상: ${preview.name}`, 1030, 592);

      ctx.font = '12px monospace';
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText(`ABV ${preview.metrics.abv.toFixed(1)}%`, 1030, 612);
    }
  }

  private roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number
  ): void {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }
}

import { calculateMetrics, evaluateSpirit } from '../data/spirits.ts';
import { getTotalLiquidMass } from '../sim/thermodynamics.ts';
import type { SimState } from '../sim/types.ts';
import { ParticleSystem } from './particles.ts';
import { drawThermometer } from './stageHud.ts';
import {
  STAGE_BENCH_Y,
  STAGE_H,
  STAGE_HIT_AREAS,
  STAGE_LAYOUT,
  STAGE_W,
  type CanvasHitTarget,
} from './stageLayout.ts';

interface TapRipple {
  x: number;
  y: number;
  age: number;
  maxAge: number;
  color: string;
}

export class CanvasRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private topHudEl?: HTMLElement;
  private bottomDockEl?: HTMLElement;

  private particles = new ParticleSystem();
  private brickPattern: CanvasPattern | null = null;
  private tapRipples: TapRipple[] = [];

  private viewW = 800;
  private viewH = 400;
  private dpr = 1;
  private scale = 1;
  private offsetX = 0;
  private offsetY = 0;

  constructor(canvas: HTMLCanvasElement, topHudEl?: HTMLElement, bottomDockEl?: HTMLElement) {
    this.canvas = canvas;
    this.topHudEl = topHudEl;
    this.bottomDockEl = bottomDockEl;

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
    this.tapRipples.length = 0;
  }

  resize(): void {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(320, Math.floor(rect.width));
    const height = Math.max(200, Math.floor(rect.height));

    this.viewW = width;
    this.viewH = height;
    this.dpr = dpr;

    const targetW = Math.floor(width * dpr);
    const targetH = Math.floor(height * dpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }
  }

  hitTest(clientX: number, clientY: number): CanvasHitTarget | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0 || this.scale <= 0) return null;
    const sx = (clientX - rect.left - this.offsetX) / this.scale;
    const sy = (clientY - rect.top - this.offsetY) / this.scale;

    for (const area of STAGE_HIT_AREAS) {
      const r = area.rect;
      if (sx >= r.x && sx <= r.x + r.w && sy >= r.y && sy <= r.y + r.h) {
        return area.target;
      }
    }
    return null;
  }

  triggerTapFeedback(clientX: number, clientY: number, color = '#fbbf24'): void {
    const rect = this.canvas.getBoundingClientRect();
    if (this.scale <= 0) return;
    const sx = (clientX - rect.left - this.offsetX) / this.scale;
    const sy = (clientY - rect.top - this.offsetY) / this.scale;
    this.tapRipples.push({ x: sx, y: sy, age: 0, maxAge: 0.35, color });
  }

  private createBrickPattern(): CanvasPattern | null {
    const off = document.createElement('canvas');
    off.width = 96;
    off.height = 48;
    const octx = off.getContext('2d');
    if (!octx) return null;

    // Mortar base
    octx.fillStyle = '#18100d';
    octx.fillRect(0, 0, 96, 48);

    const bricks: Array<[number, number, number, number, string]> = [
      [1, 1, 45, 21, '#2a1b15'],
      [49, 1, 45, 21, '#301f18'],
      [-23, 25, 45, 21, '#261813'],
      [25, 25, 45, 21, '#2f1e17'],
      [73, 25, 45, 21, '#281a14'],
    ];

    for (const [bx, by, bw, bh, color] of bricks) {
      octx.fillStyle = color;
      octx.fillRect(bx, by, bw, bh);
      octx.fillStyle = 'rgba(255, 200, 150, 0.04)';
      octx.fillRect(bx, by, bw, 2);
      octx.fillStyle = 'rgba(0, 0, 0, 0.16)';
      octx.fillRect(bx, by + bh - 2, bw, 2);
    }

    return this.ctx.createPattern(off, 'repeat');
  }

  private computeStageTransform(): void {
    const canvasRect = this.canvas.getBoundingClientRect();

    let safeTop = 46;
    if (this.topHudEl) {
      const topRect = this.topHudEl.getBoundingClientRect();
      if (topRect.height > 0) {
        safeTop = Math.max(40, topRect.bottom - canvasRect.top + 8);
      }
    }

    let safeBottomMargin = 74;
    if (this.bottomDockEl) {
      const dockEl = this.bottomDockEl.querySelector('.control-dock') ?? this.bottomDockEl;
      const dockRect = dockEl.getBoundingClientRect();
      if (dockRect.height > 0) {
        safeBottomMargin = Math.max(66, canvasRect.bottom - dockRect.top + 8);
      }
    }

    const safeLeft = 12;
    const safeRight = this.viewW - 12;
    const safeBottom = this.viewH - safeBottomMargin;
    const safeW = Math.max(240, safeRight - safeLeft);
    const safeH = Math.max(140, safeBottom - safeTop);

    const scale = Math.min(safeW / STAGE_W, safeH / STAGE_H);
    this.scale = scale;
    this.offsetX = safeLeft + (safeW - STAGE_W * scale) / 2;
    this.offsetY = safeTop + (safeH - STAGE_H * scale) / 2;
  }

  render(state: SimState, dt: number): void {
    this.resize();
    this.computeStageTransform();
    this.particles.update(state, dt);

    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    for (let i = this.tapRipples.length - 1; i >= 0; i--) {
      this.tapRipples[i].age += safeDt;
      if (this.tapRipples[i].age >= this.tapRipples[i].maxAge) {
        this.tapRipples.splice(i, 1);
      }
    }

    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.viewW, this.viewH);

    // 1. Edge-to-edge full-viewport brewery backdrop & workbench
    this.drawFullViewportBackground(ctx, state);

    // 2. Transform into tightly framed 1120x420 equipment stage
    ctx.translate(this.offsetX, this.offsetY);
    ctx.scale(this.scale, this.scale);

    this.drawExhaustHood(ctx);
    this.drawPipesAndValve(ctx, state);
    this.drawFermenter(ctx, state);
    this.drawStillAndStove(ctx, state);
    drawThermometer(ctx, state.nodes.still.temperature);
    this.drawCondenser(ctx, state);
    this.drawBottler(ctx, state);
    this.particles.draw(ctx);
    this.drawTapRipples(ctx);

    ctx.restore();
  }

  private drawFullViewportBackground(ctx: CanvasRenderingContext2D, state: SimState): void {
    const w = this.viewW;
    const h = this.viewH;

    // Continuous tiled brick wall across entire viewport
    if (this.brickPattern) {
      ctx.fillStyle = this.brickPattern;
      ctx.fillRect(0, 0, w, h);
    } else {
      ctx.fillStyle = '#231712';
      ctx.fillRect(0, 0, w, h);
    }

    // Warm overhead pendant light cones
    const leftCone = ctx.createRadialGradient(
      this.offsetX + 340 * this.scale,
      this.offsetY + 60 * this.scale,
      20,
      this.offsetX + 360 * this.scale,
      this.offsetY + 210 * this.scale,
      Math.max(380, w * 0.48)
    );
    leftCone.addColorStop(0, 'rgba(255, 192, 108, 0.16)');
    leftCone.addColorStop(1, 'rgba(12, 8, 6, 0.0)');
    ctx.fillStyle = leftCone;
    ctx.fillRect(0, 0, w, h);

    const rightCone = ctx.createRadialGradient(
      this.offsetX + 910 * this.scale,
      this.offsetY + 90 * this.scale,
      15,
      this.offsetX + 910 * this.scale,
      this.offsetY + 220 * this.scale,
      Math.max(300, w * 0.36)
    );
    rightCone.addColorStop(0, 'rgba(147, 197, 253, 0.10)');
    rightCone.addColorStop(1, 'rgba(12, 8, 6, 0.0)');
    ctx.fillStyle = rightCone;
    ctx.fillRect(0, 0, w, h);

    // Soft warehouse corner vignette
    const vignette = ctx.createRadialGradient(
      w * 0.5,
      h * 0.45,
      Math.min(w, h) * 0.25,
      w * 0.5,
      h * 0.5,
      Math.max(w, h) * 0.72
    );
    vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vignette.addColorStop(1, 'rgba(8, 5, 4, 0.62)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, w, h);

    // Dynamic flickering stove firelight glow on wall & pot
    const heatLevel = state.nodes.still.heatLevel ?? 0;
    if (heatLevel > 0) {
      const flicker =
        1 + Math.sin(state.timeSec * 14) * 0.08 + Math.sin(state.timeSec * 23) * 0.05;
      const fireX = this.offsetX + STAGE_LAYOUT.still.cx * this.scale;
      const fireY = this.offsetY + 340 * this.scale;
      const radius = (heatLevel === 2 ? 250 : 170) * this.scale * flicker;
      const intensity = heatLevel === 2 ? 0.26 : 0.15;

      const fireGlow = ctx.createRadialGradient(fireX, fireY, 8 * this.scale, fireX, fireY, radius);
      fireGlow.addColorStop(0, `rgba(255, 138, 48, ${intensity})`);
      fireGlow.addColorStop(0.5, `rgba(234, 88, 12, ${intensity * 0.45})`);
      fireGlow.addColorStop(1, 'rgba(234, 88, 12, 0)');
      ctx.fillStyle = fireGlow;
      ctx.fillRect(0, 0, w, h);
    }

    // Ceiling iron girder beam
    ctx.fillStyle = '#181311';
    ctx.fillRect(0, 0, w, 12);
    ctx.fillStyle = '#382a22';
    ctx.fillRect(0, 12, w, 2);

    // Continuous exhaust flue extending seamlessly from viewport top to hood
    const hoodCenterScreenX = this.offsetX + STAGE_LAYOUT.diverter.x * this.scale;
    const hoodTopScreenY = this.offsetY + STAGE_LAYOUT.diverter.hoodTopY * this.scale;
    const ductW = Math.max(26, 60 * this.scale);
    if (hoodTopScreenY > 0) {
      const ductGrad = ctx.createLinearGradient(
        hoodCenterScreenX - ductW / 2,
        0,
        hoodCenterScreenX + ductW / 2,
        0
      );
      ductGrad.addColorStop(0, '#272d33');
      ductGrad.addColorStop(0.35, '#47515a');
      ductGrad.addColorStop(0.85, '#2b3137');
      ductGrad.addColorStop(1, '#1c2024');
      ctx.fillStyle = ductGrad;
      ctx.fillRect(hoodCenterScreenX - ductW / 2, 0, ductW, hoodTopScreenY + 4);
      ctx.strokeStyle = '#5f6b75';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(hoodCenterScreenX - ductW / 2, -2, ductW, hoodTopScreenY + 6);
    }

    // Continuous edge-to-edge heavy oak workbench aligned to STAGE_BENCH_Y
    const benchY = this.offsetY + STAGE_BENCH_Y * this.scale;
    const slabH = Math.max(20, 28 * this.scale);

    // Top depth shadow on wall just above bench
    const wallShadow = ctx.createLinearGradient(0, benchY - 12, 0, benchY);
    wallShadow.addColorStop(0, 'rgba(0, 0, 0, 0)');
    wallShadow.addColorStop(1, 'rgba(0, 0, 0, 0.35)');
    ctx.fillStyle = wallShadow;
    ctx.fillRect(0, benchY - 12, w, 12);

    // Oak plank face
    const oakGrad = ctx.createLinearGradient(0, benchY, 0, benchY + slabH);
    oakGrad.addColorStop(0, '#623d26');
    oakGrad.addColorStop(0.18, '#4d2f1d');
    oakGrad.addColorStop(1, '#341e12');
    ctx.fillStyle = oakGrad;
    ctx.fillRect(0, benchY, w, slabH);

    // Beveled top highlight
    ctx.fillStyle = '#8b5a3a';
    ctx.fillRect(0, benchY, w, 2);

    // Plank seam lines across full width
    ctx.strokeStyle = 'rgba(20, 10, 6, 0.35)';
    ctx.lineWidth = 1;
    const seamStep = Math.max(90, 140 * this.scale);
    for (let sx = (this.offsetX % seamStep) - seamStep; sx < w; sx += seamStep) {
      ctx.beginPath();
      ctx.moveTo(sx, benchY + 2);
      ctx.lineTo(sx, benchY + slabH);
      ctx.stroke();
    }

    // Under-bench dark cabinet extending seamlessly to bottom of viewport
    if (benchY + slabH < h) {
      const underGrad = ctx.createLinearGradient(0, benchY + slabH, 0, h);
      underGrad.addColorStop(0, '#1e120c');
      underGrad.addColorStop(0.3, '#160e0a');
      underGrad.addColorStop(1, '#100a07');
      ctx.fillStyle = underGrad;
      ctx.fillRect(0, benchY + slabH, w, h - (benchY + slabH));

      ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
      ctx.fillRect(0, benchY + slabH, w, 4);
    }
  }

  private drawExhaustHood(ctx: CanvasRenderingContext2D): void {
    const { x, hoodLeftX, hoodRightX, hoodTopY, hoodBottomY } = STAGE_LAYOUT.diverter;

    const hoodGrad = ctx.createLinearGradient(hoodLeftX, 0, hoodRightX, 0);
    hoodGrad.addColorStop(0, '#2c333a');
    hoodGrad.addColorStop(0.35, '#4b5560');
    hoodGrad.addColorStop(0.75, '#333b42');
    hoodGrad.addColorStop(1, '#20262b');

    ctx.fillStyle = hoodGrad;
    ctx.strokeStyle = '#6c7985';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x - 30, hoodTopY);
    ctx.lineTo(x + 30, hoodTopY);
    ctx.lineTo(hoodRightX, hoodBottomY);
    ctx.lineTo(hoodLeftX, hoodBottomY);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Inner dark intake rim
    ctx.fillStyle = '#14181b';
    ctx.fillRect(hoodLeftX + 6, hoodBottomY - 4, hoodRightX - hoodLeftX - 12, 4);

    // Label
    ctx.fillStyle = '#cbd5e1';
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('환풍구', x, (hoodTopY + hoodBottomY) / 2);
  }

  private drawFermenter(ctx: CanvasRenderingContext2D, state: SimState): void {
    const L = STAGE_LAYOUT.fermenter;
    const ferm = state.nodes.fermenter;
    const mass = getTotalLiquidMass(ferm.liquid);
    const fillRatio = Math.min(1, mass / ferm.capacity);

    // Iron stand legs reaching bench
    ctx.fillStyle = '#33241c';
    ctx.strokeStyle = '#5c4132';
    ctx.lineWidth = 1.5;
    ctx.fillRect(L.x + 14, L.y + L.h - 4, 18, L.legBottomY - (L.y + L.h - 4));
    ctx.strokeRect(L.x + 14, L.y + L.h - 4, 18, L.legBottomY - (L.y + L.h - 4));
    ctx.fillRect(L.x + L.w - 32, L.y + L.h - 4, 18, L.legBottomY - (L.y + L.h - 4));
    ctx.strokeRect(L.x + L.w - 32, L.y + L.h - 4, 18, L.legBottomY - (L.y + L.h - 4));

    // Oak & cutaway glass tank body
    const oakBodyGrad = ctx.createLinearGradient(L.x, 0, L.x + L.w, 0);
    oakBodyGrad.addColorStop(0, '#3e271a');
    oakBodyGrad.addColorStop(0.15, '#1d2428');
    oakBodyGrad.addColorStop(0.85, '#1b2226');
    oakBodyGrad.addColorStop(1, '#3a2418');

    ctx.fillStyle = oakBodyGrad;
    ctx.strokeStyle = '#9e734e';
    ctx.lineWidth = 4.5;
    this.roundRect(ctx, L.x, L.y, L.w, L.h, 14);
    ctx.fill();
    ctx.stroke();

    // Animated liquid inside fermenter
    if (fillRatio > 0.005) {
      const maxLiqH = L.h - 24;
      const liqH = maxLiqH * fillRatio;
      const bottomY = L.y + L.h - 7;
      const topY = bottomY - liqH;
      const metrics = calculateMetrics(ferm.liquid);

      const liqGrad = ctx.createLinearGradient(0, topY, 0, bottomY);
      if (metrics.acidity > 28) {
        liqGrad.addColorStop(0, 'rgba(234, 204, 92, 0.90)');
        liqGrad.addColorStop(1, 'rgba(186, 146, 46, 0.94)');
      } else {
        liqGrad.addColorStop(0, 'rgba(214, 144, 58, 0.90)');
        liqGrad.addColorStop(1, 'rgba(148, 86, 30, 0.95)');
      }

      ctx.save();
      this.roundRect(ctx, L.x + 5, L.y + 6, L.w - 10, L.h - 12, 10);
      ctx.clip();

      // Sine-wave surface path
      ctx.fillStyle = liqGrad;
      ctx.beginPath();
      ctx.moveTo(L.x + 4, bottomY + 4);
      ctx.lineTo(L.x + 4, topY);
      const amp = state.telemetry.co2Rate > 0.02 ? 2.6 : 1.1;
      for (let wx = L.x + 4; wx <= L.x + L.w - 4; wx += 12) {
        const wy = topY + Math.sin(wx * 0.065 + state.timeSec * 3.4) * amp;
        ctx.lineTo(wx, wy);
      }
      ctx.lineTo(L.x + L.w - 4, bottomY + 4);
      ctx.closePath();
      ctx.fill();

      // Active krausen foam bubbles on surface
      if (state.telemetry.co2Rate > 0.02) {
        ctx.fillStyle = 'rgba(255, 248, 226, 0.62)';
        for (let i = 0; i < 9; i++) {
          const fx = L.x + 16 + i * 19;
          const fy = topY + Math.sin(state.timeSec * 4 + i) * 2.2;
          const fr = 7 + (i % 3) * 2.5;
          ctx.beginPath();
          ctx.arc(fx, fy, fr, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }

    // Iron tank hoops & rivets over tank exterior
    const hoopYs = [L.y + 38, L.y + L.h - 44];
    for (const hy of hoopYs) {
      ctx.fillStyle = 'rgba(72, 62, 56, 0.85)';
      ctx.fillRect(L.x - 1, hy, L.w + 2, 8);
      ctx.fillStyle = '#a89a90';
      ctx.beginPath();
      ctx.arc(L.x + 10, hy + 4, 2.2, 0, Math.PI * 2);
      ctx.arc(L.x + L.w - 10, hy + 4, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Glass specular reflection streak
    ctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
    this.roundRect(ctx, L.x + 12, L.y + 18, 12, L.h - 36, 6);
    ctx.fill();

    // Hinged oak lid with brass handle
    ctx.save();
    ctx.translate(L.lidHingeX, L.lidHingeY);
    if (ferm.lidOpen) {
      ctx.rotate(-0.68);
    }
    const lidGrad = ctx.createLinearGradient(0, -18, 0, 0);
    lidGrad.addColorStop(0, '#a66f45');
    lidGrad.addColorStop(1, '#754929');
    ctx.fillStyle = lidGrad;
    ctx.strokeStyle = '#d49a6a';
    ctx.lineWidth = 2.5;
    this.roundRect(ctx, -4, -17, L.w + 8, 17, 5);
    ctx.fill();
    ctx.stroke();

    // Top brass handle
    ctx.strokeStyle = '#eab308';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(L.w / 2 - 18, -17);
    ctx.lineTo(L.w / 2 - 14, -24);
    ctx.lineTo(L.w / 2 + 14, -24);
    ctx.lineTo(L.w / 2 + 18, -17);
    ctx.stroke();

    // Hinge pin
    ctx.fillStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.arc(0, -2, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Equipment title clearly above fermenter
    ctx.fillStyle = '#f5e6d3';
    ctx.font = 'bold 17px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('1. 발효조', L.cx, ferm.lidOpen ? L.y - 44 : L.y - 36);

    // Translucent HUD card inside upper fermenter
    const cardX = L.x + 12;
    const cardY = L.y + 14;
    const cardW = L.w - 24;
    const cardH = mass >= 1 ? 74 : 44;

    ctx.fillStyle = 'rgba(13, 10, 8, 0.84)';
    ctx.strokeStyle = 'rgba(212, 154, 106, 0.55)';
    ctx.lineWidth = 1.5;
    this.roundRect(ctx, cardX, cardY, cardW, cardH, 9);
    ctx.fill();
    ctx.stroke();

    ctx.font = 'bold 16px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = '#f1f5f9';
    ctx.fillText(`${ferm.temperature.toFixed(1)}°C | ${Math.round(mass)}g`, L.cx, cardY + 20);

    if (mass >= 1) {
      const estimatedUsedSugar = (ferm.liquid.ethanol + ferm.liquid.acidity / 1.15) / 0.52;
      const totalSugar = ferm.liquid.flavor + estimatedUsedSugar;
      const progressPct =
        totalSugar > 0.1 ? Math.min(100, Math.round((estimatedUsedSugar / totalSugar) * 100)) : 0;

      const isOxidizing = Boolean(ferm.lidOpen && ferm.liquid.acidity >= 1);
      const isDone = !isOxidizing && progressPct >= 85;

      ctx.font = 'bold 14px sans-serif';
      if (isOxidizing) {
        ctx.fillStyle = '#fde047';
        ctx.fillText(`산화 · 산도 ${ferm.liquid.acidity.toFixed(0)}g`, L.cx, cardY + 42);
      } else if (isDone) {
        ctx.fillStyle = '#4ade80';
        ctx.fillText(`발효 완료 (${progressPct}%)`, L.cx, cardY + 42);
      } else {
        ctx.fillStyle = '#93c5fd';
        ctx.fillText(`발효 ${progressPct}% · EtOH ${ferm.liquid.ethanol.toFixed(0)}g`, L.cx, cardY + 42);
      }

      // Progress track
      const barX = cardX + 10;
      const barY = cardY + 56;
      const barW = cardW - 20;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      this.roundRect(ctx, barX, barY, barW, 10, 5);
      ctx.fill();

      if (progressPct > 0) {
        ctx.fillStyle = isDone ? '#22c55e' : isOxidizing ? '#eab308' : '#38bdf8';
        this.roundRect(ctx, barX, barY, Math.max(8, (barW * progressPct) / 100), 10, 5);
        ctx.fill();
      }
    }

    // Bench-front lid status badge
    ctx.font = 'bold 14px sans-serif';
    ctx.fillStyle = ferm.lidOpen ? '#fbbf24' : '#86efac';
    ctx.fillText(ferm.lidOpen ? '뚜껑 열림 · 산화' : '뚜껑 닫힘 · 발효', L.cx, STAGE_BENCH_Y + 14);
  }

  private drawStillAndStove(ctx: CanvasRenderingContext2D, state: SimState): void {
    const L = STAGE_LAYOUT.still;
    const still = state.nodes.still;
    const mass = getTotalLiquidMass(still.liquid);
    const fillRatio = Math.min(1, mass / still.capacity);
    const heatIdx = still.heatLevel ?? 0;

    // Cast-iron wood stove base
    const stoveGrad = ctx.createLinearGradient(L.stoveX, L.stoveY, L.stoveX + L.stoveW, L.stoveY);
    stoveGrad.addColorStop(0, '#2a2422');
    stoveGrad.addColorStop(0.5, '#3b3330');
    stoveGrad.addColorStop(1, '#221d1b');
    ctx.fillStyle = stoveGrad;
    ctx.strokeStyle = '#63564f';
    ctx.lineWidth = 2.5;
    this.roundRect(ctx, L.stoveX, L.stoveY, L.stoveW, L.stoveH, 8);
    ctx.fill();
    ctx.stroke();

    // Arched firebox opening
    ctx.fillStyle = heatIdx > 0 ? '#3f160a' : '#13100f';
    ctx.strokeStyle = '#524640';
    ctx.lineWidth = 2;
    this.roundRect(ctx, L.fireboxX, L.fireboxY, L.fireboxW, L.fireboxH, 10);
    ctx.fill();
    ctx.stroke();

    // Charred firewood logs & ember glow inside firebox
    ctx.fillStyle = '#3b2419';
    this.roundRect(ctx, L.fireboxX + 16, L.fireboxY + L.fireboxH - 12, 44, 8, 3);
    ctx.fill();
    this.roundRect(ctx, L.fireboxX + 54, L.fireboxY + L.fireboxH - 10, 48, 8, 3);
    ctx.fill();

    if (heatIdx > 0) {
      const ember = ctx.createRadialGradient(
        L.cx,
        L.fireboxY + L.fireboxH - 8,
        6,
        L.cx,
        L.fireboxY + L.fireboxH - 14,
        62
      );
      ember.addColorStop(0, heatIdx === 2 ? 'rgba(255, 195, 70, 0.72)' : 'rgba(249, 115, 22, 0.5)');
      ember.addColorStop(1, 'rgba(249, 115, 22, 0)');
      ctx.fillStyle = ember;
      ctx.fillRect(L.fireboxX + 2, L.fireboxY + 2, L.fireboxW - 4, L.fireboxH - 4);
    }

    // Copper alembic pot still body & onion dome
    const copperGrad = ctx.createLinearGradient(L.potX, L.potY, L.potX + L.potW, L.potY + L.potH);
    copperGrad.addColorStop(0, '#e39658');
    copperGrad.addColorStop(0.35, '#c77337');
    copperGrad.addColorStop(0.75, '#9d5121');
    copperGrad.addColorStop(1, '#713714');

    ctx.fillStyle = copperGrad;
    ctx.strokeStyle = '#f5be8a';
    ctx.lineWidth = 2.8;

    // Pot body
    this.roundRect(ctx, L.potX, L.potY, L.potW, L.potH, 26);
    ctx.fill();
    ctx.stroke();

    // Onion dome & swan neck base
    ctx.beginPath();
    ctx.moveTo(L.cx - 52, L.potY);
    ctx.quadraticCurveTo(L.cx - 46, L.domeTopY + 12, L.cx - 16, L.domeTopY);
    ctx.lineTo(L.cx + 16, L.domeTopY);
    ctx.quadraticCurveTo(L.cx + 46, L.domeTopY + 12, L.cx + 52, L.potY);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Specular copper highlight on left shoulder
    ctx.fillStyle = 'rgba(255, 232, 200, 0.16)';
    this.roundRect(ctx, L.potX + 12, L.potY + 14, 14, L.potH - 32, 7);
    ctx.fill();

    // Copper collar rivets
    ctx.fillStyle = '#fde68a';
    for (let i = -3; i <= 3; i++) {
      ctx.beginPath();
      ctx.arc(L.cx + i * 22, L.potY + 8, 2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Recessed glass sight window
    ctx.fillStyle = 'rgba(17, 13, 12, 0.88)';
    ctx.strokeStyle = '#e5a973';
    ctx.lineWidth = 2.2;
    this.roundRect(ctx, L.sightX, L.sightY, L.sightW, L.sightH, 12);
    ctx.fill();
    ctx.stroke();

    if (fillRatio > 0.005) {
      const maxLiqH = L.sightH - 8;
      const liqH = maxLiqH * fillRatio;
      const bottomY = L.sightY + L.sightH - 4;
      const topY = bottomY - liqH;

      ctx.save();
      this.roundRect(ctx, L.sightX + 3, L.sightY + 3, L.sightW - 6, L.sightH - 6, 9);
      ctx.clip();

      ctx.fillStyle =
        still.temperature > 85 ? 'rgba(110, 62, 34, 0.94)' : 'rgba(218, 145, 58, 0.90)';
      ctx.beginPath();
      ctx.moveTo(L.sightX + 2, bottomY + 4);
      ctx.lineTo(L.sightX + 2, topY);
      const waveAmp = still.temperature > 55 ? 2.5 : 0.9;
      for (let wx = L.sightX + 2; wx <= L.sightX + L.sightW - 2; wx += 10) {
        ctx.lineTo(wx, topY + Math.sin(wx * 0.09 + state.timeSec * 5.2) * waveAmp);
      }
      ctx.lineTo(L.sightX + L.sightW - 2, bottomY + 4);
      ctx.closePath();
      ctx.fill();

      // Simmering bubbles near surface when hot
      if (still.temperature >= 60 && liqH > 14) {
        ctx.fillStyle = 'rgba(255, 240, 200, 0.52)';
        for (let b = 0; b < 5; b++) {
          const bx = L.sightX + 18 + b * 25;
          const by =
            bottomY - ((state.timeSec * 36 + b * 21) % Math.max(12, liqH - 4));
          ctx.beginPath();
          ctx.arc(bx, by, 2.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }

    // Equipment title on pot dome/collar
    ctx.fillStyle = '#fff7ed';
    ctx.font = 'bold 16px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('2. 구리 증류기', L.cx, L.potY + 21);

    // Crisp temp/mass & MeOH/EtOH pills inside upper sight glass
    ctx.fillStyle = 'rgba(12, 9, 8, 0.78)';
    this.roundRect(ctx, L.sightX + 8, L.sightY + 7, L.sightW - 16, mass >= 1 ? 42 : 24, 7);
    ctx.fill();

    ctx.font = 'bold 15px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = still.temperature > 85 ? '#fca5a5' : '#fef3c7';
    ctx.fillText(`${still.temperature.toFixed(1)}°C | ${Math.round(mass)}g`, L.cx, L.sightY + 19);

    if (mass >= 1) {
      ctx.font = 'bold 12px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = still.liquid.methanol >= 0.4 ? '#86efac' : '#fde68a';
      ctx.fillText(
        `MeOH ${still.liquid.methanol.toFixed(1)} · EtOH ${still.liquid.ethanol.toFixed(0)}`,
        L.cx,
        L.sightY + 38
      );
    }

    // Bench-front heat badge
    const heatNames = ['꺼짐', '약불', '강불'];
    ctx.font = 'bold 14px sans-serif';
    ctx.fillStyle = heatIdx === 2 ? '#fca5a5' : heatIdx === 1 ? '#fdba74' : '#94a3b8';
    ctx.fillText(`화력: ${heatNames[heatIdx]}`, L.cx, STAGE_BENCH_Y + 14);
  }

  private drawPipesAndValve(ctx: CanvasRenderingContext2D, state: SimState): void {
    const T = STAGE_LAYOUT.transfer;
    const S = STAGE_LAYOUT.still;
    const D = STAGE_LAYOUT.diverter;
    const C = STAGE_LAYOUT.condenser;

    // 1. Fermenter -> Still brass transfer pipe
    ctx.strokeStyle = '#5c4b3f';
    ctx.lineWidth = 14;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(T.startX, T.y);
    ctx.lineTo(T.endX, T.y);
    ctx.stroke();

    ctx.strokeStyle = '#8b735b';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(T.startX, T.y);
    ctx.lineTo(T.endX, T.y);
    ctx.stroke();

    if (state.fermenterToStillValve && state.telemetry.transferRate > 0.05) {
      ctx.save();
      ctx.strokeStyle = 'rgba(245, 178, 72, 0.92)';
      ctx.lineWidth = 6;
      ctx.setLineDash([10, 8]);
      ctx.lineDashOffset = -state.timeSec * 48;
      ctx.beginPath();
      ctx.moveTo(T.startX + 4, T.y);
      ctx.lineTo(T.endX - 4, T.y);
      ctx.stroke();
      ctx.restore();
    }

    // Spoked handwheel transfer valve
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.arc(T.valveX, T.valveY, T.valveRadius + 2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = state.fermenterToStillValve ? '#16a34a' : '#dc2626';
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(T.valveX, T.valveY, 17, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Valve wheel spokes
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(T.valveX - 10, T.valveY);
    ctx.lineTo(T.valveX + 10, T.valveY);
    ctx.moveTo(T.valveX, T.valveY - 10);
    ctx.lineTo(T.valveX, T.valveY + 10);
    ctx.stroke();

    ctx.fillStyle = state.fermenterToStillValve ? '#86efac' : '#fca5a5';
    ctx.font = 'bold 14px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(state.fermenterToStillValve ? '이송 ON' : '이송 OFF', T.valveX, T.valveY + 34);

    // 2. Copper swan neck vapor pipe from Still dome -> T-Diverter
    ctx.strokeStyle = '#b8642d';
    ctx.lineWidth = 16;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(S.cx, S.domeTopY);
    ctx.lineTo(S.cx, D.pipeTopY);
    ctx.lineTo(D.x, D.pipeTopY);
    ctx.stroke();

    // Branch A: Up to exhaust hood
    ctx.strokeStyle = state.diverter === 'vent' ? '#94a3b8' : '#475569';
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.moveTo(D.x, D.pipeTopY);
    ctx.lineTo(D.x, D.hoodBottomY);
    ctx.stroke();

    // Branch B: Right to condenser
    ctx.strokeStyle = state.diverter === 'condenser' ? '#cbd5e1' : '#475569';
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.moveTo(D.x, D.pipeTopY);
    ctx.lineTo(D.condenserEntryX, D.pipeTopY);
    ctx.lineTo(D.condenserEntryX, C.y);
    ctx.stroke();

    // Animated vapor flow dashes inside active pipe
    const { methanolVaporRate, ethanolVaporRate, scorchRate } = state.telemetry;
    const totalVapor = methanolVaporRate + ethanolVaporRate + scorchRate;
    if (totalVapor > 0.02) {
      let vaporColor = 'rgba(247, 201, 72, 0.88)';
      if (scorchRate > 0.08) vaporColor = 'rgba(40, 34, 30, 0.92)';
      else if (methanolVaporRate > ethanolVaporRate) vaporColor = 'rgba(92, 230, 122, 0.88)';

      ctx.save();
      ctx.strokeStyle = vaporColor;
      ctx.lineWidth = 7;
      ctx.setLineDash([12, 10]);
      ctx.lineDashOffset = -state.timeSec * 65;
      ctx.beginPath();
      ctx.moveTo(S.cx, S.domeTopY);
      ctx.lineTo(S.cx, D.pipeTopY);
      ctx.lineTo(D.x, D.pipeTopY);
      if (state.diverter === 'vent') {
        ctx.lineTo(D.x, D.hoodBottomY);
      } else {
        ctx.lineTo(D.condenserEntryX, D.pipeTopY);
        ctx.lineTo(D.condenserEntryX, C.y);
      }
      ctx.stroke();
      ctx.restore();
    }

    // Large brass dial diverter T-valve
    ctx.fillStyle = '#1e293b';
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.arc(D.x, D.y, 21, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Bright pointer arrow indicating active route
    ctx.strokeStyle = '#fbbf24';
    ctx.fillStyle = '#fbbf24';
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.moveTo(D.x, D.y);
    if (state.diverter === 'vent') {
      ctx.lineTo(D.x, D.y - 16);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(D.x, D.y - 20);
      ctx.lineTo(D.x - 5, D.y - 11);
      ctx.lineTo(D.x + 5, D.y - 11);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.lineTo(D.x + 16, D.y);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(D.x + 20, D.y);
      ctx.lineTo(D.x + 11, D.y - 5);
      ctx.lineTo(D.x + 11, D.y + 5);
      ctx.closePath();
      ctx.fill();
    }

    // Diverter status pill cleanly below valve
    const pillText = state.diverter === 'vent' ? '↑ 환풍' : '→ 코일';
    ctx.fillStyle = 'rgba(20, 14, 10, 0.88)';
    ctx.strokeStyle = state.diverter === 'vent' ? '#94a3b8' : '#38bdf8';
    ctx.lineWidth = 1.5;
    this.roundRect(ctx, D.x - 36, D.y + 26, 72, 22, 11);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = state.diverter === 'vent' ? '#fde68a' : '#bae6fd';
    ctx.font = 'bold 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(pillText, D.x, D.y + 37);
  }

  private drawCondenser(ctx: CanvasRenderingContext2D, state: SimState): void {
    const L = STAGE_LAYOUT.condenser;
    const B = STAGE_LAYOUT.bottler;

    // Iron stand legs from condenser bottom to bench
    ctx.strokeStyle = '#57534e';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(L.x + 18, L.bottomY);
    ctx.lineTo(L.x + 14, L.legBottomY);
    ctx.moveTo(L.x + L.w - 18, L.bottomY);
    ctx.lineTo(L.x + L.w - 14, L.legBottomY);
    ctx.moveTo(L.x + 16, L.bottomY + 34);
    ctx.lineTo(L.x + L.w - 16, L.bottomY + 34);
    ctx.stroke();

    // Elevated glass cold-water bath
    const iceGrad = ctx.createLinearGradient(L.x, L.y, L.x, L.bottomY);
    iceGrad.addColorStop(0, 'rgba(125, 211, 252, 0.22)');
    iceGrad.addColorStop(0.5, 'rgba(56, 189, 248, 0.30)');
    iceGrad.addColorStop(1, 'rgba(14, 116, 144, 0.36)');
    ctx.fillStyle = iceGrad;
    ctx.strokeStyle = '#7dd3fc';
    ctx.lineWidth = 2.8;
    this.roundRect(ctx, L.x, L.y, L.w, L.h, 12);
    ctx.fill();
    ctx.stroke();

    // Water surface meniscus sheen
    ctx.strokeStyle = 'rgba(224, 242, 254, 0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(L.x + 8, L.y + 14);
    ctx.lineTo(L.x + L.w - 8, L.y + 14);
    ctx.stroke();

    // Smooth helical Bezier copper cooling coil
    const coilTop = L.y + 22;
    const coilTurns = 4;
    const turnH = (L.h - 48) / coilTurns;

    // Back coil segments (darker shadow for depth)
    ctx.strokeStyle = '#8b451c';
    ctx.lineWidth = 6.5;
    ctx.lineCap = 'round';
    for (let i = 0; i < coilTurns; i++) {
      const y0 = coilTop + i * turnH;
      const yMid = y0 + turnH * 0.5;
      ctx.beginPath();
      ctx.moveTo(L.cx - 34, yMid);
      ctx.bezierCurveTo(L.cx - 34, y0, L.cx + 34, y0, L.cx + 34, yMid);
      ctx.stroke();
    }

    // Front coil segments (bright copper)
    ctx.strokeStyle = '#e09153';
    ctx.lineWidth = 7.5;
    for (let i = 0; i < coilTurns; i++) {
      const yMid = coilTop + i * turnH + turnH * 0.5;
      const y1 = coilTop + (i + 1) * turnH;
      ctx.beginPath();
      ctx.moveTo(L.cx + 34, yMid);
      ctx.bezierCurveTo(L.cx + 34, y1, L.cx - 34, y1, L.cx - 34, yMid + turnH * 0.5);
      ctx.stroke();
    }

    // Entry & exit copper stubs
    ctx.strokeStyle = '#d98a4e';
    ctx.lineWidth = 7.5;
    ctx.beginPath();
    ctx.moveTo(L.cx, L.y);
    ctx.lineTo(L.cx, coilTop + 6);
    ctx.moveTo(L.cx - 34, coilTop + coilTurns * turnH);
    ctx.lineTo(L.coilExitX, L.coilExitY);
    ctx.stroke();

    // Drain pipe from condenser exit -> bottle mouth
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 9;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(L.coilExitX, L.coilExitY);
    ctx.lineTo(B.cx, L.coilExitY);
    ctx.lineTo(B.cx, B.drainTopY);
    ctx.stroke();

    // Temperature badge on stand
    ctx.fillStyle = 'rgba(12, 22, 34, 0.85)';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.5;
    this.roundRect(ctx, L.cx - 38, L.bottomY + 14, 76, 26, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#bae6fd';
    ctx.font = 'bold 14px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${state.nodes.condenser.temperature.toFixed(1)}°C`, L.cx, L.bottomY + 27);

    // Bench-front label
    ctx.fillStyle = '#f5e6d3';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText('3. 냉각 코일', L.cx, STAGE_BENCH_Y + 14);
  }

  private drawBottler(ctx: CanvasRenderingContext2D, state: SimState): void {
    const L = STAGE_LAYOUT.bottler;
    const bottler = state.nodes.bottler;
    const mass = getTotalLiquidMass(bottler.liquid);
    const fillRatio = Math.min(1, mass / 220);

    // Sculpted glass apothecary bottle path
    const traceBottlePath = (): void => {
      ctx.beginPath();
      ctx.moveTo(L.neckX, L.neckY);
      ctx.lineTo(L.neckX + L.neckW, L.neckY);
      ctx.lineTo(L.neckX + L.neckW, L.neckY + L.neckH);
      ctx.bezierCurveTo(
        L.neckX + L.neckW,
        L.shoulderBottomY - 6,
        L.bodyX + L.bodyW,
        L.neckY + L.neckH + 6,
        L.bodyX + L.bodyW,
        L.shoulderBottomY
      );
      ctx.lineTo(L.bodyX + L.bodyW, L.bodyY + L.bodyH - 12);
      ctx.quadraticCurveTo(
        L.bodyX + L.bodyW,
        L.bodyY + L.bodyH,
        L.bodyX + L.bodyW - 12,
        L.bodyY + L.bodyH
      );
      ctx.lineTo(L.bodyX + 12, L.bodyY + L.bodyH);
      ctx.quadraticCurveTo(
        L.bodyX,
        L.bodyY + L.bodyH,
        L.bodyX,
        L.bodyY + L.bodyH - 12
      );
      ctx.lineTo(L.bodyX, L.shoulderBottomY);
      ctx.bezierCurveTo(
        L.bodyX,
        L.neckY + L.neckH + 6,
        L.neckX,
        L.shoulderBottomY - 6,
        L.neckX,
        L.neckY + L.neckH
      );
      ctx.closePath();
    };

    ctx.fillStyle = 'rgba(26, 35, 42, 0.80)';
    traceBottlePath();
    ctx.fill();

    // Liquid inside bottle clipped cleanly
    if (fillRatio > 0.005) {
      const maxH = L.bodyH + 14;
      const liqH = maxH * fillRatio;
      const bottomY = L.bodyY + L.bodyH;
      const topY = bottomY - liqH;
      const metrics = calculateMetrics(bottler.liquid);

      let color = 'rgba(246, 224, 155, 0.90)';
      if (metrics.toxicity >= 35) color = 'rgba(92, 230, 122, 0.86)';
      else if (metrics.scorch >= 30) color = 'rgba(115, 72, 42, 0.92)';

      ctx.save();
      traceBottlePath();
      ctx.clip();
      ctx.fillStyle = color;
      ctx.fillRect(L.bodyX, topY, L.bodyW, liqH + 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
      ctx.fillRect(L.bodyX, topY, L.bodyW, 2.5);
      ctx.restore();
    }

    // Bottle rim & glass outline
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2.8;
    traceBottlePath();
    ctx.stroke();

    // Bottle lip ring
    ctx.fillStyle = '#e2e8f0';
    this.roundRect(ctx, L.neckX - 3, L.neckY - 3, L.neckW + 6, 6, 3);
    ctx.fill();

    // Specular glass highlight on bottle body
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    this.roundRect(ctx, L.bodyX + 10, L.bodyY + 8, 8, L.bodyH - 20, 4);
    ctx.fill();

    const preview = evaluateSpirit(bottler.liquid);

    // Floating live preview card above bottle
    ctx.fillStyle = 'rgba(17, 12, 10, 0.86)';
    ctx.strokeStyle = mass >= 5 ? '#d98a4e' : 'rgba(148, 163, 184, 0.4)';
    ctx.lineWidth = 1.8;
    this.roundRect(ctx, L.previewX, L.previewY, L.previewW, L.previewH, 11);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f5e6d3';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText('4. 병입구', L.cx, L.previewY + 18);

    if (mass >= 5) {
      let previewColor = '#fde68a';
      if (preview.category === 'toxic') previewColor = '#86efac';
      else if (preview.category === 'smoky') previewColor = '#fca5a5';
      else if (preview.category === 'juice' || preview.category === 'vinegar') {
        previewColor = '#e2e8f0';
      }

      ctx.font = 'bold 14px sans-serif';
      ctx.fillStyle = previewColor;
      ctx.fillText(preview.name, L.cx, L.previewY + 42);

      ctx.font = 'bold 12px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText(
        `ABV ${preview.metrics.abv.toFixed(0)}% · ${preview.bottleCount}병`,
        L.cx,
        L.previewY + 62
      );

      ctx.font = 'bold 11px sans-serif';
      ctx.fillStyle = '#fbbf24';
      ctx.fillText('탭하여 병입', L.cx, L.previewY + 80);
    } else {
      ctx.font = '13px sans-serif';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText('증류액 대기 중', L.cx, L.previewY + 54);
    }

    // Bench-front volume & bottle count
    ctx.font = 'bold 14px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = '#fde68a';
    ctx.fillText(`${Math.round(mass)} mL · ${preview.bottleCount}병`, L.cx, STAGE_BENCH_Y + 14);
  }

  private drawTapRipples(ctx: CanvasRenderingContext2D): void {
    for (const r of this.tapRipples) {
      const p = r.age / r.maxAge;
      const alpha = Math.max(0, 1 - p);
      const radius = 12 + p * 34;

      ctx.save();
      ctx.strokeStyle = r.color;
      ctx.globalAlpha = alpha * 0.85;
      ctx.lineWidth = 3 * (1 - p * 0.5);
      ctx.beginPath();
      ctx.arc(r.x, r.y, radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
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

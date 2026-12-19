import { BLOCK_CATALOG, type BlockKind } from '../data/catalog.ts';
import { calculateMetrics, evaluateSpirit } from '../data/spirits.ts';
import { getCellIndex, type GridCellEnv } from '../sim/environment.ts';
import type { GridBlock, GridSimState } from '../sim/gridEngine.ts';
import { getTotalLiquidMass } from '../sim/thermodynamics.ts';

export type GridMode = 'operate' | 'build' | 'pipe';

export type GridHitResult =
  | { kind: 'pipe'; pipeId: string }
  | { kind: 'cell'; col: number; row: number; blockId: string | null };

export interface GridRenderOptions {
  mode: GridMode;
  selectedBlockId: string | null;
  selectedPipeId: string | null;
  pendingBuildKind: BlockKind | null;
  movingBlockId: string | null;
  removingMode?: boolean;
  pipeSourceId: string | null;
  showEnvOverlay: boolean;
}

interface CellRect {
  col: number;
  row: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface PipeHit {
  pipeId: string;
  x: number;
  y: number;
  r: number;
}

interface TapRipple {
  x: number;
  y: number;
  age: number;
  maxAge: number;
  color: string;
}

export class GridCanvasRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private topHudEl?: HTMLElement;
  private bottomControlsEl?: HTMLElement;

  private brickPattern: CanvasPattern | null = null;
  private tapRipples: TapRipple[] = [];
  private pipeHits: PipeHit[] = [];

  private viewW = 844;
  private viewH = 390;
  private dpr = 1;

  private cols = 4;
  private rows = 2;
  private gridX = 0;
  private gridY = 0;
  private cellW = 120;
  private cellH = 100;
  private gap = 8;
  private lastBlocks: GridBlock[] = [];

  constructor(canvas: HTMLCanvasElement, topHudEl?: HTMLElement, bottomControlsEl?: HTMLElement) {
    this.canvas = canvas;
    this.topHudEl = topHudEl;
    this.bottomControlsEl = bottomControlsEl;

    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Failed to acquire 2D canvas context');
    }
    this.ctx = context;
    this.brickPattern = this.createBrickPattern();
    this.resize();
  }

  resetEffects(): void {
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

  private createBrickPattern(): CanvasPattern | null {
    const off = document.createElement('canvas');
    off.width = 96;
    off.height = 48;
    const octx = off.getContext('2d');
    if (!octx) return null;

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

  private computeGridMetrics(cols: number, rows: number): void {
    this.cols = cols;
    this.rows = rows;

    const canvasRect = this.canvas.getBoundingClientRect();
    let safeTop = 44;
    if (this.topHudEl) {
      const r = this.topHudEl.getBoundingClientRect();
      if (r.height > 0) safeTop = Math.max(38, r.bottom - canvasRect.top + 8);
    }

    let safeBottomMargin = 68;
    if (this.bottomControlsEl) {
      const children = Array.from(this.bottomControlsEl.children).filter(
        (el) => !el.classList.contains('hidden') && el.getBoundingClientRect().height > 0
      );
      if (children.length > 0) {
        let minTop = canvasRect.bottom;
        for (const ch of children) {
          minTop = Math.min(minTop, ch.getBoundingClientRect().top);
        }
        safeBottomMargin = Math.max(66, canvasRect.bottom - minTop + 18);
      }
    }

    const safeLeft = 14;
    const safeRight = this.viewW - 14;
    const safeBottom = this.viewH - safeBottomMargin;
    const safeW = Math.max(240, safeRight - safeLeft);
    const safeH = Math.max(120, safeBottom - safeTop);

    // Tightly framed rectangular slots with comfortable gap
    const estGap = Math.max(6, Math.min(12, Math.floor((safeW / cols) * 0.065)));
    const maxCellWByWidth = (safeW - estGap * (cols - 1)) / cols;
    const maxCellHByHeight = (safeH - estGap * (rows - 1)) / rows;

    let cellW = Math.min(maxCellWByWidth, maxCellHByHeight * 1.28);
    let cellH = Math.min(maxCellHByHeight, cellW / 1.08);
    if (cellH < 72) {
      cellH = Math.max(60, maxCellHByHeight);
      cellW = Math.min(maxCellWByWidth, cellH * 1.38);
    }

    this.gap = estGap;
    this.cellW = cellW;
    this.cellH = cellH;

    const totalW = cols * cellW + (cols - 1) * estGap;
    const totalH = rows * cellH + (rows - 1) * estGap;
    this.gridX = safeLeft + (safeW - totalW) / 2;
    this.gridY = safeTop + (safeH - totalH) / 2;
  }

  private getCellRect(col: number, row: number): CellRect {
    return {
      col,
      row,
      x: this.gridX + col * (this.cellW + this.gap),
      y: this.gridY + row * (this.cellH + this.gap),
      w: this.cellW,
      h: this.cellH,
    };
  }

  hitTest(clientX: number, clientY: number, options: GridRenderOptions): GridHitResult | null {
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;

    // 1. Check clickable pipe midpoint badges first
    for (let i = this.pipeHits.length - 1; i >= 0; i--) {
      const hit = this.pipeHits[i];
      if (Math.hypot(x - hit.x, y - hit.y) <= hit.r) {
        return { kind: 'pipe', pipeId: hit.pipeId };
      }
    }

    // 2. Check grid cells (ignore tiny gaps cleanly by snapping within half-gap if inside grid)
    for (let row = 0; row < this.rows; row++) {
      for (let col = 0; col < this.cols; col++) {
        const cr = this.getCellRect(col, row);
        const pad = options.mode === 'build' ? this.gap * 0.45 : this.gap * 0.25;
        if (x >= cr.x - pad && x <= cr.x + cr.w + pad && y >= cr.y - pad && y <= cr.y + cr.h + pad) {
          const blk = this.lastBlocks.find((b) => b.col === col && b.row === row);
          return { kind: 'cell', col, row, blockId: blk?.id ?? null };
        }
      }
    }

    return null;
  }

  triggerTapFeedback(clientX: number, clientY: number, color = '#fbbf24'): void {
    const rect = this.canvas.getBoundingClientRect();
    this.tapRipples.push({
      x: clientX - rect.left,
      y: clientY - rect.top,
      age: 0,
      maxAge: 0.35,
      color,
    });
  }

  render(state: GridSimState, dt: number, options: GridRenderOptions): void {
    this.resize();
    this.computeGridMetrics(state.cols, state.rows);
    this.lastBlocks = state.blocks;
    this.pipeHits = [];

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

    // 1. Full-bleed warehouse background & timber floor
    this.drawFullViewportBackground(ctx, state);

    // 2. Grid frame / structural beams & recessed bay cells
    this.drawGridBays(ctx, state, options);

    // 3. Pipes behind/along bays (drawn before midpoint pills, after bays)
    this.drawPipes(ctx, state, options, false);

    // 4. Blocks inside their cells
    for (const block of state.blocks) {
      const cr = this.getCellRect(block.col, block.row);
      const cellEnv = state.env[getCellIndex(block.col, block.row, state.cols)];
      this.drawBlock(ctx, block, cellEnv, cr, state, options);
    }

    // 5. Env overlay badges (temperature / fume) on top so always readable
    if (options.showEnvOverlay || options.mode === 'build') {
      this.drawEnvOverlay(ctx, state, options.showEnvOverlay ? 1.0 : 0.45);
    }

    // 6. Pipe midpoint pills on top for clear visibility & tapping
    this.drawPipes(ctx, state, options, true);

    // 7. Interactive tap/slot highlight borders
    this.drawSlotHighlights(ctx, state, options);

    // 8. Tap ripples
    this.drawTapRipples(ctx);

    ctx.restore();
  }

  private drawFullViewportBackground(ctx: CanvasRenderingContext2D, state: GridSimState): void {
    const w = this.viewW;
    const h = this.viewH;

    if (this.brickPattern) {
      ctx.fillStyle = this.brickPattern;
      ctx.fillRect(0, 0, w, h);
    } else {
      ctx.fillStyle = '#231712';
      ctx.fillRect(0, 0, w, h);
    }

    // Overhead warm pendant wash
    const wash = ctx.createRadialGradient(w * 0.5, this.gridY * 0.5, 20, w * 0.5, h * 0.45, Math.max(w, h) * 0.65);
    wash.addColorStop(0, 'rgba(255, 192, 112, 0.14)');
    wash.addColorStop(1, 'rgba(10, 7, 5, 0.58)');
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, w, h);

    // Dynamic flickering fire glow from any lit stoves
    for (const block of state.blocks) {
      if (block.kind !== 'stove' || (block.heatLevel ?? 0) <= 0) continue;
      const cr = this.getCellRect(block.col, block.row);
      const cx = cr.x + cr.w * 0.5;
      const cy = cr.y + cr.h * 0.5;
      const flicker = 1 + Math.sin(state.timeSec * 13 + block.col) * 0.08;
      const radius = cr.w * ((block.heatLevel ?? 0) === 2 ? 1.9 : 1.3) * flicker;
      const glow = ctx.createRadialGradient(cx, cy, 4, cx, cy, radius);
      glow.addColorStop(0, (block.heatLevel ?? 0) === 2 ? 'rgba(255,130,45,0.28)' : 'rgba(245,140,55,0.16)');
      glow.addColorStop(1, 'rgba(234,88,12,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);
    }

    // Continuous heavy timber floor / workbench directly below bottom row
    const totalH = this.rows * this.cellH + (this.rows - 1) * this.gap;
    const benchY = this.gridY + totalH + 4;
    const slabH = Math.max(18, Math.min(26, this.cellH * 0.2));

    const oakGrad = ctx.createLinearGradient(0, benchY, 0, benchY + slabH);
    oakGrad.addColorStop(0, '#623d26');
    oakGrad.addColorStop(0.25, '#4b2d1b');
    oakGrad.addColorStop(1, '#2f1b10');
    ctx.fillStyle = oakGrad;
    ctx.fillRect(0, benchY, w, slabH);

    ctx.fillStyle = '#8d5b3b';
    ctx.fillRect(0, benchY, w, 2);

    ctx.strokeStyle = 'rgba(18, 9, 5, 0.35)';
    ctx.lineWidth = 1;
    for (let sx = 0; sx < w; sx += 110) {
      ctx.beginPath();
      ctx.moveTo(sx, benchY + 2);
      ctx.lineTo(sx, benchY + slabH);
      ctx.stroke();
    }

    if (benchY + slabH < h) {
      ctx.fillStyle = '#140d09';
      ctx.fillRect(0, benchY + slabH, w, h - (benchY + slabH));
    }

    // Subtle mezzanine timber shelf divider between row 0 and row 1
    if (this.rows >= 2) {
      const shelfY = this.gridY + this.cellH + this.gap * 0.5 - 3;
      const totalW = this.cols * this.cellW + (this.cols - 1) * this.gap;
      ctx.fillStyle = '#3d281b';
      ctx.fillRect(this.gridX - 8, shelfY, totalW + 16, 6);
      ctx.fillStyle = '#6c4932';
      ctx.fillRect(this.gridX - 8, shelfY, totalW + 16, 1.5);
    }
  }

  private drawGridBays(
    ctx: CanvasRenderingContext2D,
    state: GridSimState,
    options: GridRenderOptions
  ): void {
    const totalW = this.cols * this.cellW + (this.cols - 1) * this.gap;
    const totalH = this.rows * this.cellH + (this.rows - 1) * this.gap;

    // Outer warehouse frame surround
    ctx.fillStyle = 'rgba(12, 8, 6, 0.35)';
    ctx.strokeStyle = 'rgba(148, 108, 72, 0.35)';
    ctx.lineWidth = 2;
    this.roundRect(ctx, this.gridX - 8, this.gridY - 8, totalW + 16, totalH + 14, 12);
    ctx.fill();
    ctx.stroke();

    for (let row = 0; row < this.rows; row++) {
      for (let col = 0; col < this.cols; col++) {
        const cr = this.getCellRect(col, row);
        const cell = state.env[getCellIndex(col, row, state.cols)];

        // Recessed bay slot
        ctx.fillStyle = 'rgba(18, 12, 9, 0.52)';
        ctx.strokeStyle =
          options.mode === 'build' ? 'rgba(217, 152, 88, 0.42)' : 'rgba(116, 86, 64, 0.32)';
        ctx.lineWidth = options.mode === 'build' ? 1.5 : 1;
        this.roundRect(ctx, cr.x, cr.y, cr.w, cr.h, 10);
        ctx.fill();
        ctx.stroke();

        // Arched industrial window (natural outside ventilation)
        if (cell.hasWindow) {
          this.drawWindow(ctx, cr);
        }
      }
    }
  }

  private drawWindow(ctx: CanvasRenderingContext2D, cr: CellRect): void {
    const wx = cr.x + cr.w * 0.22;
    const wy = cr.y + cr.h * 0.08;
    const ww = cr.w * 0.56;
    const wh = cr.h * 0.42;

    ctx.save();
    ctx.fillStyle = 'rgba(125, 195, 235, 0.22)';
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.6)';
    ctx.lineWidth = 2;
    this.roundRect(ctx, wx, wy, ww, wh, 8);
    ctx.fill();
    ctx.stroke();

    // Window cross mullions
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(wx + ww * 0.5, wy);
    ctx.lineTo(wx + ww * 0.5, wy + wh);
    ctx.moveTo(wx, wy + wh * 0.55);
    ctx.lineTo(wx + ww, wy + wh * 0.55);
    ctx.stroke();

    // Small tag
    ctx.fillStyle = 'rgba(186, 230, 253, 0.72)';
    ctx.font = `bold ${Math.max(8, Math.round(cr.h * 0.09))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('창문 환기', wx + ww * 0.5, wy + wh + Math.max(9, cr.h * 0.1));
    ctx.restore();
  }

  private drawEnvOverlay(
    ctx: CanvasRenderingContext2D,
    state: GridSimState,
    alphaScale: number
  ): void {
    for (let row = 0; row < this.rows; row++) {
      for (let col = 0; col < this.cols; col++) {
        const cr = this.getCellRect(col, row);
        const cell = state.env[getCellIndex(col, row, state.cols)];

        let tint = 'rgba(56, 189, 248, 0.20)'; // cold < 15
        let badgeColor = '#bae6fd';
        if (cell.temperature >= 35) {
          tint = 'rgba(239, 68, 68, 0.34)';
          badgeColor = '#fecaca';
        } else if (cell.temperature >= 25) {
          tint = 'rgba(245, 158, 11, 0.28)';
          badgeColor = '#fde68a';
        } else if (cell.temperature >= 15) {
          tint = 'rgba(34, 197, 94, 0.18)';
          badgeColor = '#bbf7d0';
        }

        ctx.save();
        ctx.globalAlpha = alphaScale;
        ctx.fillStyle = tint;
        this.roundRect(ctx, cr.x + 1, cr.y + 1, cr.w - 2, cr.h - 2, 9);
        ctx.fill();

        if (cell.fume > 4) {
          ctx.fillStyle = `rgba(92, 230, 122, ${Math.min(0.45, cell.fume / 110)})`;
          this.roundRect(ctx, cr.x + 1, cr.y + 1, cr.w - 2, cr.h - 2, 9);
          ctx.fill();
        }
        ctx.restore();

        // Crisp temp/fume chip (always fully opaque in showEnvOverlay mode)
        if (alphaScale >= 0.9 || cell.temperature >= 25 || cell.fume >= 5) {
          const text =
            cell.fume >= 3
              ? `${Math.round(cell.temperature)}°C · ☠${Math.round(cell.fume)}`
              : `${Math.round(cell.temperature)}°C`;
          const fs = Math.max(9, Math.min(11, Math.round(cr.h * 0.105)));
          ctx.save();
          ctx.font = `bold ${fs}px ui-monospace, SFMono-Regular, Menlo, monospace`;
          const tw = ctx.measureText(text).width + 10;
          const bx = cr.x + cr.w - tw - 4;
          const by = cr.y + 4;
          ctx.fillStyle = 'rgba(12, 9, 8, 0.85)';
          ctx.strokeStyle = badgeColor;
          ctx.lineWidth = 1;
          this.roundRect(ctx, bx, by, tw, fs + 7, 6);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = cell.fume >= 10 ? '#86efac' : badgeColor;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(text, bx + tw / 2, by + (fs + 7) / 2 + 0.5);
          ctx.restore();
        }
      }
    }
  }

  private drawPipes(
    ctx: CanvasRenderingContext2D,
    state: GridSimState,
    options: GridRenderOptions,
    pillsOnly: boolean
  ): void {
    const outGroups = new Map<string, number>();

    state.pipes.forEach((pipe, idx) => {
      const from = state.blocks.find((b) => b.id === pipe.fromId);
      const to = state.blocks.find((b) => b.id === pipe.toId);
      if (!from || !to) return;

      const fc = this.getCellRect(from.col, from.row);
      const tc = this.getCellRect(to.col, to.row);

      const groupKey = `${pipe.fromId}:${pipe.medium}`;
      const slotOffset = outGroups.get(groupKey) ?? 0;
      outGroups.set(groupKey, slotOffset + 1);
      const offsetPx = (slotOffset % 3 - 0.5) * 6 + ((idx % 2) * 3 - 1.5);

      const x1 = fc.x + fc.w * (to.col > from.col ? 0.92 : to.col < from.col ? 0.08 : 0.5);
      const y1 = fc.y + fc.h * (pipe.medium === 'vapor' ? 0.24 : 0.78) + offsetPx * 0.4;
      const x2 = tc.x + tc.w * (to.col > from.col ? 0.08 : to.col < from.col ? 0.92 : 0.5);
      const y2 = tc.y + tc.h * (pipe.medium === 'vapor' ? 0.28 : 0.78) + offsetPx * 0.4;

      const sameRowMultiCol = from.row === to.row && Math.abs(to.col - from.col) >= 2;
      const gutterY = fc.y + fc.h + this.gap * 0.35 - 2;

      // Snap pill horizontally to the nearest vertical gap between columns so it never clips a block border
      const rawMidX = (x1 + x2) * 0.5;
      const colStep = this.cellW + this.gap;
      const nearestGapIdx = Math.max(1, Math.min(this.cols - 1, Math.round((rawMidX - this.gridX) / colStep)));
      const snappedGapX = this.gridX + nearestGapIdx * colStep - this.gap * 0.5;
      const midX = Math.abs(to.col - from.col) >= 1 ? snappedGapX : rawMidX + offsetPx;
      const midY = sameRowMultiCol ? gutterY : (y1 + y2) * 0.5;

      const isSelected = pipe.id === options.selectedPipeId;
      const isLiquid = pipe.medium === 'liquid';
      const isFlowing = pipe.enabled && pipe.flowRate > 0.01;

      const tracePath = (): void => {
        ctx.beginPath();
        if (sameRowMultiCol) {
          ctx.moveTo(x1, y1);
          ctx.lineTo(x1, gutterY);
          ctx.lineTo(x2, gutterY);
          ctx.lineTo(x2, y2);
        } else {
          ctx.moveTo(x1, y1);
          ctx.lineTo(midX, y1);
          ctx.lineTo(midX, y2);
          ctx.lineTo(x2, y2);
        }
      };

      if (!pillsOnly) {
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        // Outer pipe casing
        ctx.strokeStyle = isSelected
          ? '#fde68a'
          : pipe.enabled
            ? isLiquid
              ? '#b87638'
              : '#94a3b8'
            : 'rgba(100, 116, 139, 0.52)';
        ctx.lineWidth = isSelected ? 8.5 : pipe.enabled ? 6.5 : 4.5;
        if (!pipe.enabled) ctx.setLineDash([6, 5]);
        tracePath();
        ctx.stroke();
        ctx.setLineDash([]);

        // Animated flow dashes when active
        if (isFlowing) {
          ctx.strokeStyle = isLiquid ? '#fbbf24' : '#7dd3fc';
          ctx.lineWidth = 3.5;
          ctx.setLineDash([8, 8]);
          ctx.lineDashOffset = -state.timeSec * 42;
          tracePath();
          ctx.stroke();
        }

        // Endpoint brass dots
        ctx.fillStyle = isLiquid ? '#f59e0b' : '#bae6fd';
        ctx.beginPath();
        ctx.arc(x1, y1, 3.5, 0, Math.PI * 2);
        ctx.arc(x2, y2, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else {
        const showPill =
          options.mode === 'pipe' ||
          isSelected ||
          (pipe.medium === 'liquid' && from.kind === 'fermenter');

        if (showPill) {
          const weightTag = pipe.weight !== 1 ? ` ${pipe.weight}x` : '';
          const label = `${pipe.enabled ? 'ON' : 'OFF'}${weightTag}`;
          const fs = 9;
          ctx.save();
          ctx.font = `bold ${fs}px ui-monospace, SFMono-Regular, Menlo, monospace`;
          const pw = Math.max(30, ctx.measureText(label).width + 10);
          const ph = 18;
          ctx.fillStyle = pipe.enabled
            ? isLiquid
              ? 'rgba(22, 101, 52, 0.94)'
              : 'rgba(12, 74, 110, 0.94)'
            : 'rgba(30, 22, 18, 0.92)';
          ctx.strokeStyle = isSelected ? '#fde68a' : pipe.enabled ? '#4ade80' : '#94a3b8';
          ctx.lineWidth = isSelected ? 2 : 1.4;
          this.roundRect(ctx, midX - pw / 2, midY - ph / 2, pw, ph, 9);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = pipe.enabled ? '#ecfdf5' : '#cbd5e1';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, midX, midY + 0.5);
          ctx.restore();

          this.pipeHits.push({ pipeId: pipe.id, x: midX, y: midY, r: Math.max(18, pw * 0.6) });
        }
      }
    });
  }

  private drawBlock(
    ctx: CanvasRenderingContext2D,
    block: GridBlock,
    cell: GridCellEnv,
    cr: CellRect,
    state: GridSimState,
    options: GridRenderOptions
  ): void {
    const padX = Math.max(4, cr.w * 0.06);
    const padY = Math.max(4, cr.h * 0.06);
    const x = cr.x + padX;
    const y = cr.y + padY;
    const w = cr.w - padX * 2;
    const h = cr.h - padY * 2;
    const cx = x + w * 0.5;
    const fsSm = Math.max(9, Math.min(11, Math.round(h * 0.115)));
    const fsMd = Math.max(10, Math.min(13, Math.round(h * 0.14)));

    ctx.save();
    if (options.movingBlockId === block.id) {
      ctx.globalAlpha = 0.55;
    }

    switch (block.kind) {
      case 'fermenter': {
        const node = block.node!;
        const mass = getTotalLiquidMass(node.liquid);
        const fill = Math.min(1, mass / node.capacity);

        // Tank body
        ctx.fillStyle = '#1b2226';
        ctx.strokeStyle = '#9e734e';
        ctx.lineWidth = 2.6;
        this.roundRect(ctx, x + w * 0.08, y + h * 0.16, w * 0.84, h * 0.72, 10);
        ctx.fill();
        ctx.stroke();

        // Liquid fill
        if (fill > 0.01) {
          const lx = x + w * 0.11;
          const lw = w * 0.78;
          const maxLH = h * 0.65;
          const lh = maxLH * fill;
          const ly = y + h * 0.85 - lh;
          const metrics = calculateMetrics(node.liquid);

          ctx.save();
          this.roundRect(ctx, lx, y + h * 0.19, lw, maxLH + 2, 7);
          ctx.clip();
          ctx.fillStyle = metrics.acidity > 28 ? 'rgba(234,204,92,0.88)' : 'rgba(214,144,58,0.88)';
          ctx.beginPath();
          ctx.moveTo(lx, ly + lh + 2);
          ctx.lineTo(lx, ly);
          for (let wx = lx; wx <= lx + lw; wx += 8) {
            ctx.lineTo(wx, ly + Math.sin(wx * 0.1 + state.timeSec * 3.8) * 1.8);
          }
          ctx.lineTo(lx + lw, ly + lh + 2);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }

        // Hinged lid
        ctx.save();
        ctx.translate(x + w * 0.08, y + h * 0.16);
        if (node.lidOpen) ctx.rotate(-0.45);
        ctx.fillStyle = node.lidOpen ? '#b45309' : '#8b5a36';
        ctx.strokeStyle = '#d49a6a';
        ctx.lineWidth = 1.6;
        this.roundRect(ctx, -2, -8, w * 0.84 + 4, 8, 3);
        ctx.fill();
        ctx.stroke();
        ctx.restore();

        // Readout pill
        ctx.fillStyle = 'rgba(12,9,7,0.82)';
        this.roundRect(ctx, x + w * 0.12, y + h * 0.24, w * 0.76, h * 0.34, 6);
        ctx.fill();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#fef3c7';
        ctx.font = `bold ${fsSm}px ui-monospace, SFMono-Regular, Menlo, monospace`;
        ctx.fillText(`${node.temperature.toFixed(0)}°C|${Math.round(mass)}g`, cx, y + h * 0.34);

        if (mass >= 1) {
          const used = (node.liquid.ethanol + node.liquid.acidity / 1.15) / 0.52;
          const total = node.liquid.flavor + used;
          const pct = total > 0.1 ? Math.min(100, Math.round((used / total) * 100)) : 0;
          ctx.fillStyle = 'rgba(255,255,255,0.18)';
          this.roundRect(ctx, x + w * 0.18, y + h * 0.46, w * 0.64, 6, 3);
          ctx.fill();
          ctx.fillStyle = pct >= 85 ? '#22c55e' : node.lidOpen ? '#eab308' : '#38bdf8';
          this.roundRect(ctx, x + w * 0.18, y + h * 0.46, Math.max(4, (w * 0.64 * pct) / 100), 6, 3);
          ctx.fill();
        } else {
          ctx.fillStyle = '#94a3b8';
          ctx.font = `bold ${fsSm}px sans-serif`;
          ctx.fillText('원료 대기', cx, y + h * 0.49);
        }

        // Footer label
        ctx.fillStyle = node.lidOpen ? '#fbbf24' : '#f5e6d3';
        ctx.font = `bold ${fsSm}px sans-serif`;
        ctx.fillText(node.lidOpen ? '발효조(산화)' : '발효조', cx, y + h * 0.94);
        break;
      }

      case 'bottler': {
        const node = block.node!;
        const mass = getTotalLiquidMass(node.liquid);
        const fill = Math.min(1, mass / 220);
        const preview = evaluateSpirit(node.liquid);

        // Bottle silhouette
        ctx.fillStyle = 'rgba(26,35,42,0.86)';
        ctx.strokeStyle = mass >= 5 ? '#fde68a' : '#cbd5e1';
        ctx.lineWidth = 2.2;
        this.roundRect(ctx, cx - w * 0.13, y + h * 0.16, w * 0.26, h * 0.18, 4);
        ctx.fill();
        ctx.stroke();
        this.roundRect(ctx, cx - w * 0.28, y + h * 0.30, w * 0.56, h * 0.56, 10);
        ctx.fill();
        ctx.stroke();

        if (fill > 0.01) {
          const lh = h * 0.50 * fill;
          const ly = y + h * 0.84 - lh;
          const metrics = calculateMetrics(node.liquid);
          ctx.fillStyle =
            metrics.toxicity >= 35
              ? 'rgba(92,230,122,0.88)'
              : metrics.scorch >= 30
                ? 'rgba(115,72,42,0.92)'
                : 'rgba(246,224,155,0.9)';
          this.roundRect(ctx, cx - w * 0.24, ly, w * 0.48, lh, 6);
          ctx.fill();
        }

        // Predicted grade badge
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        if (mass >= 5) {
          ctx.fillStyle = 'rgba(12,9,7,0.88)';
          ctx.strokeStyle = '#d98a4e';
          ctx.lineWidth = 1.2;
          this.roundRect(ctx, x + w * 0.12, y + h * 0.02, w * 0.76, h * 0.21, 6);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#fde68a';
          ctx.font = `bold ${fsSm}px sans-serif`;
          ctx.fillText(`${preview.grade}급 · ${Math.max(1, preview.bottleCount)}병`, cx, y + h * 0.125);
        }

        ctx.fillStyle = '#f5e6d3';
        ctx.font = `bold ${fsSm}px sans-serif`;
        ctx.fillText(mass >= 5 ? `병입 ${Math.round(mass)}mL` : '병입구', cx, y + h * 0.94);
        break;
      }

      case 'stove': {
        const heat = block.heatLevel ?? 0;
        const grad = ctx.createLinearGradient(x, y + h * 0.2, x + w, y + h * 0.9);
        grad.addColorStop(0, '#3a322f');
        grad.addColorStop(1, '#201b19');
        ctx.fillStyle = grad;
        ctx.strokeStyle = heat === 2 ? '#ef4444' : heat === 1 ? '#f59e0b' : '#6b5c54';
        ctx.lineWidth = 2.4;
        this.roundRect(ctx, x + w * 0.08, y + h * 0.18, w * 0.84, h * 0.68, 9);
        ctx.fill();
        ctx.stroke();

        // Firebox
        ctx.fillStyle = heat > 0 ? '#451208' : '#120f0e';
        this.roundRect(ctx, x + w * 0.20, y + h * 0.34, w * 0.60, h * 0.38, 8);
        ctx.fill();

        if (heat > 0) {
          const count = heat === 2 ? 5 : 3;
          const baseY = y + h * 0.69;
          for (let i = 0; i < count; i++) {
            const fx = x + w * (0.28 + (i / (count - 1 || 1)) * 0.44);
            const fh = h * (heat === 2 ? 0.28 : 0.20) + Math.sin(state.timeSec * 14 + i * 2.1) * 3.5;
            const fw = Math.max(5, w * 0.065);
            ctx.fillStyle = i % 2 === 0 ? '#f97316' : '#ef4444';
            ctx.beginPath();
            ctx.moveTo(fx, baseY - fh);
            ctx.quadraticCurveTo(fx + fw * 1.15, baseY - fh * 0.35, fx, baseY);
            ctx.quadraticCurveTo(fx - fw * 1.15, baseY - fh * 0.35, fx, baseY - fh);
            ctx.closePath();
            ctx.fill();

            ctx.fillStyle = '#fde047';
            ctx.beginPath();
            ctx.moveTo(fx, baseY - fh * 0.62);
            ctx.quadraticCurveTo(fx + fw * 0.55, baseY - fh * 0.2, fx, baseY);
            ctx.quadraticCurveTo(fx - fw * 0.55, baseY - fh * 0.2, fx, baseY - fh * 0.62);
            ctx.closePath();
            ctx.fill();
          }
        } else {
          ctx.fillStyle = '#3f281d';
          this.roundRect(ctx, x + w * 0.28, y + h * 0.56, w * 0.44, 7, 3);
          ctx.fill();
        }

        const label = heat === 2 ? '화덕 · 강불' : heat === 1 ? '화덕 · 약불' : '화덕 · 꺼짐';
        ctx.fillStyle = heat === 2 ? '#fca5a5' : heat === 1 ? '#fdba74' : '#cbd5e1';
        ctx.font = `bold ${fsSm}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, cx, y + h * 0.94);
        break;
      }

      case 'still': {
        const node = block.node!;
        const mass = getTotalLiquidMass(node.liquid);
        const copperGrad = ctx.createLinearGradient(x, y, x + w, y + h);
        copperGrad.addColorStop(0, '#e39658');
        copperGrad.addColorStop(0.5, '#b8642d');
        copperGrad.addColorStop(1, '#713714');

        ctx.fillStyle = copperGrad;
        ctx.strokeStyle = '#f5be8a';
        ctx.lineWidth = 2.2;
        // Onion dome
        ctx.beginPath();
        ctx.moveTo(cx - w * 0.26, y + h * 0.30);
        ctx.quadraticCurveTo(cx - w * 0.22, y + h * 0.06, cx - w * 0.08, y + h * 0.04);
        ctx.lineTo(cx + w * 0.08, y + h * 0.04);
        ctx.quadraticCurveTo(cx + w * 0.22, y + h * 0.06, cx + w * 0.26, y + h * 0.30);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Pot body
        this.roundRect(ctx, x + w * 0.08, y + h * 0.26, w * 0.84, h * 0.60, 14);
        ctx.fill();
        ctx.stroke();

        // Sight glass
        ctx.fillStyle = 'rgba(15,11,9,0.86)';
        this.roundRect(ctx, x + w * 0.16, y + h * 0.34, w * 0.68, h * 0.44, 8);
        ctx.fill();

        const tempColor =
          node.temperature > 85
            ? '#fca5a5'
            : node.temperature >= 75
              ? '#fed7aa'
              : node.temperature >= 62
                ? '#e9d5ff'
                : '#fef3c7';

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = tempColor;
        ctx.font = `bold ${fsMd}px ui-monospace, SFMono-Regular, Menlo, monospace`;
        ctx.fillText(`${node.temperature.toFixed(1)}°C`, cx, y + h * 0.48);

        ctx.fillStyle = node.liquid.methanol >= 0.4 ? '#86efac' : '#fde68a';
        ctx.font = `bold ${Math.max(8, fsSm - 1)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
        ctx.fillText(
          mass >= 1 ? `M${node.liquid.methanol.toFixed(1)}·E${node.liquid.ethanol.toFixed(0)}` : '대기 중',
          cx,
          y + h * 0.66
        );

        ctx.fillStyle = '#f5e6d3';
        ctx.font = `bold ${fsSm}px sans-serif`;
        ctx.fillText('증류기', cx, y + h * 0.94);
        break;
      }

      case 'condenser': {
        const node = block.node!;
        const overheat = cell.temperature > 28;
        ctx.fillStyle = overheat ? 'rgba(245,158,11,0.28)' : 'rgba(56,189,248,0.26)';
        ctx.strokeStyle = overheat ? '#fbbf24' : '#7dd3fc';
        ctx.lineWidth = 2.4;
        this.roundRect(ctx, x + w * 0.12, y + h * 0.12, w * 0.76, h * 0.72, 10);
        ctx.fill();
        ctx.stroke();

        // Spiral copper coil
        ctx.strokeStyle = '#e09153';
        ctx.lineWidth = 4;
        for (let i = 0; i < 3; i++) {
          const cy = y + h * (0.28 + i * 0.18);
          ctx.beginPath();
          ctx.moveTo(x + w * 0.28, cy);
          ctx.lineTo(x + w * 0.72, cy + 7);
          ctx.stroke();
        }

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = overheat ? '#fde047' : '#bae6fd';
        ctx.font = `bold ${fsSm}px ui-monospace, SFMono-Regular, Menlo, monospace`;
        ctx.fillText(`${Math.round(node.temperature)}°C`, cx, y + h * 0.77);

        ctx.fillStyle = '#f5e6d3';
        ctx.font = `bold ${fsSm}px sans-serif`;
        ctx.fillText(overheat ? '냉각(과열)' : '냉각 코일', cx, y + h * 0.94);
        break;
      }

      case 'diverter': {
        const target = block.diverterTarget ?? 'vent';
        ctx.fillStyle = '#1e293b';
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 3;
        const r = Math.min(w, h) * 0.30;
        const dy = y + h * 0.48;
        ctx.beginPath();
        ctx.arc(cx, dy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Arrow
        ctx.strokeStyle = '#fbbf24';
        ctx.fillStyle = '#fbbf24';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.moveTo(cx, dy);
        if (target === 'vent') {
          ctx.lineTo(cx, dy - r * 0.72);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(cx, dy - r * 0.92);
          ctx.lineTo(cx - 5, dy - r * 0.5);
          ctx.lineTo(cx + 5, dy - r * 0.5);
          ctx.closePath();
          ctx.fill();
        } else {
          ctx.lineTo(cx + r * 0.72, dy);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(cx + r * 0.92, dy);
          ctx.lineTo(cx + r * 0.5, dy - 5);
          ctx.lineTo(cx + r * 0.5, dy + 5);
          ctx.closePath();
          ctx.fill();
        }

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = target === 'vent' ? '#fde68a' : '#bae6fd';
        ctx.font = `bold ${fsSm}px sans-serif`;
        ctx.fillText(target === 'vent' ? '분기 · 환풍' : '분기 · 코일', cx, y + h * 0.92);
        break;
      }

      case 'insulator': {
        ctx.fillStyle = '#5c4636';
        ctx.strokeStyle = '#c4a484';
        ctx.lineWidth = 2.4;
        this.roundRect(ctx, x + w * 0.14, y + h * 0.08, w * 0.72, h * 0.78, 6);
        ctx.fill();
        ctx.stroke();
        // Cross bracing
        ctx.strokeStyle = 'rgba(255,235,205,0.28)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x + w * 0.22, y + h * 0.18);
        ctx.lineTo(x + w * 0.78, y + h * 0.76);
        ctx.moveTo(x + w * 0.78, y + h * 0.18);
        ctx.lineTo(x + w * 0.22, y + h * 0.76);
        ctx.stroke();

        ctx.fillStyle = '#f5e6d3';
        ctx.font = `bold ${fsSm}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('단열벽', cx, y + h * 0.94);
        break;
      }

      case 'fan': {
        const fy = y + h * 0.46;
        const r = Math.min(w, h) * 0.30;
        ctx.fillStyle = '#1f2937';
        ctx.strokeStyle = '#60a5fa';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.arc(cx, fy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.save();
        ctx.translate(cx, fy);
        ctx.rotate(state.timeSec * 7.5);
        ctx.fillStyle = '#93c5fd';
        for (let i = 0; i < 4; i++) {
          ctx.rotate(Math.PI / 2);
          this.roundRect(ctx, -3, -r * 0.82, 6, r * 0.78, 3);
          ctx.fill();
        }
        ctx.restore();

        ctx.fillStyle = '#bfdbfe';
        ctx.font = `bold ${fsSm}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('환풍기', cx, y + h * 0.92);
        break;
      }

      case 'icebox': {
        ctx.fillStyle = 'rgba(186,230,253,0.22)';
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.4;
        this.roundRect(ctx, x + w * 0.12, y + h * 0.22, w * 0.76, h * 0.64, 8);
        ctx.fill();
        ctx.stroke();

        // Ice cubes
        ctx.fillStyle = 'rgba(224,242,254,0.82)';
        this.roundRect(ctx, cx - w * 0.22, y + h * 0.42, w * 0.2, h * 0.24, 4);
        ctx.fill();
        this.roundRect(ctx, cx + w * 0.02, y + h * 0.36, w * 0.2, h * 0.28, 4);
        ctx.fill();

        ctx.fillStyle = '#bae6fd';
        ctx.font = `bold ${fsSm}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('얼음 상자', cx, y + h * 0.94);
        break;
      }
    }

    ctx.restore();
  }

  private drawSlotHighlights(
    ctx: CanvasRenderingContext2D,
    state: GridSimState,
    options: GridRenderOptions
  ): void {
    const pulse = 0.55 + Math.sin(state.timeSec * 6) * 0.3;

    // Selected block brass ring
    if (options.selectedBlockId) {
      const blk = state.blocks.find((b) => b.id === options.selectedBlockId);
      if (blk) {
        const cr = this.getCellRect(blk.col, blk.row);
        ctx.save();
        ctx.strokeStyle = '#fde68a';
        ctx.lineWidth = 3;
        this.roundRect(ctx, cr.x - 1, cr.y - 1, cr.w + 2, cr.h + 2, 11);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Build / Move empty slot targets
    if (options.mode === 'build' && (options.pendingBuildKind || options.movingBlockId)) {
      for (let row = 0; row < this.rows; row++) {
        for (let col = 0; col < this.cols; col++) {
          const occupied = state.blocks.some((b) => b.col === col && b.row === row);
          if (occupied) continue;
          const cr = this.getCellRect(col, row);
          ctx.save();
          ctx.strokeStyle = `rgba(251, 191, 36, ${pulse})`;
          ctx.lineWidth = 2.4;
          ctx.setLineDash([6, 4]);
          this.roundRect(ctx, cr.x + 2, cr.y + 2, cr.w - 4, cr.h - 4, 9);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = `rgba(253, 230, 138, ${pulse})`;
          ctx.font = `bold ${Math.max(18, Math.round(cr.h * 0.28))}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('+', cr.x + cr.w / 2, cr.y + cr.h / 2);
          ctx.restore();
        }
      }
    }

    // Remove mode danger outline
    if (options.mode === 'build' && options.removingMode) {
      for (const blk of state.blocks) {
        const cr = this.getCellRect(blk.col, blk.row);
        ctx.save();
        ctx.strokeStyle = `rgba(248, 113, 113, ${pulse})`;
        ctx.lineWidth = 2.5;
        this.roundRect(ctx, cr.x + 1, cr.y + 1, cr.w - 2, cr.h - 2, 10);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Pipe source & compatible targets
    if (options.mode === 'pipe') {
      const src = options.pipeSourceId
        ? state.blocks.find((b) => b.id === options.pipeSourceId)
        : undefined;

      for (const blk of state.blocks) {
        const spec = BLOCK_CATALOG[blk.kind];
        const cr = this.getCellRect(blk.col, blk.row);
        if (!src) {
          if (spec.outputsLiquid || spec.outputsVapor) {
            ctx.save();
            ctx.strokeStyle = `rgba(56, 189, 248, ${pulse})`;
            ctx.lineWidth = 2.2;
            ctx.setLineDash([5, 4]);
            this.roundRect(ctx, cr.x + 2, cr.y + 2, cr.w - 4, cr.h - 4, 10);
            ctx.stroke();
            ctx.restore();
          }
        } else if (blk.id === src.id) {
          ctx.save();
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 3.2;
          this.roundRect(ctx, cr.x, cr.y, cr.w, cr.h, 10);
          ctx.stroke();
          ctx.restore();
        } else {
          const fromSpec = BLOCK_CATALOG[src.kind];
          const ok =
            (fromSpec.outputsVapor && spec.acceptsVaporIn) ||
            (fromSpec.outputsLiquid && spec.acceptsLiquidIn);
          if (ok) {
            ctx.save();
            ctx.strokeStyle = `rgba(74, 222, 128, ${pulse})`;
            ctx.lineWidth = 2.6;
            this.roundRect(ctx, cr.x + 1, cr.y + 1, cr.w - 2, cr.h - 2, 10);
            ctx.stroke();
            ctx.restore();
          }
        }
      }
    }
  }

  private drawTapRipples(ctx: CanvasRenderingContext2D): void {
    for (const r of this.tapRipples) {
      const p = r.age / r.maxAge;
      const alpha = Math.max(0, 1 - p);
      ctx.save();
      ctx.strokeStyle = r.color;
      ctx.globalAlpha = alpha * 0.85;
      ctx.lineWidth = 3 * (1 - p * 0.5);
      ctx.beginPath();
      ctx.arc(r.x, r.y, 10 + p * 30, 0, Math.PI * 2);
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

import type { BlockKind } from '../data/catalog.ts';
import type { HeatLevel } from './types.ts';

export interface GridCellEnv {
  col: number;
  row: number; // 0 = top row, 1 = bottom row
  temperature: number; // °C
  fume: number; // 0..100
  hasWindow: boolean;
}

export interface EnvBlockSnapshot {
  col: number;
  row: number;
  kind: BlockKind;
  heatLevel?: HeatLevel;
  fumeEmit?: number; // extra fume added per second
  heatEmit?: number; // extra °C/s added to cell
}

export function getCellIndex(col: number, row: number, cols: number): number {
  return row * cols + col;
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function createEnvironmentGrid(
  cols: number,
  rows: number,
  baseTemp = 16
): GridCellEnv[] {
  const grid: GridCellEnv[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const hasWindow = row === 0 && (col === 0 || (cols >= 6 && col === cols - 1));
      grid.push({
        col,
        row,
        temperature: baseTemp,
        fume: 0,
        hasWindow,
      });
    }
  }
  return grid;
}

export function expandEnvironmentGrid(
  grid: GridCellEnv[],
  oldCols: number,
  newCols: number,
  rows: number,
  baseTemp = 16
): GridCellEnv[] {
  const next: GridCellEnv[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < newCols; col++) {
      if (col < oldCols) {
        const existing = grid[getCellIndex(col, row, oldCols)];
        next.push({
          ...existing,
          col,
          row,
          hasWindow: existing.hasWindow || (row === 0 && newCols >= 6 && col === newCols - 1),
        });
      } else {
        next.push({
          col,
          row,
          temperature: baseTemp,
          fume: 0,
          hasWindow: row === 0 && newCols >= 6 && col === newCols - 1,
        });
      }
    }
  }
  return next;
}

/**
 * Steps per-cell thermal diffusion (upward buoyancy) and fume ventilation.
 * Insulator blocks severely restrict both heat and fume transfer across cell borders.
 */
export function stepEnvironment(
  grid: GridCellEnv[],
  cols: number,
  rows: number,
  blocks: EnvBlockSnapshot[],
  dt: number,
  outsideTemp = 15
): void {
  if (dt <= 0 || grid.length === 0) return;

  const blockAt = new Map<number, EnvBlockSnapshot>();
  for (const b of blocks) {
    if (b.col < 0 || b.col >= cols || b.row < 0 || b.row >= rows) continue;
    blockAt.set(getCellIndex(b.col, b.row, cols), b);
  }

  const dTemp = new Array<number>(grid.length).fill(0);
  const dFume = new Array<number>(grid.length).fill(0);

  const neighborsOf = (col: number, row: number): Array<{ col: number; row: number }> => {
    const out: Array<{ col: number; row: number }> = [];
    if (col > 0) out.push({ col: col - 1, row });
    if (col < cols - 1) out.push({ col: col + 1, row });
    if (row > 0) out.push({ col, row: row - 1 });
    if (row < rows - 1) out.push({ col, row: row + 1 });
    return out;
  };

  // 1. Block emissions & active climate control
  for (const b of blocks) {
    if (b.col < 0 || b.col >= cols || b.row < 0 || b.row >= rows) continue;
    const idx = getCellIndex(b.col, b.row, cols);
    const cell = grid[idx];

    if (b.kind === 'stove' && (b.heatLevel ?? 0) > 0) {
      const heat = b.heatLevel ?? 0;
      dTemp[idx] += (heat === 2 ? 7.5 : 1.6) * dt;
      if (b.row > 0) {
        const upIdx = getCellIndex(b.col, b.row - 1, cols);
        dTemp[upIdx] += (heat === 2 ? 9.5 : 2.2) * dt;
      }
    }

    if (b.kind === 'icebox') {
      dTemp[idx] += (4 - cell.temperature) * 0.65 * dt;
      for (const n of neighborsOf(b.col, b.row)) {
        const nIdx = getCellIndex(n.col, n.row, cols);
        const nBlock = blockAt.get(nIdx);
        if (nBlock?.kind === 'insulator') continue;
        const nCell = grid[nIdx];
        dTemp[nIdx] += (8 - nCell.temperature) * 0.18 * dt;
      }
    }

    if (b.kind === 'fan') {
      dFume[idx] -= cell.fume * 0.55 * dt;
      dTemp[idx] += (outsideTemp - cell.temperature) * 0.45 * dt;
      for (const n of neighborsOf(b.col, b.row)) {
        const nIdx = getCellIndex(n.col, n.row, cols);
        const nBlock = blockAt.get(nIdx);
        if (nBlock?.kind === 'insulator') continue;
        dFume[nIdx] -= grid[nIdx].fume * 0.2 * dt;
      }
    }

    if (b.fumeEmit && b.fumeEmit > 0) {
      dFume[idx] += b.fumeEmit * dt;
    }
    if (b.heatEmit && b.heatEmit !== 0) {
      dTemp[idx] += b.heatEmit * dt;
    }
  }

  // 2. Window ventilation & global ambient exchange
  for (let i = 0; i < grid.length; i++) {
    const cell = grid[i];
    if (cell.hasWindow) {
      dFume[i] -= cell.fume * 0.25 * dt;
      dTemp[i] += (outsideTemp - cell.temperature) * 0.22 * dt;
    }
    dTemp[i] += (outsideTemp - cell.temperature) * 0.08 * dt;
  }

  // 3. Orthogonal diffusion with insulator blocking & upward thermal buoyancy
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const idxA = getCellIndex(col, row, cols);
      const cellA = grid[idxA];
      const blockA = blockAt.get(idxA);

      // Horizontal pair (col, row) <-> (col + 1, row)
      if (col + 1 < cols) {
        const idxB = getCellIndex(col + 1, row, cols);
        const cellB = grid[idxB];
        const blockB = blockAt.get(idxB);
        const insulated = blockA?.kind === 'insulator' || blockB?.kind === 'insulator';

        const tempCond = insulated ? 0.03 : 0.38;
        const fumeCond = insulated ? 0.05 : 0.28;

        const heatFlow = (cellA.temperature - cellB.temperature) * tempCond * dt;
        dTemp[idxA] -= heatFlow;
        dTemp[idxB] += heatFlow;

        const fumeFlow = (cellA.fume - cellB.fume) * fumeCond * dt;
        dFume[idxA] -= fumeFlow;
        dFume[idxB] += fumeFlow;
      }

      // Vertical pair: upper (col, row) <-> lower (col, row + 1)
      if (row + 1 < rows) {
        const idxUp = idxA;
        const idxDown = getCellIndex(col, row + 1, cols);
        const cellUp = cellA;
        const cellDown = grid[idxDown];
        const blockDown = blockAt.get(idxDown);
        const insulated = blockA?.kind === 'insulator' || blockDown?.kind === 'insulator';

        const baseTempCond = insulated ? 0.03 : 0.38;
        // Buoyancy: rising heat (lower hotter than upper) conducts 1.7x faster
        const tempCond = cellDown.temperature > cellUp.temperature ? baseTempCond * 1.7 : baseTempCond;
        const fumeCond = insulated ? 0.05 : 0.28;

        const heatFlow = (cellDown.temperature - cellUp.temperature) * tempCond * dt;
        dTemp[idxDown] -= heatFlow;
        dTemp[idxUp] += heatFlow;

        const fumeFlow = (cellDown.fume - cellUp.fume) * fumeCond * dt;
        dFume[idxDown] -= fumeFlow;
        dFume[idxUp] += fumeFlow;
      }
    }
  }

  for (let i = 0; i < grid.length; i++) {
    grid[i].temperature = clamp(grid[i].temperature + dTemp[i], -20, 140);
    grid[i].fume = clamp(grid[i].fume + dFume[i], 0, 100);
  }
}

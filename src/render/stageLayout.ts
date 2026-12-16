export const STAGE_W = 1120;
export const STAGE_H = 420;
export const STAGE_BENCH_Y = 392;

export type CanvasHitTarget =
  | 'fermenter-lid'
  | 'fermenter-body'
  | 'transfer-valve'
  | 'stove'
  | 'diverter-valve'
  | 'bottler';

export interface StageRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const STAGE_LAYOUT = {
  fermenter: {
    x: 46,
    y: 118,
    w: 184,
    h: 248,
    cx: 138,
    lidHingeX: 46,
    lidHingeY: 118,
    legBottomY: STAGE_BENCH_Y,
  },
  transfer: {
    startX: 230,
    endX: 362,
    y: 312,
    valveX: 296,
    valveY: 312,
    valveRadius: 24,
  },
  still: {
    cx: 458,
    stoveX: 374,
    stoveY: 316,
    stoveW: 168,
    stoveH: 76,
    fireboxX: 398,
    fireboxY: 334,
    fireboxW: 120,
    fireboxH: 48,
    potX: 362,
    potY: 152,
    potW: 192,
    potH: 166,
    domeTopY: 84,
    sightX: 388,
    sightY: 186,
    sightW: 140,
    sightH: 114,
  },
  thermometer: {
    x: 588,
    y: 126,
    w: 30,
    h: 230,
    badgeY: 88,
    badgeH: 30,
  },
  diverter: {
    pipeTopY: 48,
    x: 688,
    y: 48,
    radius: 24,
    hoodLeftX: 638,
    hoodRightX: 738,
    hoodTopY: -16,
    hoodBottomY: 14,
    condenserEntryX: 832,
  },
  condenser: {
    cx: 832,
    x: 764,
    y: 114,
    w: 136,
    h: 160,
    bottomY: 274,
    legBottomY: STAGE_BENCH_Y,
    coilExitX: 900,
    coilExitY: 248,
  },
  bottler: {
    cx: 1016,
    drainTopY: 260,
    neckX: 996,
    neckY: 266,
    neckW: 40,
    neckH: 22,
    shoulderBottomY: 308,
    bodyX: 964,
    bodyY: 308,
    bodyW: 104,
    bodyH: 84,
    previewX: 932,
    previewY: 130,
    previewW: 168,
    previewH: 92,
  },
} as const;

export const STAGE_HIT_AREAS: Array<{ target: CanvasHitTarget; rect: StageRect }> = [
  {
    target: 'fermenter-lid',
    rect: { x: 34, y: 74, w: 208, h: 54 },
  },
  {
    target: 'fermenter-body',
    rect: { x: 38, y: 120, w: 200, h: 272 },
  },
  {
    target: 'transfer-valve',
    rect: { x: 248, y: 264, w: 96, h: 96 },
  },
  {
    target: 'diverter-valve',
    rect: { x: 640, y: 0, w: 96, h: 102 },
  },
  {
    target: 'stove',
    rect: { x: 356, y: 148, w: 204, h: 244 },
  },
  {
    target: 'bottler',
    rect: { x: 928, y: 126, w: 176, h: 268 },
  },
];

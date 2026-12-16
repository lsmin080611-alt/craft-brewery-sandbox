import { getTotalLiquidMass } from '../sim/thermodynamics.ts';
import type { SimState } from '../sim/types.ts';
import { STAGE_LAYOUT } from './stageLayout.ts';

interface TempBand {
  color: string;
  min: number;
  max: number;
}

const TEMP_BANDS: TempBand[] = [
  { color: '#3b82f6', min: 0, max: 12 },   // 얼음
  { color: '#22c55e', min: 12, max: 32 },  // 효모
  { color: '#475569', min: 32, max: 60 },  // 예열
  { color: '#a855f7', min: 60, max: 75 },  // 초류 (메탄올)
  { color: '#f97316', min: 75, max: 85 },  // 본류 (에탄올)
  { color: '#ef4444', min: 85, max: 120 }, // 탄맛 구간
];

export type GuideTone = 'info' | 'action' | 'warn' | 'danger' | 'success';

export type GuideActionHint =
  | 'add'
  | 'transfer'
  | 'heat'
  | 'heat-off'
  | 'vent'
  | 'condenser'
  | 'bottle-still'
  | 'bottle-ferm'
  | null;

export interface GuideMessage {
  text: string;
  tone: GuideTone;
  hint: GuideActionHint;
}

function roundRectPath(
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

function getZoneAccent(temp: number): { border: string; text: string; bg: string } {
  if (temp > 85) {
    return { border: '#ef4444', text: '#fecaca', bg: 'rgba(69, 14, 14, 0.94)' };
  }
  if (temp >= 75) {
    return { border: '#f97316', text: '#fed7aa', bg: 'rgba(46, 23, 10, 0.92)' };
  }
  if (temp >= 60) {
    return { border: '#a855f7', text: '#e9d5ff', bg: 'rgba(36, 16, 52, 0.92)' };
  }
  if (temp >= 12 && temp <= 32) {
    return { border: '#22c55e', text: '#bbf7d0', bg: 'rgba(13, 36, 22, 0.9)' };
  }
  if (temp < 12) {
    return { border: '#3b82f6', text: '#bfdbfe', bg: 'rgba(15, 28, 48, 0.9)' };
  }
  return { border: '#d98a4e', text: '#fef3c7', bg: 'rgba(26, 19, 14, 0.92)' };
}

/**
 * Draws the 0..120°C linear thermometer with brass bezel, temperature capsule, and angled tick callouts.
 */
export function drawThermometer(ctx: CanvasRenderingContext2D, temp: number): void {
  const { x, y, w, h, badgeY, badgeH } = STAGE_LAYOUT.thermometer;
  const cx = x + w / 2;

  const tempToY = (t: number): number => {
    const clamped = Math.max(0, Math.min(120, t));
    return y + h - (clamped / 120) * h;
  };

  ctx.save();

  // Digital/analog temperature readout capsule above column
  const zone = getZoneAccent(temp);
  const badgeW = 92;
  const badgeX = cx - badgeW / 2;
  ctx.fillStyle = zone.bg;
  ctx.strokeStyle = zone.border;
  ctx.lineWidth = temp > 85 ? 2.5 : 2;
  roundRectPath(ctx, badgeX, badgeY, badgeW, badgeH, 10);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = zone.text;
  ctx.font = 'bold 17px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${temp.toFixed(1)}°C`, cx, badgeY + badgeH / 2 + 0.5);

  // Brass metallic outer bezel
  const brassGrad = ctx.createLinearGradient(x - 6, y, x + w + 6, y);
  brassGrad.addColorStop(0, '#784821');
  brassGrad.addColorStop(0.35, '#d49a5c');
  brassGrad.addColorStop(0.65, '#a86a35');
  brassGrad.addColorStop(1, '#5e3516');

  ctx.fillStyle = '#14110f';
  ctx.strokeStyle = brassGrad;
  ctx.lineWidth = 3;
  roundRectPath(ctx, x - 5, y - 5, w + 10, h + 10, 10);
  ctx.fill();
  ctx.stroke();

  // Linear color bands clipped cleanly inside column
  ctx.save();
  roundRectPath(ctx, x, y, w, h, 6);
  ctx.clip();

  for (const band of TEMP_BANDS) {
    const topY = tempToY(band.max);
    const botY = tempToY(band.min);
    ctx.fillStyle = band.color;
    ctx.fillRect(x, topY, w, botY - topY + 0.5);
  }

  // Subtle vertical glass sheen
  const sheen = ctx.createLinearGradient(x, 0, x + w, 0);
  sheen.addColorStop(0, 'rgba(255, 255, 255, 0.24)');
  sheen.addColorStop(0.35, 'rgba(255, 255, 255, 0.05)');
  sheen.addColorStop(0.75, 'rgba(0, 0, 0, 0.14)');
  sheen.addColorStop(1, 'rgba(0, 0, 0, 0.26)');
  ctx.fillStyle = sheen;
  ctx.fillRect(x, y, w, h);
  ctx.restore();

  // Key boiling / fermentation / freezing ticks with non-overlapping angled leaders
  const keyTicks: Array<{
    temp: number;
    label: string;
    color: string;
    yOffset: number;
    bold?: boolean;
  }> = [
    { temp: 85, label: '85° 탄맛', color: '#fecaca', yOffset: -8, bold: true },
    { temp: 78, label: '78° 본류', color: '#fed7aa', yOffset: 6, bold: true },
    { temp: 65, label: '65° 초류', color: '#e9d5ff', yOffset: 0, bold: true },
    { temp: 22, label: '22° 효모', color: '#bbf7d0', yOffset: 0 },
    { temp: 0, label: '0° 얼음', color: '#bfdbfe', yOffset: -2 },
  ];

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  for (const tick of keyTicks) {
    const ty = tempToY(tick.temp);

    // Tick mark across column edge
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(x + 2, ty);
    ctx.lineTo(x + w + 5, ty);
    ctx.stroke();

    // Angled leader line to label
    ctx.strokeStyle = 'rgba(255, 240, 220, 0.48)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x + w + 5, ty);
    ctx.lineTo(x + w + 14, ty + tick.yOffset);
    ctx.stroke();

    ctx.font = tick.bold ? 'bold 14px sans-serif' : '600 13px sans-serif';
    ctx.fillStyle = 'rgba(10, 7, 5, 0.78)';
    ctx.fillText(tick.label, x + w + 18, ty + tick.yOffset + 1);
    ctx.fillStyle = tick.color;
    ctx.fillText(tick.label, x + w + 17, ty + tick.yOffset);
  }

  // Temperature hairline across column + left brass/white pointer triangle
  const py = tempToY(temp);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(x - 1, py);
  ctx.lineTo(x + w + 1, py);
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#1e140e';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(x - 15, py - 7);
  ctx.lineTo(x - 2, py);
  ctx.lineTo(x - 15, py + 7);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.restore();
}

export function getGuideMessage(state: SimState): GuideMessage {
  const ferm = state.nodes.fermenter;
  const still = state.nodes.still;
  const bottler = state.nodes.bottler;

  const fermMass = getTotalLiquidMass(ferm.liquid);
  const stillMass = getTotalLiquidMass(still.liquid);
  const bottlerMass = getTotalLiquidMass(bottler.liquid);

  if (fermMass < 1 && stillMass < 1 && bottlerMass < 1) {
    return {
      tone: 'info',
      hint: 'add',
      text: '1단계: 원료를 투입해 양조를 시작하세요',
    };
  }

  if (stillMass >= 5 && still.temperature > 85) {
    return {
      tone: 'danger',
      hint: 'heat-off',
      text: '위험! 85°C 초과(탄맛) — 화력을 끄세요',
    };
  }

  if (
    stillMass >= 5 &&
    still.temperature >= 62 &&
    still.liquid.methanol >= 0.4 &&
    state.diverter === 'condenser'
  ) {
    return {
      tone: 'danger',
      hint: 'vent',
      text: '경고! 초류(독성) 유입 중 — 환풍구로 돌리세요',
    };
  }

  if (
    stillMass >= 5 &&
    still.temperature >= 62 &&
    still.liquid.methanol >= 0.4 &&
    state.diverter === 'vent'
  ) {
    return {
      tone: 'warn',
      hint: null,
      text: '3단계: 65~75°C 초류 배출 중 (초록 연기 대기)',
    };
  }

  if (
    stillMass >= 5 &&
    still.temperature >= 75 &&
    still.liquid.methanol < 0.4 &&
    still.liquid.ethanol >= 2
  ) {
    if (state.diverter === 'vent') {
      return {
        tone: 'action',
        hint: 'condenser',
        text: '4단계: 초류 완료! 분기를 냉각 코일로 전환',
      };
    }
    return {
      tone: 'success',
      hint: null,
      text: '4단계: 78~84°C 본류 포집 중 (85°C 주의)',
    };
  }

  if (stillMass >= 5 && still.liquid.ethanol < 2 && still.liquid.methanol < 0.4 && bottlerMass < 25) {
    return {
      tone: 'warn',
      hint: null,
      text: '에탄올 부족 — 발효 후 증류기로 이송하세요',
    };
  }

  if (bottlerMass >= 25 && (stillMass < 5 || still.liquid.ethanol < 2)) {
    return {
      tone: 'success',
      hint: 'bottle-still',
      text: '5단계: 포집 완료! 증류액 병입으로 확인',
    };
  }

  if (stillMass >= 5 && still.temperature < 62) {
    return {
      tone: 'action',
      hint: (still.heatLevel ?? 0) === 0 ? 'heat' : null,
      text:
        (still.heatLevel ?? 0) === 0
          ? '2단계: 화덕(약불/강불)을 켜서 가열하세요'
          : '2단계: 예열 중 — 환풍구 상태로 65°C 대기',
    };
  }

  if (fermMass >= 5 && ferm.lidOpen) {
    return {
      tone: 'warn',
      hint: 'bottle-ferm',
      text: '뚜껑 열림: 식초 산화 중 (완료 후 발효 병입)',
    };
  }

  if (fermMass >= 5 && ferm.liquid.flavor > 15 && ferm.liquid.ethanol < 40) {
    return {
      tone: 'info',
      hint: null,
      text: '1단계: 발효 진행 중 (충분히 발효 후 이송)',
    };
  }

  if (fermMass >= 5) {
    return {
      tone: 'action',
      hint: 'transfer',
      text: '2단계: 발효 완료! 이송 밸브를 여세요',
    };
  }

  return {
    tone: 'success',
    hint: 'bottle-still',
    text: '5단계: 병입구에 액체 도착 — 병입하여 확인',
  };
}

import { getTotalLiquidMass } from '../sim/thermodynamics.ts';
import type { SimState } from '../sim/types.ts';

interface TempBand {
  color: string;
  min: number;
  max: number;
}

const TEMP_BANDS: TempBand[] = [
  { color: '#3b82f6', min: 0, max: 12 },   // 얼음
  { color: '#22c55e', min: 12, max: 32 },  // 효모
  { color: '#475569', min: 32, max: 60 },  // 예열
  { color: '#a855f7', min: 60, max: 75 },  // 독가스 (메탄올)
  { color: '#f97316', min: 75, max: 85 },  // 술 (에탄올)
  { color: '#ef4444', min: 85, max: 120 }, // 타는 구간
];

type GuideTone = 'info' | 'action' | 'warn' | 'danger' | 'success';

interface GuideMessage {
  text: string;
  tone: GuideTone;
}

const TONE_STYLES: Record<GuideTone, { bg: string; border: string; text: string }> = {
  info: { bg: 'rgba(20, 14, 10, 0.85)', border: '#d98a4e', text: '#fde68a' },
  action: { bg: 'rgba(24, 34, 48, 0.88)', border: '#38bdf8', text: '#bae6fd' },
  warn: { bg: 'rgba(42, 28, 12, 0.88)', border: '#f59e0b', text: '#fef08a' },
  danger: { bg: 'rgba(58, 14, 14, 0.92)', border: '#ef4444', text: '#fecaca' },
  success: { bg: 'rgba(14, 40, 24, 0.88)', border: '#22c55e', text: '#bbf7d0' },
};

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

/**
 * Draws the 0..120°C linear thermometer with accurate color bands and 65/78/85°C ticks.
 */
export function drawThermometer(ctx: CanvasRenderingContext2D, temp: number): void {
  const x = 588;
  const y = 240;
  const w = 24;
  const h = 220;

  const tempToY = (t: number): number => {
    const clamped = Math.max(0, Math.min(120, t));
    return y + h - (clamped / 120) * h;
  };

  // Frame
  ctx.fillStyle = '#1e1b18';
  ctx.strokeStyle = '#a88463';
  ctx.lineWidth = 2;
  roundRectPath(ctx, x - 4, y - 4, w + 8, h + 8, 8);
  ctx.fill();
  ctx.stroke();

  // Linear color bands mapped 0..120°C
  for (const band of TEMP_BANDS) {
    const topY = tempToY(band.max);
    const botY = tempToY(band.min);
    ctx.fillStyle = band.color;
    ctx.fillRect(x, topY, w, botY - topY);
  }

  // Key boiling/scorch tick lines
  const keyTicks: Array<{ temp: number; label: string; color: string; yOffset: number }> = [
    { temp: 85, label: '85°C 탄맛', color: '#fecaca', yOffset: -2 },
    { temp: 78, label: '78°C 본류', color: '#fed7aa', yOffset: 2 },
    { temp: 65, label: '65°C 초류', color: '#e9d5ff', yOffset: 0 },
  ];

  ctx.font = 'bold 11px sans-serif';
  ctx.textAlign = 'left';

  for (const tick of keyTicks) {
    const ty = tempToY(tick.temp);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x - 2, ty);
    ctx.lineTo(x + w + 4, ty);
    ctx.stroke();

    ctx.fillStyle = tick.color;
    ctx.fillText(tick.label, x + w + 8, ty + 4 + tick.yOffset);
  }

  // Lower zone labels (well separated from 65°C+)
  ctx.font = '11px sans-serif';
  ctx.fillStyle = '#bbf7d0';
  ctx.fillText('효모', x + w + 8, tempToY(22) + 4);
  ctx.fillStyle = '#bfdbfe';
  ctx.fillText('얼음', x + w + 8, tempToY(6) + 4);

  // Temperature pointer
  const py = tempToY(temp);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(x - 11, py - 6);
  ctx.lineTo(x - 1, py);
  ctx.lineTo(x - 11, py + 6);
  ctx.closePath();
  ctx.fill();
}

function getGuideMessage(state: SimState): GuideMessage {
  const ferm = state.nodes.fermenter;
  const still = state.nodes.still;
  const bottler = state.nodes.bottler;

  const fermMass = getTotalLiquidMass(ferm.liquid);
  const stillMass = getTotalLiquidMass(still.liquid);
  const bottlerMass = getTotalLiquidMass(bottler.liquid);

  if (fermMass < 1 && stillMass < 1 && bottlerMass < 1) {
    return {
      tone: 'info',
      text: "1단계: 아래 '원료 투입' 버튼을 눌러 양조를 시작하세요!",
    };
  }

  if (stillMass >= 5 && still.temperature > 85) {
    return {
      tone: 'danger',
      text: '위험! 85°C 초과 — 당분이 타고 있습니다! 화력을 줄이거나 끄세요.',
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
      text: "경고! 메탄올(초류)이 냉각 코일로 유입 중! 분기를 '환풍구'로 돌리세요.",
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
      text: '3단계(초류 배출): 65~75°C 초록 연기 배출 중 — 메탄올 0.4g 미만까지 대기',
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
        text: "4단계(본류 포집): 초류 배출 완료! 분기를 '냉각 코일'로 전환하세요.",
      };
    }
    return {
      tone: 'success',
      text: '4단계(본류 포집 중): 78~84°C 유지하며 증류주 포집 중 (85°C 초과 주의)',
    };
  }

  if (stillMass >= 5 && still.liquid.ethanol < 2 && still.liquid.methanol < 0.4 && bottlerMass < 25) {
    return {
      tone: 'warn',
      text: '주의: 증류기에 에탄올이 부족합니다! 발효조에서 충분히 발효 후 이송하세요.',
    };
  }

  if (bottlerMass >= 25 && (stillMass < 5 || still.liquid.ethanol < 2)) {
    return {
      tone: 'success',
      text: "5단계(병입): 포집 완료! '증류액 병입' 버튼으로 결과물을 확인하세요.",
    };
  }

  if (stillMass >= 5 && still.temperature < 62) {
    return {
      tone: 'action',
      text:
        (still.heatLevel ?? 0) === 0
          ? "2단계(가열): 증류기 준비 완료 — 화덕을 '약불' 또는 '강불'로 켜세요."
          : "2단계(예열 중): 분기를 '환풍구'에 두고 65°C 초류 구간까지 가열하세요.",
    };
  }

  if (fermMass >= 5 && ferm.lidOpen) {
    return {
      tone: 'warn',
      text: "발효조 뚜껑 열림: 산화로 식초 생성 중 (충분히 산화 후 '발효조 병입')",
    };
  }

  if (fermMass >= 5 && ferm.liquid.flavor > 15 && ferm.liquid.ethanol < 40) {
    return {
      tone: 'info',
      text: "1단계(발효 중): 당분 → 에탄올 변환 중 (충분히 발효 후 '이송' 밸브 개방)",
    };
  }

  if (fermMass >= 5) {
    return {
      tone: 'action',
      text: "2단계(이송): 발효 완료! '이송' 밸브를 열어 구리 증류기로 옮기세요.",
    };
  }

  return {
    tone: 'success',
    text: "5단계(병입): 병입구에 액체가 모였습니다. '증류액 병입'으로 확인하세요.",
  };
}

/**
 * Draws the real-time 1F process guide banner at top-left without overlapping the exhaust hood.
 */
export function drawProcessGuide(ctx: CanvasRenderingContext2D, state: SimState): void {
  const guide = getGuideMessage(state);
  const style = TONE_STYLES[guide.tone];

  ctx.save();
  ctx.fillStyle = style.bg;
  ctx.strokeStyle = style.border;
  ctx.lineWidth = 2;
  roundRectPath(ctx, 24, 14, 590, 38, 19);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = style.text;
  ctx.font = 'bold 14px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(guide.text, 24 + 590 / 2, 38);
  ctx.restore();
}

export type BlockKind =
  | 'fermenter'
  | 'bottler'
  | 'stove'
  | 'still'
  | 'condenser'
  | 'diverter'
  | 'insulator'
  | 'fan'
  | 'icebox';

export type BlockCategory = 'brew' | 'distill' | 'env';

export interface BlockSpec {
  kind: BlockKind;
  name: string;
  category: BlockCategory;
  cost: number;
  description: string;
  acceptsLiquidIn: boolean;
  outputsLiquid: boolean;
  acceptsVaporIn: boolean;
  outputsVapor: boolean;
}

export const STARTING_CASH = 120;
export const INGREDIENT_BATCH_COST = 12;
export const DAY_DURATION_SEC = 90;
export const RENT_INTERVAL_DAYS = 5;
export const WEEKLY_RENT_BASE = 180;
export const FLOOR_EXPAND_6X2_COST = 240;

export const BLOCK_CATALOG: Record<BlockKind, BlockSpec> = {
  fermenter: {
    kind: 'fermenter',
    name: '발효조',
    category: 'brew',
    cost: 85,
    description: '당분을 에탄올과 발효열로 변환합니다. 주변 온도가 발효 속도와 잡미에 영향을 줍니다.',
    acceptsLiquidIn: true,
    outputsLiquid: true,
    acceptsVaporIn: false,
    outputsVapor: false,
  },
  bottler: {
    kind: 'bottler',
    name: '병입구',
    category: 'brew',
    cost: 60,
    description: '도착한 액체를 50mL 병 단위로 저장고에 병입합니다.',
    acceptsLiquidIn: true,
    outputsLiquid: false,
    acceptsVaporIn: true,
    outputsVapor: false,
  },
  stove: {
    kind: 'stove',
    name: '장작 화덕',
    category: 'distill',
    cost: 70,
    description: '바로 위 칸을 직접 가열하고 옆 칸으로 열을 확산합니다. 발효 보온 겸용입니다.',
    acceptsLiquidIn: false,
    outputsLiquid: false,
    acceptsVaporIn: false,
    outputsVapor: false,
  },
  still: {
    kind: 'still',
    name: '구리 증류기',
    category: 'distill',
    cost: 130,
    description: '화덕 위 칸에 올려 65/78/85°C 상변화로 알코올을 분리합니다.',
    acceptsLiquidIn: true,
    outputsLiquid: true,
    acceptsVaporIn: false,
    outputsVapor: true,
  },
  diverter: {
    kind: 'diverter',
    name: '분기 밸브',
    category: 'distill',
    cost: 90,
    description: '증기 경로를 환풍 배출과 냉각 포집으로 전환해 초류 독성을 컷팅합니다.',
    acceptsLiquidIn: false,
    outputsLiquid: false,
    acceptsVaporIn: true,
    outputsVapor: true,
  },
  condenser: {
    kind: 'condenser',
    name: '냉각 코일',
    category: 'distill',
    cost: 140,
    description: '증기를 95% 이상 응축합니다. 시원한 칸에 둘수록 효율이 유지됩니다.',
    acceptsLiquidIn: false,
    outputsLiquid: true,
    acceptsVaporIn: true,
    outputsVapor: false,
  },
  insulator: {
    kind: 'insulator',
    name: '단열벽',
    category: 'env',
    cost: 45,
    description: '인접 칸 사이의 열과 독가스 확산을 크게 차단합니다.',
    acceptsLiquidIn: false,
    outputsLiquid: false,
    acceptsVaporIn: false,
    outputsVapor: false,
  },
  fan: {
    kind: 'fan',
    name: '환풍기',
    category: 'env',
    cost: 75,
    description: '자기 칸과 인접 칸의 독가스를 배출하고 온도를 외기 쪽으로 환기합니다.',
    acceptsLiquidIn: false,
    outputsLiquid: false,
    acceptsVaporIn: false,
    outputsVapor: false,
  },
  icebox: {
    kind: 'icebox',
    name: '얼음 상자',
    category: 'env',
    cost: 100,
    description: '자기 칸과 인접 칸의 온도를 낮춰 저온 발효와 냉각 효율을 보조합니다.',
    acceptsLiquidIn: false,
    outputsLiquid: false,
    acceptsVaporIn: false,
    outputsVapor: false,
  },
};

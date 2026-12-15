export const AMBIENT_TEMP = 20;
export const FIXED_DT = 0.1;
export const SCORCH_TEMP_THRESHOLD = 85;

export interface SubstanceSpec {
  id: 'water' | 'ethanol' | 'methanol' | 'flavor';
  name: string;
  freezingPoint: number | null;
  boilingPoint: number | null;
  specificHeat: number; // J / (g * °C)
  latentHeat: number; // J / g
  volatile: boolean;
}

export const SUBSTANCES: Record<SubstanceSpec['id'], SubstanceSpec> = {
  water: {
    id: 'water',
    name: '물',
    freezingPoint: 0,
    boilingPoint: 100,
    specificHeat: 4.18,
    latentHeat: 2260,
    volatile: true,
  },
  ethanol: {
    id: 'ethanol',
    name: '에탄올',
    freezingPoint: -114,
    boilingPoint: 78,
    specificHeat: 2.44,
    latentHeat: 841,
    volatile: true,
  },
  methanol: {
    id: 'methanol',
    name: '메탄올',
    freezingPoint: -98,
    boilingPoint: 65,
    specificHeat: 2.53,
    latentHeat: 1100,
    volatile: true,
  },
  flavor: {
    id: 'flavor',
    name: '당분·풍미',
    freezingPoint: null,
    boilingPoint: null,
    specificHeat: 1.25,
    latentHeat: 0,
    volatile: false,
  },
};

export const ACIDITY_SPECIFIC_HEAT = 2.05;
export const SCORCH_SPECIFIC_HEAT = 1.2;

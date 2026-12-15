export interface LiquidMix {
  water: number; // g
  ethanol: number; // g
  methanol: number; // g
  flavor: number; // g (sugar & aroma solids)
  acidity: number; // g (acetic/organic acids)
  scorch: number; // g (caramelized/burnt compounds)
  yeast: number; // g (active catalyst)
}

export type HeatLevel = 0 | 1 | 2;
export type DiverterTarget = 'vent' | 'condenser';
export type NodeId = 'fermenter' | 'still' | 'condenser' | 'bottler';

export interface VesselNode {
  id: NodeId;
  label: string;
  liquid: LiquidMix;
  temperature: number; // °C
  thermalMassBase: number; // J / °C (vessel wall heat capacity)
  capacity: number; // g
  ambientLossCoeff: number; // J / (s * °C)
  lidOpen?: boolean;
  heatLevel?: HeatLevel;
  coolingPower?: number; // J / s
}

export interface VaporStream {
  water: number;
  ethanol: number;
  methanol: number;
  scorch: number;
}

export interface SimTelemetry {
  co2Rate: number;
  methanolVaporRate: number;
  ethanolVaporRate: number;
  waterVaporRate: number;
  scorchRate: number;
  transferRate: number;
  condenseRate: number;
  ventedMethanolTotal: number;
  condensedTotal: number;
}

export interface SimState {
  tick: number;
  timeSec: number;
  paused: boolean;
  speed: 1 | 2 | 4;
  ambientTemp: number;
  nodes: Record<NodeId, VesselNode>;
  fermenterToStillValve: boolean;
  diverter: DiverterTarget;
  vaporStream: VaporStream;
  telemetry: SimTelemetry;
}

export function createEmptyMix(): LiquidMix {
  return {
    water: 0,
    ethanol: 0,
    methanol: 0,
    flavor: 0,
    acidity: 0,
    scorch: 0,
    yeast: 0,
  };
}

export function cloneMix(mix: LiquidMix): LiquidMix {
  return { ...mix };
}

export function createEmptyVapor(): VaporStream {
  return {
    water: 0,
    ethanol: 0,
    methanol: 0,
    scorch: 0,
  };
}

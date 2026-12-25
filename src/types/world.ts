export type WeatherType = 'clear' | 'fog' | 'lightRain' | 'heavyRain' | 'snow';

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];

export type BuildingArchetype =
  | 'jieping'
  | 'library'
  | 'teaching'
  | 'teaching2'
  | 'morphology'
  | 'canteen'
  | 'intl'
  | 'dorm'
  | 'research'
  | 'youan'
  | 'context';

export interface BoundaryHit {
  point: Vec2;
  edge: 'west' | 'east' | 'north' | 'south';
}

export interface WaterwayData {
  id: number;
  name: string;
  width: number;
  points: Vec2[];
  boundaryHits: BoundaryHit[];
}

export interface SubwayData {
  id: number;
  name: string;
  points: Vec2[];
  boundaryHits: BoundaryHit[];
}

export interface RoadData {
  id: number;
  highway: string;
  name: string;
  width: number;
  layer: number;
  bridge: boolean;
  oneway: boolean;
  points: Vec2[];
}

export interface FootwayData {
  id: number;
  bridge: boolean;
  points: Vec2[];
}

export interface ParkData {
  name: string;
  kind: 'campus' | 'park';
  polygon: Vec2[];
}

export interface BuildingData {
  id: number;
  name: string;
  archetype: BuildingArchetype;
  height: number;
  levels: number;
  inCampus: boolean;
  polygon: Vec2[];
}

export interface LandmarkData {
  id: string;
  name: string;
  en: string;
  desc: string;
  pos: Vec3;
  camTarget: Vec3;
  zoom: number;
}

export interface WorldData {
  meta: {
    halfSize: number;
    depth: number;
    centerLat: number;
    centerLon: number;
    waterLevel: number;
    riverbedLevel: number;
    subwayLevel: number;
  };
  waterways: WaterwayData[];
  subways: SubwayData[];
  roads: RoadData[];
  footways: FootwayData[];
  parks: ParkData[];
  buildings: BuildingData[];
  sports: {
    southTrack: { nw: Vec2; se: Vec2 };
    southBasketball: { nw: Vec2; se: Vec2; count: number };
    northCourts: Vec2[][];
  };
  bridges: {
    jinye: { name: string; start: Vec2; end: Vec2; width: number };
    yulinWest: { name: string; start: Vec2; end: Vec2; width: number };
  };
  landmarks: LandmarkData[];
}

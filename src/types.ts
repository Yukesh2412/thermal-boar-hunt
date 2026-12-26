import * as THREE from 'three';

export enum ThermalPalette {
  WhiteHot = 0,
  BlackHot = 1,
  Ironbow = 2,
}

export type BoarBehaviorState =
  | 'GRAZING'
  | 'ALERT'
  | 'FLEEING'
  | 'WOUNDED'
  | 'DOWNED';

export type HitZone = 'HEAD' | 'VITALS' | 'BODY' | 'LIMBS';

export type WoundKind = 'NONE' | 'BODY' | 'LIMBS';

export interface BoarHitboxResult {
  hit: boolean;
  zone?: HitZone;
  distance?: number;
  point?: THREE.Vector3;
}

export interface RifleConfig {
  muzzleVelocity: number; // m/s (e.g. 760 for .308 suppressed, 325 for subsonic)
  dragCoefficient: number; // simplified ballistic drag factor
  magazineCapacity: number;
  zeroMeters: number;
}

export type ChamberState = 'READY' | 'SPENT' | 'CYCLING' | 'EMPTY' | 'RELOADING';

export type AmmoType = '308_SUP' | '300_SUB';

export interface RifleStatus {
  chamber: ChamberState;
  ammoType: AmmoType;
  magAmmo: number;
  magCapacity: number;
  zoom: number;
  zeroMeters: number;
  isAds: boolean;
  isHoldingBreath: boolean;
  barrelHeat: number; // 0..1
}

export interface BallisticStepResult {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  age: number;
}

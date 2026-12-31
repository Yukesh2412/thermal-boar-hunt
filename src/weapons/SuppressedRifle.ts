import * as THREE from 'three';
import { AsmrAudioEngine } from '../audio/AsmrAudioEngine';
import { createThermalMaterial, setThermalTemperature } from '../thermal/ThermalMaterial';
import { AmmoType, ChamberState, RifleConfig, RifleStatus } from '../types';

export const ZOOM_LEVELS = [1.5, 3.0, 6.0, 12.0, 20.0];
export const ZERO_LEVELS = [50, 100, 150, 200, 300, 400];

// Bolt-action / reload timings in seconds. After a shot the bolt cycles
// automatically (eject casing, chamber next round); when the magazine reaches
// 0 the rifle reloads automatically. Mid-magazine manual reload stays allowed.
const POST_SHOT_DELAY = 0.14;
const BOLT_UNLOCK_TIME = 0.16;
const BOLT_PULL_TIME = 0.28;
const BOLT_CLOSE_TIME = 0.28;
const BOLT_CYCLE_DURATION = BOLT_UNLOCK_TIME + BOLT_PULL_TIME + BOLT_CLOSE_TIME + 0.08;
const RELOAD_DURATION = 2.2;
const RELOAD_DROP_TIME = 0.55;
const RELOAD_MAG_IN_START = 1.05;
const RELOAD_MAG_IN_TIME = 0.55;
const RELOAD_BOLT_START = RELOAD_MAG_IN_START + RELOAD_MAG_IN_TIME;
const RELOAD_LOCK_TIME = 1.95;

interface EjectedBrass {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  age: number;
  bounces: number;
  settled: boolean;
}

export class SuppressedRifle {
  public readonly root = new THREE.Group();
  public readonly config: RifleConfig = {
    muzzleVelocity: 760,
    dragCoefficient: 0.00052,
    magazineCapacity: 7,
    zeroMeters: 100,
  };

  private chamber: ChamberState = 'READY';
  private ammoType: AmmoType = '308_SUP';
  private magAmmo = 7;
  private zoomIndex = 1; // 3.0x default
  private customZoom: number | null = null;
  private zeroIndex = 1; // 100m default
  private isAds = true; // Start engaged in optic
  private isHoldingBreath = false;
  private barrelHeat = 0;
  private breathBeatTimer = 0;

  // Animation & recoil state
  private boltGroup = new THREE.Group();
  private magMesh!: THREE.Mesh;
  private suppressorMat!: THREE.ShaderMaterial;
  private cycleTimer = 0;
  private cycleStage = 0;
  private reloadTimer = 0;
  private reloadStage = 0;
  private postShotDelay = 0;
  private pendingEject: { quat: THREE.Quaternion; pos: THREE.Vector3 } | null = null;

  public recoilPitch = 0;
  public recoilYaw = 0;
  public recoilKick = 0;
  public scopeBlend = 1.0;

  private brassList: EjectedBrass[] = [];
  private sharedBrassGeo = new THREE.CylinderGeometry(0.006, 0.006, 0.042, 6);
  private worldScene: THREE.Scene;
  private audio: AsmrAudioEngine;

  // Reused by HUD/input/ballistics; callers only read the current frame's view.
  private readonly status: RifleStatus = {
    chamber: 'READY',
    ammoType: '308_SUP',
    magAmmo: 7,
    magCapacity: 7,
    zoom: ZOOM_LEVELS[1],
    zeroMeters: ZERO_LEVELS[1],
    isAds: true,
    isHoldingBreath: false,
    barrelHeat: 0,
  };
  private readonly lowPos = new THREE.Vector3(0.14, -0.16, -0.26);
  private readonly adsPos = new THREE.Vector3(0.0, -0.055, -0.18);

  constructor(worldScene: THREE.Scene, audio: AsmrAudioEngine) {
    this.worldScene = worldScene;
    this.audio = audio;
    this.buildModel();
  }

  private buildModel(): void {
    const stockMat = createThermalMaterial({ temperature: 0.24, coreTemperature: 0.27 });
    const metalMat = createThermalMaterial({ temperature: 0.28, coreTemperature: 0.31 });
    this.suppressorMat = createThermalMaterial({ temperature: 0.28, coreTemperature: 0.32 });

    // Chassis / Stock
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.075, 0.62), stockMat);
    stock.position.set(0, -0.055, -0.15);
    this.root.add(stock);

    // Receiver
    const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.06, 0.24), metalMat);
    receiver.position.set(0, -0.01, -0.25);
    this.root.add(receiver);

    // Fluted Barrel
    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.012, 0.015, 0.48, 10),
      metalMat
    );
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.0, -0.6);
    this.root.add(barrel);

    // Suppressor (heats up on firing)
    const suppressor = new THREE.Mesh(
      new THREE.CylinderGeometry(0.024, 0.024, 0.24, 12),
      this.suppressorMat
    );
    suppressor.rotation.x = Math.PI / 2;
    suppressor.position.set(0, 0.0, -0.92);
    this.root.add(suppressor);

    // Thermal Scope Body
    const scopeTube = new THREE.Mesh(
      new THREE.CylinderGeometry(0.022, 0.022, 0.28, 12),
      metalMat
    );
    scopeTube.rotation.x = Math.PI / 2;
    scopeTube.position.set(0, 0.055, -0.27);
    this.root.add(scopeTube);

    const scopeBell = new THREE.Mesh(
      new THREE.CylinderGeometry(0.032, 0.024, 0.09, 12),
      metalMat
    );
    scopeBell.rotation.x = Math.PI / 2;
    scopeBell.position.set(0, 0.055, -0.43);
    this.root.add(scopeBell);

    // Bolt assembly
    this.boltGroup.position.set(0, 0.005, -0.24);
    const boltBody = new THREE.Mesh(
      new THREE.CylinderGeometry(0.01, 0.01, 0.14, 8),
      metalMat
    );
    boltBody.rotation.x = Math.PI / 2;
    this.boltGroup.add(boltBody);

    const boltHandle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.006, 0.006, 0.055, 6),
      metalMat
    );
    boltHandle.rotation.z = Math.PI / 2;
    boltHandle.position.set(0.028, 0, 0.04);
    this.boltGroup.add(boltHandle);

    const boltKnob = new THREE.Mesh(new THREE.SphereGeometry(0.011, 8, 8), metalMat);
    boltKnob.position.set(0.056, 0, 0.04);
    this.boltGroup.add(boltKnob);
    this.root.add(this.boltGroup);

    // Magazine
    this.magMesh = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.11, 0.085), stockMat);
    this.magMesh.position.set(0, -0.11, -0.25);
    this.root.add(this.magMesh);

    this.root.position.set(0.11, -0.12, -0.22);
  }

  public get isTransitioning(): boolean {
    return this.chamber === 'CYCLING' || this.chamber === 'RELOADING';
  }

  public getStatus(): RifleStatus {
    const s = this.status;
    s.chamber = this.chamber;
    s.ammoType = this.ammoType;
    s.magAmmo = this.magAmmo;
    s.magCapacity = this.config.magazineCapacity;
    s.zoom = this.customZoom ?? ZOOM_LEVELS[this.zoomIndex];
    s.zeroMeters = ZERO_LEVELS[this.zeroIndex];
    s.isAds = this.isAds;
    s.isHoldingBreath = this.isHoldingBreath;
    s.barrelHeat = this.barrelHeat;
    return s;
  }

  public toggleAmmoType(): void {
    this.ammoType = this.ammoType === '308_SUP' ? '300_SUB' : '308_SUP';
    if (this.ammoType === '300_SUB') {
      this.config.muzzleVelocity = 320;
      this.config.dragCoefficient = 0.00068;
    } else {
      this.config.muzzleVelocity = 760;
      this.config.dragCoefficient = 0.00052;
    }
    this.audio.playZoomClick();
  }

  public setAds(ads: boolean): void {
    if (this.isAds !== ads) {
      this.isAds = ads;
      this.audio.playAdsToggle(ads);
    }
  }

  public toggleAds(): void {
    this.isAds = !this.isAds;
    this.audio.playAdsToggle(this.isAds);
  }

  public setHoldingBreath(hold: boolean): void {
    if (this.isHoldingBreath !== hold) {
      this.isHoldingBreath = hold;
      this.audio.playBreath(hold ? 'INHALE' : 'EXHALE');
    }
  }

  public stepZoom(dir: 1 | -1): void {
    this.customZoom = null;
    const next = Math.max(0, Math.min(ZOOM_LEVELS.length - 1, this.zoomIndex + dir));
    if (next !== this.zoomIndex) {
      this.zoomIndex = next;
      this.audio.playZoomClick();
    }
  }

  public cycleZoom(): void {
    this.customZoom = null;
    this.zoomIndex = (this.zoomIndex + 1) % ZOOM_LEVELS.length;
    this.audio.playZoomClick();
  }

  public setZoom(zoom: number): void {
    const minZ = ZOOM_LEVELS[0];
    const maxZ = ZOOM_LEVELS[ZOOM_LEVELS.length - 1];
    const clamped = Math.max(minZ, Math.min(maxZ, zoom));
    const prev = this.customZoom ?? ZOOM_LEVELS[this.zoomIndex];
    if (Math.floor(prev * 2) !== Math.floor(clamped * 2)) {
      this.audio.playZoomClick();
    }
    this.customZoom = clamped;
  }

  public stepZero(dir: 1 | -1): void {
    const next = Math.max(0, Math.min(ZERO_LEVELS.length - 1, this.zeroIndex + dir));
    if (next !== this.zeroIndex) {
      this.zeroIndex = next;
      this.config.zeroMeters = ZERO_LEVELS[this.zeroIndex];
      this.audio.playTurretClick();
    }
  }

  /**
   * Attempts to fire. Returns true if a round was discharged.
   * The camera pose lets the automatic bolt cycle eject hot brass from the
   * current viewpoint without the caller having to drive the bolt manually.
   */
  public tryFire(
    cameraWorldQuat?: THREE.Quaternion,
    cameraWorldPos?: THREE.Vector3
  ): boolean {
    if (this.chamber === 'READY' && this.magAmmo > 0) {
      const subsonic = this.ammoType === '300_SUB';
      this.chamber = 'SPENT';
      this.magAmmo = Math.max(0, this.magAmmo - 1);
      this.postShotDelay = POST_SHOT_DELAY;
      if (cameraWorldQuat && cameraWorldPos) {
        this.pendingEject = {
          quat: cameraWorldQuat.clone(),
          pos: cameraWorldPos.clone(),
        };
      }
      this.barrelHeat = Math.min(1.0, this.barrelHeat + (subsonic ? 0.18 : 0.3));
      const recoilScale = subsonic ? 0.55 : 1.0;
      this.recoilPitch += (0.022 + Math.random() * 0.006) * recoilScale;
      this.recoilYaw += (Math.random() - 0.5) * 0.008 * recoilScale;
      this.recoilKick = recoilScale;
      this.audio.playSuppressedShot(subsonic);
      return true;
    }

    // During the short post-shot pause, cycling bolt, reload, or empty mag the
    // trigger is locked. Only a genuine manual attempt on a dead chamber clicks.
    if (this.chamber === 'EMPTY') {
      this.audio.playDryClick();
    }
    return false;
  }

  public startBoltCycle(cameraWorldQuat: THREE.Quaternion, cameraWorldPos: THREE.Vector3): void {
    if (this.chamber === 'CYCLING' || this.chamber === 'RELOADING') return;
    if (this.chamber === 'READY') return; // already chambered
    if (this.chamber === 'EMPTY' && this.magAmmo <= 0) {
      this.beginReload();
      return;
    }

    // Manual bolt work can start the cycle immediately, using the latest pose.
    this.postShotDelay = 0;
    this.pendingEject = { quat: cameraWorldQuat.clone(), pos: cameraWorldPos.clone() };
    this.beginBoltCycle();
  }

  private beginBoltCycle(): void {
    this.chamber = 'CYCLING';
    this.cycleTimer = 0;
    this.cycleStage = 0;
    this.audio.playBoltUnlock();
  }

  public startReload(): void {
    if (this.chamber === 'RELOADING') return;
    if (this.magAmmo >= this.config.magazineCapacity && this.chamber === 'READY') return;
    this.beginReload();
  }

  private beginReload(): void {
    this.postShotDelay = 0;
    // A live/spent case is ejected as the cycle is interrupted for a fresh mag.
    if ((this.chamber === 'SPENT' || this.chamber === 'CYCLING') && this.pendingEject) {
      this.spawnBrass(this.pendingEject.quat, this.pendingEject.pos);
    }
    this.pendingEject = null;
    this.boltGroup.rotation.z = 0;
    this.boltGroup.position.z = -0.24;
    this.magMesh.position.y = -0.11;
    this.chamber = 'RELOADING';
    this.reloadTimer = 0;
    this.reloadStage = 0;
    this.audio.playMagOut();
  }

  private spawnBrass(cameraQuat: THREE.Quaternion, cameraPos: THREE.Vector3): void {
    const mat = createThermalMaterial({ temperature: 0.98, coreTemperature: 1.0 });
    const mesh = new THREE.Mesh(this.sharedBrassGeo, mat);

    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cameraQuat);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(cameraQuat);
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(cameraQuat);

    mesh.position
      .copy(cameraPos)
      .addScaledVector(right, 0.14)
      .addScaledVector(up, -0.06)
      .addScaledVector(forward, 0.28);

    const vel = right
      .clone()
      .multiplyScalar(1.8 + Math.random() * 0.6)
      .addScaledVector(up, 1.4 + Math.random() * 0.4)
      .addScaledVector(forward, -0.3);

    this.worldScene.add(mesh);
    this.brassList.push({
      mesh,
      mat,
      vel,
      angVel: new THREE.Vector3(12, 18, 9),
      age: 0,
      bounces: 0,
      settled: false,
    });
  }

  public update(dt: number, getTerrainY: (x: number, z: number) => number): void {
    // Heartbeat ASMR pulse when holding breath
    if (this.isHoldingBreath) {
      this.breathBeatTimer -= dt;
      if (this.breathBeatTimer <= 0) {
        this.breathBeatTimer = 0.92;
        this.audio.playHeartbeat();
      }
    } else {
      this.breathBeatTimer = 0.15;
    }

    // Cool suppressor gradually
    this.barrelHeat = Math.max(0, this.barrelHeat - dt * 0.045);
    const supTemp = 0.28 + this.barrelHeat * 0.68;
    setThermalTemperature(this.suppressorMat, supTemp, supTemp + 0.04);

    // Recoil recovery
    this.recoilPitch = THREE.MathUtils.lerp(this.recoilPitch, 0, Math.min(1, dt * 8.5));
    this.recoilYaw = THREE.MathUtils.lerp(this.recoilYaw, 0, Math.min(1, dt * 8.5));
    this.recoilKick = THREE.MathUtils.lerp(this.recoilKick, 0, Math.min(1, dt * 11.0));

    // Smooth ADS blend
    const targetScope = this.isAds && this.chamber !== 'RELOADING' ? 1.0 : 0.0;
    this.scopeBlend = THREE.MathUtils.lerp(this.scopeBlend, targetScope, Math.min(1, dt * 12.0));

    // Brief post-shot pause, then the bolt cycles automatically so each shot
    // is followed by a realistic casing-eject / next-round-chamber gap.
    if (this.chamber === 'SPENT' && this.postShotDelay > 0) {
      this.postShotDelay -= dt;
      if (this.postShotDelay <= 0) {
        this.postShotDelay = 0;
        this.beginBoltCycle();
      }
    }

    // Bolt cycle animation (eject brass, strip next round, lock down)
    if (this.chamber === 'CYCLING') {
      this.cycleTimer += dt;
      const pullEnd = BOLT_UNLOCK_TIME + BOLT_PULL_TIME;
      const closeEnd = pullEnd + BOLT_CLOSE_TIME;
      if (this.cycleTimer < BOLT_UNLOCK_TIME) {
        this.boltGroup.rotation.z = THREE.MathUtils.lerp(
          0,
          -1.1,
          this.cycleTimer / BOLT_UNLOCK_TIME
        );
        this.boltGroup.position.z = -0.24;
      } else if (this.cycleTimer < pullEnd) {
        if (this.cycleStage === 0) {
          this.cycleStage = 1;
          this.audio.playBoltPull();
          if (this.pendingEject) {
            this.spawnBrass(this.pendingEject.quat, this.pendingEject.pos);
            this.pendingEject = null;
          }
        }
        const p = (this.cycleTimer - BOLT_UNLOCK_TIME) / BOLT_PULL_TIME;
        this.boltGroup.rotation.z = -1.1;
        this.boltGroup.position.z = -0.24 + Math.sin(p * Math.PI) * 0.11;
      } else if (this.cycleTimer < closeEnd) {
        if (this.cycleStage === 1) {
          this.cycleStage = 2;
          this.audio.playBoltLock();
        }
        const p = (this.cycleTimer - pullEnd) / BOLT_CLOSE_TIME;
        this.boltGroup.position.z = -0.24;
        this.boltGroup.rotation.z = THREE.MathUtils.lerp(-1.1, 0, p);
      } else if (this.cycleTimer >= BOLT_CYCLE_DURATION) {
        this.boltGroup.rotation.z = 0;
        this.boltGroup.position.z = -0.24;
        if (this.magAmmo > 0) {
          this.chamber = 'READY';
        } else {
          this.chamber = 'EMPTY';
          this.beginReload();
        }
      }
    } else if (this.chamber === 'RELOADING') {
      // Reload is only complete at the end of the full animation; the rifle
      // cannot fire or be re-reloaded while the swap/charging sequence runs.
      this.reloadTimer += dt;
      const t = this.reloadTimer;
      const magInEnd = RELOAD_MAG_IN_START + RELOAD_MAG_IN_TIME;
      if (t < RELOAD_DROP_TIME) {
        this.magMesh.position.y = -0.11 - (t / RELOAD_DROP_TIME) * 0.16;
      } else if (t < RELOAD_MAG_IN_START) {
        this.magMesh.position.y = -0.27;
      } else if (t < magInEnd) {
        if (this.reloadStage === 0) {
          this.reloadStage = 1;
          this.audio.playMagIn();
        }
        const p = (t - RELOAD_MAG_IN_START) / RELOAD_MAG_IN_TIME;
        this.magMesh.position.y = -0.27 + p * 0.16;
      } else if (t < RELOAD_DURATION) {
        this.magMesh.position.y = -0.11;
        if (this.reloadStage === 1 && t >= RELOAD_BOLT_START) {
          this.reloadStage = 2;
          this.audio.playBoltPull();
        }
        if (this.reloadStage === 2 && t >= RELOAD_LOCK_TIME) {
          this.reloadStage = 3;
          this.audio.playBoltLock();
        }
      } else {
        this.magMesh.position.y = -0.11;
        this.magAmmo = this.config.magazineCapacity;
        this.chamber = this.magAmmo > 0 ? 'READY' : 'EMPTY';
        if (this.reloadStage < 3) this.audio.playBoltLock();
        this.reloadStage = 0;
      }
    }

    // Rifle position in low-ready vs ADS (scratch vectors, zero per-frame GC)
    this.adsPos.set(0.0, -0.055, -0.18 + this.recoilKick * 0.045);
    this.root.position.lerpVectors(this.lowPos, this.adsPos, this.scopeBlend);
    this.root.visible = this.scopeBlend < 0.92;

    // Update ejected brass cooling & physics
    for (let i = this.brassList.length - 1; i >= 0; i--) {
      const b = this.brassList[i];
      b.age += dt;
      if (!b.settled) {
        b.vel.y -= 9.81 * dt;
        b.mesh.position.addScaledVector(b.vel, dt);
        b.mesh.rotation.x += b.angVel.x * dt;
        b.mesh.rotation.y += b.angVel.y * dt;
        b.mesh.rotation.z += b.angVel.z * dt;
        const groundY = getTerrainY(b.mesh.position.x, b.mesh.position.z) + 0.01;
        if (b.mesh.position.y <= groundY) {
          b.mesh.position.y = groundY;
          if (b.bounces < 3 && Math.abs(b.vel.y) > 0.35) {
            this.audio.playBrassBounce(b.bounces);
            b.bounces += 1;
            b.vel.y = Math.abs(b.vel.y) * 0.42;
            b.vel.x *= 0.55;
            b.vel.z *= 0.55;
            b.angVel.multiplyScalar(0.6);
          } else {
            b.vel.set(0, 0, 0);
            b.settled = true;
          }
        }
      }
      // Cool brass from 1.0 -> 0.24 over 8 seconds
      const t = Math.max(0.24, 1.0 - b.age * 0.095);
      setThermalTemperature(b.mat, t, t);
      if (b.age > 12) {
        this.worldScene.remove(b.mesh);
        b.mat.dispose();
        this.brassList.splice(i, 1);
      }
    }
  }
}

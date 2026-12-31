import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { intersectSegmentSphere } from '../ballistics/Ballistics';
import { createThermalMaterial, setThermalTemperature } from '../thermal/ThermalMaterial';
import { BoarBehaviorState, BoarHitboxResult, HitZone, WoundKind } from '../types';

export type BoarSoundEvent = {
  kind: 'SQUEAL' | 'GRUNT' | 'RUSTLE';
  position: THREE.Vector3;
  delaySec?: number;
  force?: boolean;
};

export interface BoarInstance {
  id: number;
  sounderId: number;
  sounderHome: THREE.Vector3;
  scale: number;
  group: THREE.Group;
  modelRoot: THREE.Object3D | null;
  headGroup: THREE.Group;
  legs: THREE.Mesh[];
  coreMat: THREE.ShaderMaterial;
  extremityMat: THREE.ShaderMaterial;
  mixer: THREE.AnimationMixer | null;
  actions: Partial<Record<'idle' | 'walk' | 'run' | 'sniff' | 'death', THREE.AnimationAction>>;
  activeActionName: string | null;
  usesGltfModel: boolean;
  state: BoarBehaviorState;
  woundKind: WoundKind;
  health: number;
  temperature: number;
  position: THREE.Vector3;
  heading: number;
  speed: number;
  targetSpeed: number;
  bankAngle: number;
  tumblePitch: number;
  tumbleRoll: number;
  slideVelocity: THREE.Vector3;
  targetPos: THREE.Vector3;
  stateTimer: number;
  reactionDelay: number;
  pendingFleeOrigin: THREE.Vector3 | null;
  gaitPhase: number;
  breathTimer: number;
  soundTimer: number;
  bleedTimer: number;
  zigZagTimer: number;
  hitJoltTimer: number;
  downSide: number;
  /** Cached terrain normal so grazing boars do not sample 4 heights every frame. */
  terrainNormal: THREE.Vector3;
  terrainNormalX: number;
  terrainNormalZ: number;
}

export interface ThermalParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  isBlood: boolean;
}

export interface BloodSpill {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  age: number;
  maxAge: number;
}

interface LoadedBoarTemplate {
  scene: THREE.Object3D;
  clips: Record<string, THREE.AnimationClip>;
}

export class BoarSimulation {
  public readonly group = new THREE.Group();
  public readonly boars: BoarInstance[] = [];
  public readonly bloodSpills: BloodSpill[] = [];
  public onBoarSound?: (ev: BoarSoundEvent) => void;

  private particles: ThermalParticle[] = [];
  private nextId = 1;
  private getTerrainY: (x: number, z: number) => number;
  private template: LoadedBoarTemplate | null = null;
  private ambientGruntCooldown = 5.0;

  private torsoGeo = new THREE.SphereGeometry(0.38, 12, 10);
  private neckGeo = new THREE.CylinderGeometry(0.24, 0.31, 0.35, 10);
  private headGeo = new THREE.ConeGeometry(0.2, 0.42, 10);
  private snoutGeo = new THREE.CylinderGeometry(0.085, 0.1, 0.08, 8);
  private earGeo = new THREE.ConeGeometry(0.06, 0.14, 5);
  private legGeo = new THREE.CylinderGeometry(0.055, 0.038, 0.42, 7);
  private particleGeo = new THREE.SphereGeometry(0.11, 5, 4);
  private bloodShardGeo = new THREE.SphereGeometry(0.045, 5, 4);
  private spillGeo = new THREE.CircleGeometry(0.24, 8);

  private sharedDustMat = createThermalMaterial({
    temperature: 0.52,
    coreTemperature: 0.62,
    transparent: true,
    opacity: 0.55,
  });
  private sharedBloodMat = createThermalMaterial({
    temperature: 0.94,
    coreTemperature: 0.99,
  });

  // Pools: firing/wounding repeatedly used to allocate meshes, materials and
  // vectors inside the render loop. Reuse the same 44 spills and particle slots.
  private dustParticlePool: ThermalParticle[] = [];
  private bloodParticlePool: ThermalParticle[] = [];
  private spillPool: BloodSpill[] = [];

  // Reusable scratch vectors for terrain normal alignment and movement.
  private tmpUp = new THREE.Vector3(0, 1, 0);
  private tmpSlopeQuat = new THREE.Quaternion();
  private tmpYawQuat = new THREE.Quaternion();
  private tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private tmpDir = new THREE.Vector3();
  private tmpMouthPos = new THREE.Vector3();
  private tmpTarget = new THREE.Vector3();

  constructor(getTerrainY: (x: number, z: number) => number) {
    this.getTerrainY = getTerrainY;
    this.torsoGeo.scale(0.85, 0.92, 1.55);
    this.legGeo.translate(0, -0.21, 0);
    this.spillGeo.rotateX(-Math.PI / 2);
  }

  public async loadRealBoarModel(url = '/models/wild-boar.glb'): Promise<void> {
    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync(url);

    const clips: Record<string, THREE.AnimationClip> = {};
    for (const clip of gltf.animations) {
      clips[clip.name.toLowerCase()] = clip;
    }

    this.template = { scene: gltf.scene, clips };

    for (const boar of this.boars) {
      if (!boar.usesGltfModel) {
        this.attachRealModelToBoar(boar);
      }
    }
  }

  public spawnInitialSounders(): void {
    this.spawnSounder(1, new THREE.Vector3(-16, 0, -90), 5);
    this.spawnSounder(2, new THREE.Vector3(32, 0, -148), 5);
    this.spawnSounder(3, new THREE.Vector3(-48, 0, -118), 4);
    this.spawnSounder(4, new THREE.Vector3(14, 0, -230), 4);
  }

  public spawnSounder(sounderId: number, center: THREE.Vector3, count: number): void {
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.5;
      const radius = 2.5 + Math.random() * 7.5;
      const x = center.x + Math.cos(angle) * radius;
      const z = center.z + Math.sin(angle) * radius;
      const scale = i === 0 ? 1.18 : 0.72 + Math.random() * 0.38;
      this.createBoar(sounderId, center.clone(), new THREE.Vector3(x, this.getTerrainY(x, z), z), scale);
    }
  }

  private attachRealModelToBoar(boar: BoarInstance): void {
    if (!this.template) return;

    while (boar.group.children.length > 0) {
      boar.group.remove(boar.group.children[0]);
    }
    // Dispose replaced fallback ShaderMaterials to avoid leaking WebGL programs
    if (boar.extremityMat && boar.extremityMat !== boar.coreMat) {
      boar.extremityMat.dispose();
    }
    if (boar.coreMat) {
      boar.coreMat.dispose();
    }
    boar.legs = [];

    const cloned = SkeletonUtils.clone(this.template.scene);
    cloned.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        const isSkinned = Boolean((obj as THREE.SkinnedMesh).isSkinnedMesh);
        boar.coreMat = createThermalMaterial({
          temperature: 0.42,
          coreTemperature: 0.72,
          noiseScale: 6.5,
          noiseAmplitude: 0.045,
          skinned: isSkinned,
          extremityCooling: true,
        });
        boar.extremityMat = boar.coreMat;
        mesh.material = boar.coreMat;
        mesh.frustumCulled = true;
        if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
          (obj as THREE.SkinnedMesh).computeBoundingSphere();
        }
      }
    });

    boar.group.add(cloned);
    boar.modelRoot = cloned;
    boar.usesGltfModel = true;

    const mixer = new THREE.AnimationMixer(cloned);
    boar.mixer = mixer;
    boar.actions = {};
    for (const key of ['idle', 'walk', 'run', 'sniff', 'death'] as const) {
      const clip = this.template.clips[key];
      if (clip) {
        const action = mixer.clipAction(clip);
        if (key === 'death') {
          action.setLoop(THREE.LoopOnce, 1);
          action.clampWhenFinished = true;
        }
        boar.actions[key] = action;
      }
    }
    boar.activeActionName = null;
    this.playAnimation(boar, boar.speed > 0.1 ? 'walk' : 'sniff', 0);
  }

  private playAnimation(
    boar: BoarInstance,
    name: 'idle' | 'walk' | 'run' | 'sniff' | 'death',
    fadeSeconds = 0.22,
    timeScale = 1.0
  ): void {
    if (!boar.usesGltfModel) return;
    const nextAction = boar.actions[name];
    if (!nextAction) return;

    if (boar.activeActionName === name) {
      nextAction.setEffectiveTimeScale(timeScale);
      return;
    }

    const prevAction = boar.activeActionName
      ? boar.actions[boar.activeActionName as keyof typeof boar.actions]
      : undefined;

    nextAction.enabled = true;
    nextAction.reset();
    nextAction.setEffectiveWeight(1);
    nextAction.setEffectiveTimeScale(timeScale);
    nextAction.play();

    if (prevAction && prevAction !== nextAction && fadeSeconds > 0) {
      prevAction.enabled = true;
      prevAction.crossFadeTo(nextAction, fadeSeconds, true);
    }
    boar.activeActionName = name;
  }

  private createBoar(
    sounderId: number,
    sounderHome: THREE.Vector3,
    position: THREE.Vector3,
    scale: number
  ): BoarInstance {
    const coreMat = createThermalMaterial({
      temperature: 0.88,
      coreTemperature: 0.98,
      noiseScale: 6.0,
      noiseAmplitude: 0.04,
    });
    const extremityMat = createThermalMaterial({
      temperature: 0.72,
      coreTemperature: 0.82,
      noiseScale: 6.0,
      noiseAmplitude: 0.04,
    });

    const boarGroup = new THREE.Group();
    boarGroup.scale.setScalar(scale);

    const torso = new THREE.Mesh(this.torsoGeo, coreMat);
    torso.position.set(0, 0.52, 0);
    boarGroup.add(torso);

    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.54, 0.44);

    const neck = new THREE.Mesh(this.neckGeo, coreMat);
    neck.rotation.x = Math.PI / 2.4;
    neck.position.set(0, 0.02, 0.08);
    headGroup.add(neck);

    const head = new THREE.Mesh(this.headGeo, coreMat);
    head.rotation.x = Math.PI / 2.1;
    head.position.set(0, -0.02, 0.28);
    headGroup.add(head);

    const snout = new THREE.Mesh(this.snoutGeo, extremityMat);
    snout.rotation.x = Math.PI / 2;
    snout.position.set(0, -0.05, 0.49);
    headGroup.add(snout);

    const leftEar = new THREE.Mesh(this.earGeo, extremityMat);
    leftEar.position.set(-0.11, 0.14, 0.18);
    leftEar.rotation.z = 0.35;
    headGroup.add(leftEar);

    const rightEar = new THREE.Mesh(this.earGeo, extremityMat);
    rightEar.position.set(0.11, 0.14, 0.18);
    rightEar.rotation.z = -0.35;
    headGroup.add(rightEar);

    boarGroup.add(headGroup);

    const legOffsets: [number, number, number][] = [
      [-0.17, 0.38, 0.34],
      [0.17, 0.38, 0.34],
      [-0.17, 0.38, -0.34],
      [0.17, 0.38, -0.34],
    ];
    const legs: THREE.Mesh[] = legOffsets.map(([lx, ly, lz]) => {
      const leg = new THREE.Mesh(this.legGeo, extremityMat);
      leg.position.set(lx, ly, lz);
      boarGroup.add(leg);
      return leg;
    });

    boarGroup.position.copy(position);
    const heading = Math.random() * Math.PI * 2;
    boarGroup.rotation.y = heading;
    this.group.add(boarGroup);

    const boar: BoarInstance = {
      id: this.nextId++,
      sounderId,
      sounderHome,
      scale,
      group: boarGroup,
      modelRoot: null,
      headGroup,
      legs,
      coreMat,
      extremityMat,
      mixer: null,
      actions: {},
      activeActionName: null,
      usesGltfModel: false,
      state: 'GRAZING',
      woundKind: 'NONE',
      health: 100,
      temperature: 1.0,
      position: position.clone(),
      heading,
      speed: 0.7,
      targetSpeed: 0.7,
      bankAngle: 0,
      tumblePitch: 0,
      tumbleRoll: 0,
      slideVelocity: new THREE.Vector3(),
      targetPos: position
        .clone()
        .add(new THREE.Vector3((Math.random() - 0.5) * 16, 0, (Math.random() - 0.5) * 16)),
      stateTimer: 2 + Math.random() * 6,
      reactionDelay: 0,
      pendingFleeOrigin: null,
      gaitPhase: Math.random() * Math.PI * 2,
      breathTimer: 2 + Math.random() * 4,
      soundTimer: 4 + Math.random() * 8,
      bleedTimer: 0.2,
      zigZagTimer: 0.8 + Math.random() * 0.8,
      hitJoltTimer: 0,
      downSide: Math.random() < 0.5 ? 1 : -1,
      terrainNormal: new THREE.Vector3(0, 1, 0),
      terrainNormalX: Number.NaN,
      terrainNormalZ: Number.NaN,
    };

    if (this.template) {
      this.attachRealModelToBoar(boar);
    }

    this.boars.push(boar);
    return boar;
  }

  public checkBallisticHit(
    segStart: THREE.Vector3,
    segEnd: THREE.Vector3
  ): { boar: BoarInstance; result: BoarHitboxResult } | null {
    let closest: { boar: BoarInstance; result: BoarHitboxResult; t: number } | null = null;

    for (const boar of this.boars) {
      if (boar.state === 'DOWNED') continue;

      const forward = new THREE.Vector3(Math.sin(boar.heading), 0, Math.cos(boar.heading));
      const base = boar.position;
      const s = boar.scale;

      const headCenter = base
        .clone()
        .add(new THREE.Vector3(0, 0.54 * s, 0))
        .addScaledVector(forward, 0.65 * s);
      const vitalsCenter = base
        .clone()
        .add(new THREE.Vector3(0, 0.54 * s, 0))
        .addScaledVector(forward, 0.22 * s);
      const bodyCenter = base
        .clone()
        .add(new THREE.Vector3(0, 0.54 * s, 0))
        .addScaledVector(forward, -0.26 * s);
      const frontLimbsCenter = base
        .clone()
        .add(new THREE.Vector3(0, 0.2 * s, 0))
        .addScaledVector(forward, 0.28 * s);
      const rearLimbsCenter = base
        .clone()
        .add(new THREE.Vector3(0, 0.2 * s, 0))
        .addScaledVector(forward, -0.28 * s);

      const checks: { zone: HitZone; center: THREE.Vector3; radius: number }[] = [
        { zone: 'HEAD', center: headCenter, radius: 0.22 * s },
        { zone: 'VITALS', center: vitalsCenter, radius: 0.28 * s },
        { zone: 'BODY', center: bodyCenter, radius: 0.31 * s },
        { zone: 'LIMBS', center: frontLimbsCenter, radius: 0.21 * s },
        { zone: 'LIMBS', center: rearLimbsCenter, radius: 0.21 * s },
      ];

      for (const c of checks) {
        const t = intersectSegmentSphere(segStart, segEnd, c.center, c.radius);
        if (t !== null && (!closest || t < closest.t)) {
          const hitPoint = segStart.clone().lerp(segEnd, t);
          closest = {
            t,
            boar,
            result: {
              hit: true,
              zone: c.zone,
              distance: segStart.distanceTo(hitPoint),
              point: hitPoint,
            },
          };
        }
      }
    }

    return closest ? { boar: closest.boar, result: closest.result } : null;
  }

  public notifyBulletNear(segStart: THREE.Vector3, segEnd: THREE.Vector3, radius = 3.2): void {
    const seg = segEnd.clone().sub(segStart);
    const segLenSq = seg.lengthSq();
    if (segLenSq < 1e-6) return;

    for (const boar of this.boars) {
      if (boar.state === 'DOWNED' || boar.state === 'FLEEING' || boar.state === 'WOUNDED') continue;
      if (boar.pendingFleeOrigin) continue;

      const center = boar.position.clone().add(new THREE.Vector3(0, 0.5 * boar.scale, 0));
      const t = THREE.MathUtils.clamp(center.clone().sub(segStart).dot(seg) / segLenSq, 0, 1);
      const closestPt = segStart.clone().addScaledVector(seg, t);
      if (closestPt.distanceTo(center) <= radius) {
        boar.pendingFleeOrigin = closestPt;
        boar.reactionDelay = 0.06 + Math.random() * 0.14;
        boar.hitJoltTimer = 0.16;
      }
    }
  }

  private setFleeTarget(boar: BoarInstance, origin: THREE.Vector3, jitterRad = 0.9): void {
    const away = boar.position.clone().sub(origin);
    away.y = 0;
    if (away.lengthSq() < 0.01) away.set(0, 0, -1);
    away.normalize();
    away.applyAxisAngle(new THREE.Vector3(0, 1, 0), (Math.random() - 0.5) * jitterRad);
    const tx = THREE.MathUtils.clamp(boar.position.x + away.x * 85, -260, 260);
    const tz = THREE.MathUtils.clamp(boar.position.z + away.z * 85, -420, -35);
    boar.targetPos.set(tx, 0, tz);
  }

  public applyHit(
    boar: BoarInstance,
    zone: HitZone,
    hitPoint: THREE.Vector3,
    impactDir?: THREE.Vector3
  ): { killed: boolean; zone: HitZone } {
    this.spawnBloodShards(hitPoint, zone === 'VITALS' || zone === 'HEAD' ? 11 : 7, impactDir);
    boar.pendingFleeOrigin = null;
    boar.reactionDelay = 0;
    boar.hitJoltTimer = 0.32;

    const flatImpact = impactDir
      ? new THREE.Vector3(impactDir.x, 0, impactDir.z).normalize()
      : new THREE.Vector3(0, 0, 0);

    const wasRunningFast = boar.speed > 2.2;
    if (wasRunningFast) {
      const forward = new THREE.Vector3(Math.sin(boar.heading), 0, Math.cos(boar.heading));
      boar.slideVelocity
        .copy(forward.multiplyScalar(boar.speed * 0.92))
        .addScaledVector(flatImpact, 1.4);
      // Nose-first forward tumble & dynamic side roll on high-speed takedown
      boar.tumblePitch = 0.38;
      boar.tumbleRoll = boar.downSide * (0.28 + Math.random() * 0.25);
    } else if (impactDir) {
      boar.slideVelocity.copy(flatImpact.multiplyScalar(1.6));
    }

    if (zone === 'HEAD') {
      boar.health = 0;
      boar.state = 'DOWNED';
      boar.woundKind = 'NONE';
      boar.speed = 0;
      boar.targetSpeed = 0;
      boar.slideVelocity.multiplyScalar(0.55);
      this.playAnimation(boar, 'death', 0.05, 1.75);
    } else if (zone === 'VITALS') {
      boar.health = 0;
      boar.state = 'DOWNED';
      boar.woundKind = 'NONE';
      boar.speed = 0;
      boar.targetSpeed = 0;
      this.playAnimation(boar, 'death', 0.1, 1.18);
      this.onBoarSound?.({ kind: 'SQUEAL', position: hitPoint.clone(), force: true });
    } else if (zone === 'LIMBS') {
      boar.health -= 35;
      this.onBoarSound?.({ kind: 'SQUEAL', position: hitPoint.clone(), force: true });
      if (boar.health <= 0) {
        boar.state = 'DOWNED';
        boar.speed = 0;
        boar.targetSpeed = 0;
        this.playAnimation(boar, 'death', 0.12, 1.0);
      } else {
        boar.state = 'WOUNDED';
        boar.woundKind = 'LIMBS';
        boar.stateTimer = 5.5 + Math.random() * 2.5;
        boar.targetSpeed = 2.8;
        boar.soundTimer = 2.2 + Math.random() * 1.4;
        boar.bleedTimer = 0.15;
        boar.zigZagTimer = 0.7 + Math.random() * 0.6;
        if (impactDir) this.setFleeTarget(boar, boar.position.clone().sub(impactDir), 1.0);
        this.playAnimation(boar, 'run', 0.12, 0.78);
      }
    } else {
      boar.health -= 55;
      this.onBoarSound?.({ kind: 'SQUEAL', position: hitPoint.clone(), force: true });
      if (boar.health <= 0) {
        boar.state = 'DOWNED';
        boar.speed = 0;
        boar.targetSpeed = 0;
        this.playAnimation(boar, 'death', 0.12, 1.0);
      } else {
        boar.state = 'WOUNDED';
        boar.woundKind = 'BODY';
        boar.stateTimer = 3.2 + Math.random() * 1.6;
        boar.targetSpeed = 3.6;
        boar.soundTimer = 2.0 + Math.random() * 1.2;
        boar.bleedTimer = 0.15;
        boar.zigZagTimer = 0.9 + Math.random() * 0.6;
        if (impactDir) this.setFleeTarget(boar, boar.position.clone().sub(impactDir), 0.9);
        this.playAnimation(boar, 'run', 0.14, 0.85);
      }
    }

    this.alertNear(hitPoint, 54, true);
    return { killed: boar.state === 'DOWNED', zone };
  }

  public alertNear(origin: THREE.Vector3, radius: number, immediateFlee = false): void {
    let gruntScheduled = false;
    for (const boar of this.boars) {
      if (boar.state === 'DOWNED' || boar.state === 'WOUNDED') continue;
      const d = boar.position.distanceTo(origin);
      if (d > radius) continue;

      if (immediateFlee || d < radius * 0.45) {
        if (boar.state === 'FLEEING') {
          this.setFleeTarget(boar, origin);
          continue;
        }
        boar.pendingFleeOrigin = origin.clone();
        boar.reactionDelay = 0.06 + (d / Math.max(1, radius)) * 0.22 + Math.random() * 0.14;
        if (!gruntScheduled && Math.random() < 0.72) {
          gruntScheduled = true;
          this.onBoarSound?.({
            kind: 'GRUNT',
            position: boar.position.clone(),
            delaySec: 0.12 + Math.random() * 0.16,
          });
        }
      } else if (boar.state === 'GRAZING') {
        boar.state = 'ALERT';
        boar.targetSpeed = 0;
        boar.stateTimer = 1.6 + Math.random() * 1.4;
        this.playAnimation(boar, 'idle', 0.18, 1.0);
      }
    }
  }

  private acquireParticle(isBlood: boolean): ThermalParticle {
    const pool = isBlood ? this.bloodParticlePool : this.dustParticlePool;
    let particle = pool.pop();
    if (!particle) {
      const mesh = new THREE.Mesh(
        isBlood ? this.bloodShardGeo : this.particleGeo,
        isBlood ? this.sharedBloodMat : this.sharedDustMat
      );
      particle = { mesh, vel: new THREE.Vector3(), age: 0, maxAge: 0, isBlood };
    }
    particle.age = 0;
    particle.vel.set(0, 0, 0);
    particle.mesh.scale.setScalar(1);
    particle.mesh.rotation.set(0, 0, 0);
    this.group.add(particle.mesh);
    return particle;
  }

  private releaseParticleAt(index: number): void {
    const particle = this.particles[index];
    this.group.remove(particle.mesh);
    this.particles.splice(index, 1);
    if (particle.isBlood) this.bloodParticlePool.push(particle);
    else this.dustParticlePool.push(particle);
  }

  public spawnBloodShards(origin: THREE.Vector3, count: number, impactDir?: THREE.Vector3): void {
    for (let i = 0; i < count; i++) {
      if (this.particles.length > 68) break;
      const particle = this.acquireParticle(true);
      particle.mesh.position.copy(origin);
      particle.vel.set(
        (Math.random() - 0.5) * 3.8,
        1.2 + Math.random() * 2.6,
        (Math.random() - 0.5) * 3.8
      );
      if (impactDir) {
        particle.vel.addScaledVector(impactDir, 1.8 + Math.random() * 1.8);
      }
      particle.maxAge = 0.9;
      this.particles.push(particle);
    }
  }

  public spawnBloodSpill(x: number, z: number, scale = 1.0): void {
    if (this.bloodSpills.length >= 44) {
      const oldest = this.bloodSpills.shift()!;
      this.group.remove(oldest.mesh);
      this.spillPool.push(oldest);
    }
    let spill = this.spillPool.pop();
    if (!spill) {
      const mat = createThermalMaterial({
        temperature: 0.88,
        coreTemperature: 0.94,
      });
      const mesh = new THREE.Mesh(this.spillGeo, mat);
      spill = { mesh, mat, age: 0, maxAge: 28 };
    }
    spill.age = 0;
    spill.mesh.position.set(x, this.getTerrainY(x, z) + 0.02, z);
    spill.mesh.scale.setScalar(scale * (0.7 + Math.random() * 0.65));
    this.group.add(spill.mesh);
    this.bloodSpills.push(spill);
  }

  public spawnThermalSplash(origin: THREE.Vector3, count: number): void {
    if (this.particles.length > 68) return;
    for (let i = 0; i < count; i++) {
      const particle = this.acquireParticle(false);
      particle.mesh.position.copy(origin);
      particle.vel.set(
        (Math.random() - 0.5) * 2.8,
        1.1 + Math.random() * 2.1,
        (Math.random() - 0.5) * 2.8
      );
      particle.maxAge = 0.45 + Math.random() * 0.3;
      this.particles.push(particle);
    }
  }

  private alignBoarToTerrain(boar: BoarInstance, extraPitch = 0, extraRoll = 0): void {
    const eps = 0.55;
    const x = boar.position.x;
    const z = boar.position.z;

    // The slope changes slowly compared with a walking boar; recompute only
    // after meaningful horizontal movement and reuse the normal otherwise.
    if (x !== boar.terrainNormalX || z !== boar.terrainNormalZ) {
      const hL = this.getTerrainY(x - eps, z);
      const hR = this.getTerrainY(x + eps, z);
      const hD = this.getTerrainY(x, z - eps);
      const hU = this.getTerrainY(x, z + eps);
      boar.terrainNormal.set(hL - hR, 2 * eps, hD - hU).normalize();
      boar.terrainNormalX = x;
      boar.terrainNormalZ = z;
    }

    this.tmpSlopeQuat.setFromUnitVectors(this.tmpUp, boar.terrainNormal);
    this.tmpEuler.set(extraPitch, boar.heading, extraRoll, 'YXZ');
    this.tmpYawQuat.setFromEuler(this.tmpEuler);
    boar.group.quaternion.copy(this.tmpSlopeQuat).multiply(this.tmpYawQuat);
  }

  public update(dt: number): void {
    this.ambientGruntCooldown = Math.max(0, this.ambientGruntCooldown - dt);

    for (const boar of this.boars) {
      if (boar.mixer) {
        boar.mixer.update(dt);
      }

      if (boar.hitJoltTimer > 0) {
        boar.hitJoltTimer = Math.max(0, boar.hitJoltTimer - dt);
      }

      if (boar.pendingFleeOrigin && boar.state !== 'DOWNED' && boar.state !== 'WOUNDED') {
        boar.reactionDelay -= dt;
        if (boar.reactionDelay <= 0) {
          const origin = boar.pendingFleeOrigin;
          boar.pendingFleeOrigin = null;
          boar.state = 'FLEEING';
          boar.targetSpeed = 6.8 + Math.random() * 2.1;
          boar.stateTimer = 7 + Math.random() * 5;
          boar.soundTimer = 2.8 + Math.random() * 3.8;
          boar.zigZagTimer = 0.8 + Math.random() * 0.9;
          this.setFleeTarget(boar, origin);
          this.playAnimation(boar, 'run', 0.14, 1.22);
        }
      }

      if (boar.state === 'DOWNED') {
        if (boar.slideVelocity.lengthSq() > 0.04) {
          boar.position.addScaledVector(boar.slideVelocity, dt);
          boar.position.x = THREE.MathUtils.clamp(boar.position.x, -260, 260);
          boar.position.z = THREE.MathUtils.clamp(boar.position.z, -420, -35);
          boar.slideVelocity.multiplyScalar(Math.max(0, 1 - dt * 4.0));
          boar.position.y = this.getTerrainY(boar.position.x, boar.position.z);
          boar.group.position.copy(boar.position);
          if (Math.random() < dt * 14) {
            this.spawnThermalSplash(boar.position, 1);
          }
        }

        // Decay tumble pitch/roll as body settles flush on terrain slope
        boar.tumblePitch = THREE.MathUtils.lerp(boar.tumblePitch, 0, Math.min(1, dt * 4.5));
        boar.tumbleRoll = THREE.MathUtils.lerp(boar.tumbleRoll, 0, Math.min(1, dt * 3.5));

        if (!boar.usesGltfModel) {
          this.alignBoarToTerrain(boar, boar.tumblePitch, (Math.PI / 2) * boar.downSide);
          boar.group.position.y = THREE.MathUtils.lerp(
            boar.group.position.y,
            this.getTerrainY(boar.position.x, boar.position.z) + 0.14 * boar.scale,
            Math.min(1, dt * 7)
          );
        } else {
          this.alignBoarToTerrain(boar, boar.tumblePitch, boar.tumbleRoll);
        }

        boar.temperature = Math.max(0.24, boar.temperature - dt * 0.016);
        const coreT = 0.2 + boar.temperature * 0.52;
        const edgeT = 0.18 + boar.temperature * 0.24;
        setThermalTemperature(boar.coreMat, edgeT, coreT);
        if (boar.extremityMat !== boar.coreMat) {
          setThermalTemperature(boar.extremityMat, edgeT * 0.92, coreT * 0.88);
        }
        continue;
      }

      boar.stateTimer -= dt;
      boar.breathTimer -= dt;
      boar.soundTimer -= dt;

      if (boar.breathTimer <= 0 && (boar.state === 'GRAZING' || boar.state === 'ALERT')) {
        boar.breathTimer = 4 + Math.random() * 4;
        this.tmpDir.set(Math.sin(boar.heading), 0, Math.cos(boar.heading));
        const mouthPos = this.tmpMouthPos
          .copy(boar.position)
          .addScaledVector(this.tmpUp, 0.48 * boar.scale)
          .addScaledVector(this.tmpDir, 0.76 * boar.scale);
        this.spawnThermalSplash(mouthPos, 1);
      }

      let extraRoll = 0;

      if (boar.state === 'GRAZING') {
        extraRoll = boar.hitJoltTimer > 0 ? Math.sin(boar.hitJoltTimer * 40) * 0.09 : 0;

        if (this.ambientGruntCooldown <= 0 && boar.soundTimer <= 0) {
          this.ambientGruntCooldown = 7.0 + Math.random() * 9.0;
          boar.soundTimer = 11.0 + Math.random() * 12.0;
          this.onBoarSound?.({ kind: 'GRUNT', position: boar.position.clone() });
        }

        if (boar.stateTimer <= 0 || boar.position.distanceTo(boar.targetPos) < 1.5) {
          if (Math.random() < 0.18) {
            boar.state = 'ALERT';
            boar.targetSpeed = 0;
            boar.stateTimer = 1.6 + Math.random() * 1.4;
            this.playAnimation(boar, 'idle', 0.25, 1.0);
          } else {
            boar.stateTimer = 3.5 + Math.random() * 5;
            boar.targetPos.set(
              THREE.MathUtils.clamp(boar.sounderHome.x + (Math.random() - 0.5) * 26, -240, 240),
              0,
              THREE.MathUtils.clamp(boar.sounderHome.z + (Math.random() - 0.5) * 24, -360, -45)
            );
            boar.targetSpeed = Math.random() < 0.25 ? 0 : 0.7 + Math.random() * 0.55;
            // Use sniff when paused/rooting so boars never look frozen stiff
            this.playAnimation(boar, boar.targetSpeed > 0.1 ? 'walk' : 'sniff', 0.25, 0.95);
          }
        }
        if (!boar.usesGltfModel) {
          boar.headGroup.rotation.x = 0.38 + Math.sin(boar.gaitPhase * 0.7) * 0.12;
        }
      } else if (boar.state === 'ALERT') {
        extraRoll = boar.hitJoltTimer > 0 ? Math.sin(boar.hitJoltTimer * 40) * 0.08 : 0;
        if (!boar.usesGltfModel) {
          boar.headGroup.rotation.x = -0.12;
        }
        if (boar.stateTimer <= 0) {
          boar.state = 'GRAZING';
          boar.targetSpeed = 0.8;
          boar.stateTimer = 4;
          this.playAnimation(boar, 'walk', 0.25, 0.95);
        }
      } else if (boar.state === 'FLEEING') {
        // Organic curved weaving while sprinting
        boar.zigZagTimer -= dt;
        if (boar.zigZagTimer <= 0) {
          boar.zigZagTimer = 0.9 + Math.random() * 1.1;
          const weave = (Math.random() - 0.5) * 0.55;
          this.tmpDir.set(Math.sin(boar.heading + weave), 0, Math.cos(boar.heading + weave));
          const tx = THREE.MathUtils.clamp(boar.position.x + this.tmpDir.x * 50, -250, 250);
          const tz = THREE.MathUtils.clamp(boar.position.z + this.tmpDir.z * 50, -400, -40);
          boar.targetPos.set(tx, 0, tz);
        }

        if (!boar.usesGltfModel) {
          boar.headGroup.rotation.x = 0.04;
        }
        if (boar.soundTimer <= 0) {
          boar.soundTimer = 3.2 + Math.random() * 4.5;
          if (Math.random() < 0.32) {
            this.onBoarSound?.({ kind: 'GRUNT', position: boar.position.clone() });
          } else {
            this.onBoarSound?.({ kind: 'RUSTLE', position: boar.position.clone() });
          }
        }
        if (Math.random() < dt * 5) {
          this.spawnThermalSplash(boar.position, 1);
        }
        if (boar.stateTimer <= 0) {
          boar.state = 'GRAZING';
          boar.targetSpeed = 0.8;
          boar.stateTimer = 5;
          this.playAnimation(boar, 'walk', 0.3, 0.95);
        }
      } else if (boar.state === 'WOUNDED') {
        boar.gaitPhase += dt * 7.5;
        boar.zigZagTimer -= dt;
        if (boar.zigZagTimer <= 0) {
          boar.zigZagTimer =
            boar.woundKind === 'LIMBS' ? 0.65 + Math.random() * 0.55 : 0.9 + Math.random() * 0.7;
          const jitter = (Math.random() - 0.5) * 0.65;
          this.tmpDir.set(Math.sin(boar.heading + jitter), 0, Math.cos(boar.heading + jitter));
          const tx = THREE.MathUtils.clamp(boar.position.x + this.tmpDir.x * 30, -250, 250);
          const tz = THREE.MathUtils.clamp(boar.position.z + this.tmpDir.z * 30, -400, -40);
          boar.targetPos.set(tx, 0, tz);
        }

        const jolt = boar.hitJoltTimer > 0 ? Math.sin(boar.hitJoltTimer * 45) * 0.14 : 0;
        if (boar.woundKind === 'LIMBS') {
          const limpWave = Math.max(0, Math.sin(boar.gaitPhase));
          extraRoll = boar.downSide * (0.08 + limpWave * 0.25) + jolt;
          this.playAnimation(boar, 'run', 0.12, 0.45 + limpWave * 0.7);
          boar.targetSpeed = 1.9 + limpWave * 1.4;
        } else {
          const energy = Math.max(0.35, Math.min(1, boar.stateTimer / 3.5));
          extraRoll = Math.sin(boar.gaitPhase * 0.8) * 0.15 + jolt;
          boar.targetSpeed = 1.6 + energy * 2.1;
          this.playAnimation(boar, 'run', 0.12, 0.5 + energy * 0.35);
        }

        boar.bleedTimer -= dt;
        if (boar.bleedTimer <= 0) {
          boar.bleedTimer = boar.woundKind === 'BODY' ? 0.24 : 0.34;
          this.spawnBloodSpill(boar.position.x, boar.position.z, 0.75 * boar.scale);
        }

        if (boar.soundTimer <= 0) {
          boar.soundTimer = 2.0 + Math.random() * 2.2;
          this.onBoarSound?.({ kind: 'SQUEAL', position: boar.position.clone() });
        }
        if (boar.stateTimer <= 0) {
          boar.state = 'DOWNED';
          boar.speed = 0;
          boar.targetSpeed = 0;
          this.playAnimation(boar, 'death', 0.12, 1.0);
          continue;
        }
      }

      // Smooth organic acceleration/deceleration
      boar.speed = THREE.MathUtils.lerp(boar.speed, boar.targetSpeed, Math.min(1, dt * 5.0));

      let targetBank = 0;
      if (boar.speed > 0.05) {
        const toTarget = this.tmpTarget.copy(boar.targetPos).sub(boar.position);
        toTarget.y = 0;
        if (toTarget.lengthSq() > 0.1) {
          const desiredHeading = Math.atan2(toTarget.x, toTarget.z);
          let diff = desiredHeading - boar.heading;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          const turnRate = boar.speed > 4 ? 3.4 : 4.5;
          boar.heading += diff * Math.min(1, dt * turnRate);
          targetBank = THREE.MathUtils.clamp(-diff * (boar.speed / 8.0) * 0.22, -0.22, 0.22);

          boar.position.x = THREE.MathUtils.clamp(
            boar.position.x + Math.sin(boar.heading) * boar.speed * dt,
            -260,
            260
          );
          boar.position.z = THREE.MathUtils.clamp(
            boar.position.z + Math.cos(boar.heading) * boar.speed * dt,
            -420,
            -35
          );
        }
      }

      boar.bankAngle = THREE.MathUtils.lerp(boar.bankAngle, targetBank, Math.min(1, dt * 6));
      boar.position.y = this.getTerrainY(boar.position.x, boar.position.z);
      boar.group.position.copy(boar.position);
      this.alignBoarToTerrain(boar, 0, extraRoll + boar.bankAngle);

      if (!boar.usesGltfModel && boar.legs.length >= 4) {
        const strideRate = boar.speed > 0.1 ? 3.5 + boar.speed * 2.1 : 0;
        boar.gaitPhase += dt * strideRate;
        const swingAmp = boar.speed > 3 ? 0.65 : boar.speed > 0.1 ? 0.28 : 0;
        boar.legs[0].rotation.x = Math.sin(boar.gaitPhase) * swingAmp;
        boar.legs[1].rotation.x = Math.sin(boar.gaitPhase + 0.5) * swingAmp;
        boar.legs[2].rotation.x = -Math.sin(boar.gaitPhase) * swingAmp;
        boar.legs[3].rotation.x = -Math.sin(boar.gaitPhase + 0.5) * swingAmp;
      }
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dt;
      p.vel.y -= (p.isBlood ? 9.8 : 6.5) * dt;
      p.mesh.position.addScaledVector(p.vel, dt);
      if (!p.isBlood) {
        p.mesh.scale.setScalar(1 + p.age * 1.6);
      } else {
        const groundY = this.getTerrainY(p.mesh.position.x, p.mesh.position.z);
        if (p.mesh.position.y <= groundY) {
          this.spawnBloodSpill(p.mesh.position.x, p.mesh.position.z, 0.9);
          this.releaseParticleAt(i);
          continue;
        }
      }
      if (p.age >= p.maxAge) {
        this.releaseParticleAt(i);
      }
    }

    for (let i = this.bloodSpills.length - 1; i >= 0; i--) {
      const s = this.bloodSpills[i];
      s.age += dt;
      const cool = Math.max(0.2, 0.92 - (s.age / s.maxAge) * 0.72);
      setThermalTemperature(s.mat, cool, cool + 0.04);
      if (s.age >= s.maxAge) {
        this.group.remove(s.mesh);
        this.bloodSpills.splice(i, 1);
        this.spillPool.push(s);
      }
    }
  }
}

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { intersectSegmentSphere } from '../ballistics/Ballistics';
import { createThermalMaterial, setThermalTemperature } from '../thermal/ThermalMaterial';
import { BoarBehaviorState, BoarHitboxResult, HitZone, WoundKind } from '../types';

export type BoarSoundEvent = {
  kind: 'SQUEAL' | 'GRUNT';
  position: THREE.Vector3;
};

export interface BoarInstance {
  id: number;
  sounderId: number;
  scale: number;
  group: THREE.Group;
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
  slideVelocity: THREE.Vector3;
  targetPos: THREE.Vector3;
  stateTimer: number;
  gaitPhase: number;
  breathTimer: number;
  soundTimer: number;
  bleedTimer: number;
  downSide: number;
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
  }

  public spawnSounder(sounderId: number, center: THREE.Vector3, count: number): void {
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.5;
      const radius = 2.5 + Math.random() * 7.5;
      const x = center.x + Math.cos(angle) * radius;
      const z = center.z + Math.sin(angle) * radius;
      const scale = i === 0 ? 1.18 : 0.72 + Math.random() * 0.38;
      this.createBoar(sounderId, new THREE.Vector3(x, this.getTerrainY(x, z), z), scale);
    }
  }

  private attachRealModelToBoar(boar: BoarInstance): void {
    if (!this.template) return;

    while (boar.group.children.length > 0) {
      boar.group.remove(boar.group.children[0]);
    }
    boar.legs = [];

    const cloned = SkeletonUtils.clone(this.template.scene);
    cloned.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        const isSkinned = Boolean((obj as THREE.SkinnedMesh).isSkinnedMesh);
        boar.coreMat = createThermalMaterial({
          temperature: 0.87,
          coreTemperature: 0.99,
          noiseScale: 6.0,
          noiseAmplitude: 0.04,
          skinned: isSkinned,
          extremityCooling: true,
        });
        boar.extremityMat = boar.coreMat;
        mesh.material = boar.coreMat;
        mesh.frustumCulled = false;
      }
    });

    boar.group.add(cloned);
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
    fadeSeconds = 0.2,
    timeScale = 1.0
  ): void {
    if (!boar.usesGltfModel || boar.activeActionName === name) return;
    const nextAction = boar.actions[name];
    if (!nextAction) return;

    const prevAction = boar.activeActionName
      ? boar.actions[boar.activeActionName as keyof typeof boar.actions]
      : undefined;

    nextAction.reset();
    nextAction.timeScale = timeScale;
    nextAction.play();

    if (prevAction && prevAction !== nextAction && fadeSeconds > 0) {
      prevAction.crossFadeTo(nextAction, fadeSeconds, true);
    }
    boar.activeActionName = name;
  }

  private createBoar(
    sounderId: number,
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
      scale,
      group: boarGroup,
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
      slideVelocity: new THREE.Vector3(),
      targetPos: position
        .clone()
        .add(new THREE.Vector3((Math.random() - 0.5) * 18, 0, (Math.random() - 0.5) * 18)),
      stateTimer: 2 + Math.random() * 6,
      gaitPhase: Math.random() * Math.PI * 2,
      breathTimer: 2 + Math.random() * 4,
      soundTimer: 1 + Math.random() * 3,
      bleedTimer: 0.2,
      downSide: Math.random() < 0.5 ? 1 : -1,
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

  public applyHit(boar: BoarInstance, zone: HitZone, hitPoint: THREE.Vector3): void {
    // Arterial blood shards spray outward on every hit
    this.spawnBloodShards(hitPoint, zone === 'VITALS' || zone === 'HEAD' ? 10 : 7);

    // Forward running momentum if shot mid-sprint
    if (boar.speed > 2.5 && (zone === 'HEAD' || zone === 'VITALS')) {
      const forward = new THREE.Vector3(Math.sin(boar.heading), 0, Math.cos(boar.heading));
      boar.slideVelocity.copy(forward.multiplyScalar(boar.speed * 0.85));
    }

    if (zone === 'HEAD') {
      // Instant brain drop: zero struggle, fast collapse
      boar.health = 0;
      boar.state = 'DOWNED';
      boar.woundKind = 'NONE';
      boar.speed = 0;
      boar.slideVelocity.multiplyScalar(0.35);
      this.playAnimation(boar, 'death', 0.06, 1.65);
    } else if (zone === 'VITALS') {
      boar.health = 0;
      boar.state = 'DOWNED';
      boar.woundKind = 'NONE';
      boar.speed = 0;
      this.playAnimation(boar, 'death', 0.1, 1.15);
      this.onBoarSound?.({ kind: 'SQUEAL', position: hitPoint.clone() });
    } else if (zone === 'LIMBS') {
      boar.health -= 35;
      this.onBoarSound?.({ kind: 'SQUEAL', position: hitPoint.clone() });
      if (boar.health <= 0) {
        boar.state = 'DOWNED';
        boar.speed = 0;
        this.playAnimation(boar, 'death', 0.12, 1.0);
      } else {
        boar.state = 'WOUNDED';
        boar.woundKind = 'LIMBS';
        boar.stateTimer = 5.5 + Math.random() * 2.5;
        boar.speed = 2.8;
        boar.soundTimer = 0.5;
        boar.bleedTimer = 0.15;
        this.playAnimation(boar, 'run', 0.12, 0.78);
      }
    } else {
      // BODY shot: struggling hunched run before collapse
      boar.health -= 55;
      this.onBoarSound?.({ kind: 'SQUEAL', position: hitPoint.clone() });
      if (boar.health <= 0) {
        boar.state = 'DOWNED';
        boar.speed = 0;
        this.playAnimation(boar, 'death', 0.12, 1.0);
      } else {
        boar.state = 'WOUNDED';
        boar.woundKind = 'BODY';
        boar.stateTimer = 3.2 + Math.random() * 1.5;
        boar.speed = 3.5;
        boar.soundTimer = 0.6;
        boar.bleedTimer = 0.15;
        this.playAnimation(boar, 'run', 0.14, 0.85);
      }
    }

    this.alertNear(hitPoint, 50, true);
  }

  public alertNear(origin: THREE.Vector3, radius: number, immediateFlee = false): void {
    let gruntTriggered = false;
    for (const boar of this.boars) {
      if (boar.state === 'DOWNED' || boar.state === 'WOUNDED') continue;
      const d = boar.position.distanceTo(origin);
      if (d > radius) continue;

      if (immediateFlee || d < radius * 0.45) {
        boar.state = 'FLEEING';
        boar.speed = 7.2 + Math.random() * 1.8;
        boar.stateTimer = 7 + Math.random() * 5;
        const away = boar.position.clone().sub(origin);
        away.y = 0;
        if (away.lengthSq() < 0.01) away.set(0, 0, -1);
        away.normalize();
        away.applyAxisAngle(new THREE.Vector3(0, 1, 0), (Math.random() - 0.5) * 0.9);
        boar.targetPos.copy(boar.position).addScaledVector(away, 75);
        this.playAnimation(boar, 'run', 0.14, 1.25);

        if (!gruntTriggered && Math.random() < 0.7) {
          gruntTriggered = true;
          this.onBoarSound?.({ kind: 'GRUNT', position: boar.position.clone() });
        }
      } else if (boar.state === 'GRAZING') {
        boar.state = 'ALERT';
        boar.speed = 0;
        boar.stateTimer = 1.6 + Math.random() * 1.2;
        this.playAnimation(boar, 'idle', 0.15, 1.0);
      }
    }
  }

  public spawnBloodShards(origin: THREE.Vector3, count: number): void {
    for (let i = 0; i < count; i++) {
      if (this.particles.length > 64) break;
      const mesh = new THREE.Mesh(this.bloodShardGeo, this.sharedBloodMat);
      mesh.position.copy(origin);
      this.group.add(mesh);

      const vel = new THREE.Vector3(
        (Math.random() - 0.5) * 4.5,
        1.2 + Math.random() * 2.8,
        (Math.random() - 0.5) * 4.5
      );
      this.particles.push({
        mesh,
        vel,
        age: 0,
        maxAge: 0.9,
        isBlood: true,
      });
    }
  }

  public spawnBloodSpill(x: number, z: number, scale = 1.0): void {
    if (this.bloodSpills.length >= 42) {
      const oldest = this.bloodSpills.shift()!;
      this.group.remove(oldest.mesh);
      oldest.mat.dispose();
    }
    const mat = createThermalMaterial({
      temperature: 0.88,
      coreTemperature: 0.94,
    });
    const mesh = new THREE.Mesh(this.spillGeo, mat);
    mesh.position.set(x, this.getTerrainY(x, z) + 0.02, z);
    mesh.scale.setScalar(scale * (0.7 + Math.random() * 0.65));
    this.group.add(mesh);
    this.bloodSpills.push({ mesh, mat, age: 0, maxAge: 28 });
  }

  public spawnThermalSplash(origin: THREE.Vector3, count: number): void {
    if (this.particles.length > 64) return;
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.particleGeo, this.sharedDustMat);
      mesh.position.copy(origin);
      this.group.add(mesh);

      const vel = new THREE.Vector3(
        (Math.random() - 0.5) * 2.8,
        1.1 + Math.random() * 2.1,
        (Math.random() - 0.5) * 2.8
      );
      this.particles.push({
        mesh,
        vel,
        age: 0,
        maxAge: 0.45 + Math.random() * 0.3,
        isBlood: false,
      });
    }
  }

  public update(dt: number): void {
    for (const boar of this.boars) {
      if (boar.mixer) {
        boar.mixer.update(dt);
      }

      if (boar.state === 'DOWNED') {
        if (boar.slideVelocity.lengthSq() > 0.05) {
          boar.position.addScaledVector(boar.slideVelocity, dt);
          boar.slideVelocity.multiplyScalar(Math.max(0, 1 - dt * 4.5));
          boar.position.y = this.getTerrainY(boar.position.x, boar.position.z);
          boar.group.position.copy(boar.position);
          if (Math.random() < dt * 12) {
            this.spawnThermalSplash(boar.position, 1);
          }
        }

        if (!boar.usesGltfModel) {
          boar.group.rotation.z = THREE.MathUtils.lerp(
            boar.group.rotation.z,
            (Math.PI / 2) * boar.downSide,
            Math.min(1, dt * 7)
          );
          boar.group.position.y = THREE.MathUtils.lerp(
            boar.group.position.y,
            this.getTerrainY(boar.position.x, boar.position.z) + 0.14 * boar.scale,
            Math.min(1, dt * 7)
          );
        } else {
          boar.group.rotation.z = THREE.MathUtils.lerp(boar.group.rotation.z, 0, Math.min(1, dt * 8));
        }
        boar.temperature = Math.max(0.24, boar.temperature - dt * 0.016);
        const coreT = 0.22 + boar.temperature * 0.75;
        const extT = 0.2 + boar.temperature * 0.6;
        setThermalTemperature(boar.coreMat, coreT - 0.08, coreT);
        if (boar.extremityMat !== boar.coreMat) {
          setThermalTemperature(boar.extremityMat, extT - 0.08, extT);
        }
        continue;
      }

      boar.stateTimer -= dt;
      boar.breathTimer -= dt;
      boar.soundTimer -= dt;

      if (boar.breathTimer <= 0 && (boar.state === 'GRAZING' || boar.state === 'ALERT')) {
        boar.breathTimer = 4 + Math.random() * 4;
        const forward = new THREE.Vector3(Math.sin(boar.heading), 0, Math.cos(boar.heading));
        const mouthPos = boar.position
          .clone()
          .add(new THREE.Vector3(0, 0.48 * boar.scale, 0))
          .addScaledVector(forward, 0.76 * boar.scale);
        this.spawnThermalSplash(mouthPos, 1);
      }

      if (boar.state === 'GRAZING') {
        boar.group.rotation.z = 0;
        if (boar.stateTimer <= 0 || boar.position.distanceTo(boar.targetPos) < 1.5) {
          if (Math.random() < 0.22) {
            boar.state = 'ALERT';
            boar.speed = 0;
            boar.stateTimer = 1.8 + Math.random() * 1.5;
            this.playAnimation(boar, 'idle');
          } else {
            boar.stateTimer = 3 + Math.random() * 5;
            boar.targetPos.set(
              THREE.MathUtils.clamp(boar.position.x + (Math.random() - 0.5) * 20, -135, 135),
              0,
              THREE.MathUtils.clamp(boar.position.z + (Math.random() - 0.5) * 20, -230, -45)
            );
            boar.speed = Math.random() < 0.35 ? 0 : 0.75 + Math.random() * 0.5;
            this.playAnimation(boar, boar.speed > 0.1 ? 'walk' : 'sniff');
          }
        }
        if (!boar.usesGltfModel) {
          boar.headGroup.rotation.x = 0.38 + Math.sin(boar.gaitPhase * 0.7) * 0.12;
        }
      } else if (boar.state === 'ALERT') {
        boar.group.rotation.z = 0;
        if (!boar.usesGltfModel) {
          boar.headGroup.rotation.x = -0.12;
        }
        if (boar.stateTimer <= 0) {
          boar.state = 'GRAZING';
          boar.speed = 0.8;
          boar.stateTimer = 4;
          this.playAnimation(boar, 'walk');
        }
      } else if (boar.state === 'FLEEING') {
        boar.group.rotation.z = 0;
        if (!boar.usesGltfModel) {
          boar.headGroup.rotation.x = 0.04;
        }
        if (boar.soundTimer <= 0) {
          boar.soundTimer = 2.5 + Math.random() * 3.5;
          if (Math.random() < 0.4) {
            this.onBoarSound?.({ kind: 'GRUNT', position: boar.position.clone() });
          }
        }
        if (Math.random() < dt * 5) {
          this.spawnThermalSplash(boar.position, 1);
        }
        if (boar.stateTimer <= 0) {
          boar.state = 'GRAZING';
          boar.speed = 0.8;
          boar.stateTimer = 5;
          this.playAnimation(boar, 'walk');
        }
      } else if (boar.state === 'WOUNDED') {
        boar.gaitPhase += dt * 7.5;
        if (boar.woundKind === 'LIMBS') {
          // Three-legged limping struggle: sharp tilt + hop dip on injured stride
          const limpWave = Math.max(0, Math.sin(boar.gaitPhase));
          boar.group.rotation.z = boar.downSide * (0.08 + limpWave * 0.24);
          if (boar.mixer) {
            boar.mixer.timeScale = 0.45 + limpWave * 0.7;
          }
          boar.speed = 1.9 + limpWave * 1.4;
        } else {
          // BODY shot: hunched, swaying struggle
          boar.group.rotation.z = Math.sin(boar.gaitPhase * 0.8) * 0.14;
          if (boar.mixer) {
            boar.mixer.timeScale = 0.72;
          }
        }

        // Drip warm thermal blood spills while running
        boar.bleedTimer -= dt;
        if (boar.bleedTimer <= 0) {
          boar.bleedTimer = boar.woundKind === 'BODY' ? 0.24 : 0.34;
          this.spawnBloodSpill(boar.position.x, boar.position.z, 0.75 * boar.scale);
        }

        if (boar.soundTimer <= 0) {
          boar.soundTimer = 1.1 + Math.random() * 0.9;
          this.onBoarSound?.({ kind: 'SQUEAL', position: boar.position.clone() });
        }
        if (boar.stateTimer <= 0) {
          boar.state = 'DOWNED';
          boar.speed = 0;
          if (boar.mixer) boar.mixer.timeScale = 1.0;
          this.playAnimation(boar, 'death', 0.12, 1.0);
          continue;
        }
      }

      if (boar.speed > 0.05) {
        const toTarget = boar.targetPos.clone().sub(boar.position);
        toTarget.y = 0;
        if (toTarget.lengthSq() > 0.1) {
          const desiredHeading = Math.atan2(toTarget.x, toTarget.z);
          let diff = desiredHeading - boar.heading;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          boar.heading += diff * Math.min(1, dt * 4.5);

          boar.position.x += Math.sin(boar.heading) * boar.speed * dt;
          boar.position.z += Math.cos(boar.heading) * boar.speed * dt;
        }
      }

      boar.position.y = this.getTerrainY(boar.position.x, boar.position.z);
      boar.group.position.copy(boar.position);
      boar.group.rotation.y = boar.heading;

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

    // Update particles (dust & arcing blood shards)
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
          this.group.remove(p.mesh);
          this.particles.splice(i, 1);
          continue;
        }
      }
      if (p.age >= p.maxAge) {
        this.group.remove(p.mesh);
        this.particles.splice(i, 1);
      }
    }

    // Cool ground blood spills gradually over 28 seconds
    for (let i = this.bloodSpills.length - 1; i >= 0; i--) {
      const s = this.bloodSpills[i];
      s.age += dt;
      const cool = Math.max(0.2, 0.92 - (s.age / s.maxAge) * 0.72);
      setThermalTemperature(s.mat, cool, cool + 0.04);
      if (s.age >= s.maxAge) {
        this.group.remove(s.mesh);
        s.mat.dispose();
        this.bloodSpills.splice(i, 1);
      }
    }
  }
}

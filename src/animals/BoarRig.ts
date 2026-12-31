import * as THREE from 'three';

/**
 * Procedural pose channels layered on top of the baked GLB clips.
 * All values are additive offsets in model space:
 * model forward = +Z, up = +Y, boar left = +X.
 * Pitch + = nose/leg forward end moves DOWN (rotation about +X).
 * Yaw + = turns toward +X (boar left).
 * Roll + = rolls toward -X (boar right).
 */
export interface BoarPose {
  spinePitch: number;
  spineRoll: number;
  spineYaw: number;
  neckPitch: number;
  neckYaw: number;
  headPitch: number;
  headYaw: number;
  headRoll: number;
  jawOpen: number;
  earL: number; // + forward, - pinned back
  earR: number;
  tailLift: number; // + up, - down
  tailWag: number; // side sway
  // Leg order: 0 = FL, 1 = FR, 2 = RL, 3 = RR
  legSwing: [number, number, number, number];
  legBend: [number, number, number, number];
  legFold: [number, number, number, number]; // 0..1 collapse / crouch tuck
  weakness: [number, number, number, number]; // 0..1 weak leg
  collapse: number; // 0..1 body limpness
}

export function createBoarPose(): BoarPose {
  return {
    spinePitch: 0,
    spineRoll: 0,
    spineYaw: 0,
    neckPitch: 0,
    neckYaw: 0,
    headPitch: 0,
    headYaw: 0,
    headRoll: 0,
    jawOpen: 0,
    earL: 0,
    earR: 0,
    tailLift: 0,
    tailWag: 0,
    legSwing: [0, 0, 0, 0],
    legBend: [0, 0, 0, 0],
    legFold: [0, 0, 0, 0],
    weakness: [0, 0, 0, 0],
    collapse: 0,
  };
}

export function resetBoarPose(p: BoarPose): void {
  p.spinePitch = 0;
  p.spineRoll = 0;
  p.spineYaw = 0;
  p.neckPitch = 0;
  p.neckYaw = 0;
  p.headPitch = 0;
  p.headYaw = 0;
  p.headRoll = 0;
  p.jawOpen = 0;
  p.earL = 0;
  p.earR = 0;
  p.tailLift = 0;
  p.tailWag = 0;
  for (let i = 0; i < 4; i++) {
    p.legSwing[i] = 0;
    p.legBend[i] = 0;
    p.legFold[i] = 0;
    p.weakness[i] = 0;
  }
  p.collapse = 0;
}

interface BoneDrive {
  bone: THREE.Object3D;
  rest: THREE.Quaternion;
  ax: THREE.Vector3;
  ay: THREE.Vector3;
  az: THREE.Vector3;
}

const FRONT_LEG_BONES: [string, string, string, string][] = [
  ['clavicle.L', 'frontLwr.L', 'frontHorselink.L', 'frontToe.L'],
  ['clavicle.R', 'frontLwr.R', 'frontHorselink.R', 'frontToe.R'],
];
const REAR_LEG_BONES: [string, string, string, string, string][] = [
  ['rearLwr.L', 'rearLeg.L_02', 'rearHorselink.L', 'rearFoot.L', 'rearToe.L'],
  ['rearLwr.R', 'rearLeg.R_02', 'rearHorselink.R', 'rearFoot.R', 'rearToe.R'],
];

const SPINE_BONES = ['spine_05', 'spine_06', 'spine2', 'chest'] as const;
const NECK_BONES = ['neck1', 'neck2', 'head'] as const;
const EAR_BONES = ['ear.L_01', 'ear.L', 'ear.R_01', 'ear.R'] as const;
const JAW_BONES = ['jaw_01', 'jaw'] as const;
const TAIL_BONES = ['tail_01', 'tail3', 'tail_03', 'tail4', 'tail_05', 'tail_06'] as const;
const TAIL_LIFT_WEIGHTS = [0.3, 0.25, 0.22, 0.2, 0.16, 0.12];
const TAIL_WAG_WEIGHTS = [0.35, 0.3, 0.28, 0.25, 0.22, 0.2];

const MODEL_X = new THREE.Vector3(1, 0, 0);
const MODEL_Y = new THREE.Vector3(0, 1, 0);
const MODEL_Z = new THREE.Vector3(0, 0, 1);

// glTF bone names use dots ("ear.L"), but Three.js GLTFLoader removes them
// ("earL"). Strip dots and lowercase both sides so either form matches.
function normalizeBoneName(name: string): string {
  return name.replace(/\./g, '').toLowerCase();
}

function buildBoneIndex(root: THREE.Object3D): Map<string, THREE.Object3D> {
  const index = new Map<string, THREE.Object3D>();
  root.traverse((obj) => {
    if (obj.name) {
      index.set(normalizeBoneName(obj.name), obj);
    }
  });
  return index;
}

/**
 * Drives the boar skeleton bones with per-frame additive rotations.
 * Works with the 39-joint wild-boar.glb rig. If a bone is missing,
 * that channel is simply skipped, so other models degrade safely.
 */
export class BoarRig {
  private drives = new Map<string, BoneDrive>();
  private tmpQuat = new THREE.Quaternion();
  private tmpQuat2 = new THREE.Quaternion();
  private hasBones = false;

  constructor(modelRoot: THREE.Object3D) {
    const index = buildBoneIndex(modelRoot);
    if (index.size === 0) return;

    const allNames: string[] = [
      ...SPINE_BONES,
      ...NECK_BONES,
      ...EAR_BONES,
      ...JAW_BONES,
      ...TAIL_BONES,
    ];
    for (const chain of FRONT_LEG_BONES) allNames.push(...chain);
    for (const chain of REAR_LEG_BONES) allNames.push(...chain);

    for (const name of allNames) {
      const bone = index.get(normalizeBoneName(name));
      if (!bone) continue;

      // Parent rotation expressed in the model root frame at rest pose.
      const parentWorld = new THREE.Quaternion();
      let cur: THREE.Object3D | null = bone.parent;
      while (cur && cur !== modelRoot) {
        parentWorld.premultiply(cur.quaternion);
        cur = cur.parent;
      }
      const invParent = parentWorld.invert();
      const drive: BoneDrive = {
        bone,
        rest: bone.quaternion.clone(),
        ax: MODEL_X.clone().applyQuaternion(invParent).normalize(),
        ay: MODEL_Y.clone().applyQuaternion(invParent).normalize(),
        az: MODEL_Z.clone().applyQuaternion(invParent).normalize(),
      };
      this.drives.set(normalizeBoneName(name), drive);
      this.hasBones = true;
    }
  }

  public get ready(): boolean {
    return this.hasBones;
  }

  /** Restores rest rotations before the animation mixer writes the clip pose. */
  public reset(): void {
    for (const drive of this.drives.values()) {
      drive.bone.quaternion.copy(drive.rest);
    }
  }

  private rotate(bone: string, pitch: number, yaw: number, roll: number): void {
    const drive = this.drives.get(normalizeBoneName(bone));
    if (!drive) return;
    if (pitch === 0 && yaw === 0 && roll === 0) return;

    const q = this.tmpQuat.identity();
    if (pitch !== 0) {
      this.tmpQuat2.setFromAxisAngle(drive.ax, pitch);
      q.multiply(this.tmpQuat2);
    }
    if (yaw !== 0) {
      this.tmpQuat2.setFromAxisAngle(drive.ay, yaw);
      q.multiply(this.tmpQuat2);
    }
    if (roll !== 0) {
      this.tmpQuat2.setFromAxisAngle(drive.az, roll);
      q.multiply(this.tmpQuat2);
    }
    drive.bone.quaternion.premultiply(q);
  }

  public apply(pose: BoarPose): void {
    if (!this.hasBones) return;

    const sp = pose.spinePitch;
    const sy = pose.spineYaw;
    const sr = pose.spineRoll;

    // Spine chain (tail follows spine_05, so it swings with the back)
    this.rotate('spine_05', 0.35 * sp, 0.2 * sy, 0.25 * sr);
    this.rotate('spine_06', 0.35 * sp, 0.3 * sy, 0.3 * sr);
    this.rotate('spine2', 0.3 * sp, 0.3 * sy, 0.25 * sr);
    this.rotate('chest', 0.25 * sp, 0.2 * sy, 0.2 * sr);

    // Neck + head: yaw is spread over the whole neck so it curves smoothly
    const np = pose.neckPitch;
    const ny = pose.neckYaw + 0.2 * pose.headYaw;
    const hy = pose.headYaw * 0.6;
    const hr = pose.headRoll;
    this.rotate('neck1', 0.4 * np, 0.4 * ny + hy * 0.5, 0.3 * hr);
    this.rotate('neck2', 0.35 * np, 0.4 * ny + hy * 0.5, 0.3 * hr);
    this.rotate('head', 0.25 * np + pose.headPitch, hy, 0.4 * hr);

    // Jaw
    if (pose.jawOpen !== 0) {
      this.rotate('jaw_01', 0.42 * pose.jawOpen, 0, 0);
      this.rotate('jaw', 0.18 * pose.jawOpen, 0, 0);
    }

    // Ears: + forward, - pinned back
    this.rotate('ear.L_01', 0.55 * pose.earL, 0.12 * pose.earL, 0);
    this.rotate('ear.L', 0.35 * pose.earL, 0, 0);
    this.rotate('ear.R_01', 0.55 * pose.earR, -0.12 * pose.earR, 0);
    this.rotate('ear.R', 0.35 * pose.earR, 0, 0);

    // Tail
    if (pose.tailLift !== 0 || pose.tailWag !== 0) {
      for (let i = 0; i < TAIL_BONES.length; i++) {
        this.rotate(
          TAIL_BONES[i],
          pose.tailLift * TAIL_LIFT_WEIGHTS[i],
          pose.tailWag * TAIL_WAG_WEIGHTS[i],
          0
        );
      }
    }

    // Legs
    for (let i = 0; i < 4; i++) {
      const swing = pose.legSwing[i];
      const bend = pose.legBend[i];
      const fold = pose.legFold[i];
      const weak = pose.weakness[i];
      const side = i % 2; // 0 = L, 1 = R
      if (i < 2) {
        const [upper, knee, foot, toe] = FRONT_LEG_BONES[side];
        this.rotate(upper, -swing - fold * 0.45, 0, weak * 0.08 * (side === 0 ? 1 : -1));
        this.rotate(knee, bend + fold * 2.15 + weak * 0.22, 0, 0);
        this.rotate(foot, -0.35 * bend - fold * 0.45, 0, 0);
        this.rotate(toe, -0.3 * swing + fold * 0.35, 0, 0);
      } else {
        const [upper, shin, foot, toeBase, toe] = REAR_LEG_BONES[side];
        this.rotate(upper, -swing - fold * 0.4, 0, weak * 0.08 * (side === 0 ? 1 : -1));
        this.rotate(shin, bend + fold * 1.95 + weak * 0.22, 0, 0);
        this.rotate(foot, -0.35 * bend - fold * 0.5, 0, 0);
        this.rotate(toeBase, fold * 0.25, 0, 0);
        this.rotate(toe, -0.3 * swing + fold * 0.25, 0, 0);
      }
    }
  }
}

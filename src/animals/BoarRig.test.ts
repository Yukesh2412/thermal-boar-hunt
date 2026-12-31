import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BoarRig, createBoarPose } from './BoarRig';

function makeFakeModel(): { root: THREE.Object3D; head: THREE.Object3D; clavicle: THREE.Object3D } {
  const root = new THREE.Group();
  root.name = 'purebind_armature';
  const spine = new THREE.Object3D();
  spine.name = 'spine_05';
  root.add(spine);
  const chest = new THREE.Object3D();
  chest.name = 'chest';
  spine.add(chest);
  const neck = new THREE.Object3D();
  neck.name = 'neck1';
  chest.add(neck);
  const head = new THREE.Object3D();
  head.name = 'head';
  neck.add(head);
  // GLTFLoader sanitizes dots to underscores; rig must find both forms
  const clavicle = new THREE.Object3D();
  clavicle.name = 'clavicle.L';
  chest.add(clavicle);
  return { root, head, clavicle };
}

describe('BoarRig', () => {
  it('drives bones additively and restores rest pose on reset', () => {
    const { root, head, clavicle } = makeFakeModel();
    const rig = new BoarRig(root);
    expect(rig.ready).toBe(true);

    const restHead = head.quaternion.clone();
    const pose = createBoarPose();
    pose.headYaw = 0.9;
    pose.headPitch = 0.4;
    pose.legSwing[0] = 0.3;
    rig.apply(pose);

    expect(head.quaternion.angleTo(restHead)).toBeGreaterThan(0.1);
    expect(clavicle.quaternion.angleTo(new THREE.Quaternion())).toBeGreaterThan(0.05);

    rig.reset();
    expect(head.quaternion.angleTo(restHead)).toBeCloseTo(0, 5);
  });

  it('does nothing when bones are missing', () => {
    const rig = new BoarRig(new THREE.Group());
    expect(rig.ready).toBe(false);
    const pose = createBoarPose();
    pose.neckPitch = 1;
    expect(() => rig.apply(pose)).not.toThrow();
  });
});

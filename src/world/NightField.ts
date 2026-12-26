import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createThermalMaterial } from '../thermal/ThermalMaterial';

/**
 * Deterministic rolling field height function so terrain, props,
 * boars, and ballistics share exact ground elevation.
 */
export function getTerrainHeight(x: number, z: number): number {
  const macro =
    Math.sin(x * 0.018) * Math.cos(z * 0.015) * 1.8 +
    Math.sin(x * 0.045 + 1.2) * Math.sin(z * 0.038 - 0.5) * 0.65;
  const micro = Math.sin(x * 0.14) * Math.cos(z * 0.14) * 0.12;
  const ridgeDist = Math.max(0, -z - 250);
  const farRidge = Math.min(12.0, ridgeDist * 0.075);
  const distFromOrigin = Math.hypot(x, z);
  const ridgeBlend = Math.min(1, distFromOrigin / 30);
  return (macro + micro) * ridgeBlend + farRidge;
}

/** Computes approximate unit terrain normal at (x, z) for grounding animals on slopes. */
export function getTerrainNormal(x: number, z: number, target = new THREE.Vector3()): THREE.Vector3 {
  const eps = 0.6;
  const hL = getTerrainHeight(x - eps, z);
  const hR = getTerrainHeight(x + eps, z);
  const hD = getTerrainHeight(x, z - eps);
  const hU = getTerrainHeight(x, z + eps);
  return target.set(hL - hR, 2 * eps, hD - hU).normalize();
}

export interface NightFieldResult {
  group: THREE.Group;
  wind: THREE.Vector3;
  terrainMesh: THREE.Mesh;
  grassMat: THREE.ShaderMaterial;
  loadRealVegetation: () => Promise<void>;
}

/** Builds a 3-blade crossed grass tuft geometry for realistic thermal grass silhouettes. */
function createCrossedGrassGeometry(): THREE.BufferGeometry {
  const blades: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 3; i++) {
    const blade = new THREE.ConeGeometry(0.065, 0.72, 3);
    blade.translate(0, 0.36, 0);
    blade.rotateZ((i - 1) * 0.16);
    blade.rotateY((i * Math.PI) / 3);
    blades.push(blade);
  }
  return mergeGeometries(blades, false)!;
}

function extractMergedGeometry(root: THREE.Object3D): THREE.BufferGeometry | null {
  const geos: THREE.BufferGeometry[] = [];
  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      const g = mesh.geometry.clone();
      g.applyMatrix4(mesh.matrixWorld);
      // Normalize attributes so mergeGeometries succeeds cleanly
      const nonIndexed = g.index ? g.toNonIndexed() : g;
      nonIndexed.deleteAttribute('uv');
      nonIndexed.deleteAttribute('uv1');
      nonIndexed.deleteAttribute('tangent');
      if (!nonIndexed.attributes.normal) {
        nonIndexed.computeVertexNormals();
      }
      geos.push(nonIndexed);
    }
  });
  if (geos.length === 0) return null;
  return geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
}

export function createNightField(): NightFieldResult {
  const group = new THREE.Group();

  // Cold night sky dome (larger than terrain so horizon never clips)
  const skyGeo = new THREE.SphereGeometry(720, 20, 14);
  const skyMat = createThermalMaterial({
    temperature: 0.05,
    coreTemperature: 0.08,
    noiseScale: 0.04,
    noiseAmplitude: 0.02,
    side: THREE.BackSide,
  });
  group.add(new THREE.Mesh(skyGeo, skyMat));

  // Rolling field terrain (1000m x 1000m so distant boars never walk off into sky)
  const terrainGeo = new THREE.PlaneGeometry(1000, 1000, 140, 140);
  terrainGeo.rotateX(-Math.PI / 2);
  const posAttr = terrainGeo.attributes.position;
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    posAttr.setY(i, getTerrainHeight(x, z));
  }
  terrainGeo.computeVertexNormals();

  const terrainMat = createThermalMaterial({
    temperature: 0.2,
    coreTemperature: 0.23,
    noiseScale: 0.45,
    noiseAmplitude: 0.075,
    terrainBiome: true,
  });
  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  group.add(terrainMesh);

  // Wind-swaying multi-blade grass tufts
  const grassCount = 2000;
  const grassGeo = createCrossedGrassGeometry();
  const grassMat = createThermalMaterial({
    temperature: 0.16,
    coreTemperature: 0.21,
    noiseScale: 1.5,
    noiseAmplitude: 0.05,
    windSway: true,
  });
  const grassMesh = new THREE.InstancedMesh(grassGeo, grassMat, grassCount);
  const dummy = new THREE.Object3D();

  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let i = 0; i < grassCount; i++) {
    const x = (rand() - 0.5) * 300;
    const z = -15 - rand() * 240;
    const y = getTerrainHeight(x, z);
    dummy.position.set(x, y - 0.04, z);
    dummy.rotation.set((rand() - 0.5) * 0.2, rand() * Math.PI * 2, (rand() - 0.5) * 0.2);
    const s = 0.7 + rand() * 1.15;
    dummy.scale.set(s, 0.7 + rand() * 0.9, s);
    dummy.updateMatrix();
    grassMesh.setMatrixAt(i, dummy.matrix);
  }
  group.add(grassMesh);

  // Fallback placeholder woodline (replaced by real oak-tree.glb, pine-tree.glb, bush.glb)
  const fallbackTrees = new THREE.Group();
  const trunkMat = createThermalMaterial({
    temperature: 0.29,
    coreTemperature: 0.32,
    noiseScale: 2.0,
    noiseAmplitude: 0.04,
  });
  const canopyMat = createThermalMaterial({
    temperature: 0.14,
    coreTemperature: 0.18,
    noiseScale: 0.9,
    noiseAmplitude: 0.05,
  });

  const treeCount = 80;
  const treeMatrices: THREE.Matrix4[] = [];
  const trunkGeo = new THREE.CylinderGeometry(0.2, 0.38, 4.8, 7);
  trunkGeo.translate(0, 2.4, 0);
  const canopyGeo = new THREE.DodecahedronGeometry(2.5, 1);
  canopyGeo.translate(0, 5.4, 0);
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCount);
  const canopies = new THREE.InstancedMesh(canopyGeo, canopyMat, treeCount);

  for (let i = 0; i < treeCount; i++) {
    const flank = rand();
    let x = 0;
    let z = 0;
    if (flank < 0.35) {
      x = -48 - rand() * 110;
      z = -25 - rand() * 220;
    } else if (flank < 0.7) {
      x = 48 + rand() * 110;
      z = -25 - rand() * 220;
    } else {
      x = (rand() - 0.5) * 280;
      z = -185 - rand() * 70;
    }
    const y = getTerrainHeight(x, z);
    const scale = 0.85 + rand() * 0.9;
    dummy.position.set(x, y - 0.1, z);
    dummy.rotation.set(0, rand() * Math.PI * 2, 0);
    dummy.scale.set(scale, scale * (0.85 + rand() * 0.4), scale);
    dummy.updateMatrix();
    treeMatrices.push(dummy.matrix.clone());
    trunks.setMatrixAt(i, dummy.matrix);
    canopies.setMatrixAt(i, dummy.matrix);
  }
  fallbackTrees.add(trunks, canopies);
  group.add(fallbackTrees);

  // Bush matrices for real bush.glb
  const bushCount = 65;
  const bushMatrices: THREE.Matrix4[] = [];
  for (let i = 0; i < bushCount; i++) {
    const bx = (rand() - 0.5) * 240;
    const bz = -28 - rand() * 190;
    const by = getTerrainHeight(bx, bz);
    dummy.position.set(bx, by - 0.05, bz);
    dummy.rotation.set(0, rand() * Math.PI * 2, 0);
    const bs = 0.75 + rand() * 0.95;
    dummy.scale.set(bs, bs * (0.8 + rand() * 0.4), bs);
    dummy.updateMatrix();
    bushMatrices.push(dummy.matrix.clone());
  }

  // Fence line posts across mid-field (~85m)
  const postGeo = new THREE.CylinderGeometry(0.08, 0.09, 1.35, 6);
  postGeo.translate(0, 0.675, 0);
  const postMat = createThermalMaterial({
    temperature: 0.26,
    coreTemperature: 0.29,
    noiseScale: 3.0,
    noiseAmplitude: 0.03,
  });
  const postCount = 24;
  const posts = new THREE.InstancedMesh(postGeo, postMat, postCount);
  for (let i = 0; i < postCount; i++) {
    const x = -110 + i * 9.5;
    const z = -85 + Math.sin(i * 0.3) * 2;
    const y = getTerrainHeight(x, z);
    dummy.position.set(x, y, z);
    dummy.rotation.set((rand() - 0.5) * 0.05, 0, (rand() - 0.5) * 0.05);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    posts.setMatrixAt(i, dummy.matrix);
  }
  group.add(posts);

  // Round hay bales & warm field rocks
  const baleGeo = new THREE.CylinderGeometry(0.85, 0.85, 1.4, 12);
  baleGeo.rotateZ(Math.PI / 2);
  const baleMat = createThermalMaterial({
    temperature: 0.27,
    coreTemperature: 0.31,
    noiseScale: 2.5,
    noiseAmplitude: 0.05,
  });
  const baleLocations: [number, number][] = [
    [-35, -72],
    [-31, -74],
    [26, -108],
    [42, -132],
    [-62, -135],
  ];
  const bales = new THREE.InstancedMesh(baleGeo, baleMat, baleLocations.length);
  baleLocations.forEach(([bx, bz], idx) => {
    const by = getTerrainHeight(bx, bz) + 0.78;
    dummy.position.set(bx, by, bz);
    dummy.rotation.set(0, rand() * Math.PI, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    bales.setMatrixAt(idx, dummy.matrix);
  });
  group.add(bales);

  const rockGeo = new THREE.DodecahedronGeometry(0.75, 1);
  const rockMat = createThermalMaterial({
    temperature: 0.29,
    coreTemperature: 0.34,
    noiseScale: 2.0,
    noiseAmplitude: 0.04,
  });
  const rockCount = 26;
  const rocks = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
  for (let i = 0; i < rockCount; i++) {
    const rx = (rand() - 0.5) * 220;
    const rz = -35 - rand() * 190;
    const ry = getTerrainHeight(rx, rz);
    dummy.position.set(rx, ry + 0.15, rz);
    dummy.rotation.set(rand() * 2, rand() * 2, rand() * 2);
    const rs = 0.6 + rand() * 1.1;
    dummy.scale.set(rs * 1.3, rs * 0.65, rs);
    dummy.updateMatrix();
    rocks.setMatrixAt(i, dummy.matrix);
  }
  group.add(rocks);

  // Fallen logs
  const logGeo = new THREE.CylinderGeometry(0.18, 0.24, 3.6, 7);
  logGeo.rotateZ(Math.PI / 2);
  const logMat = createThermalMaterial({
    temperature: 0.26,
    coreTemperature: 0.3,
    noiseScale: 2.5,
    noiseAmplitude: 0.04,
  });
  const logs = new THREE.InstancedMesh(logGeo, logMat, 14);
  for (let i = 0; i < 14; i++) {
    const lx = (rand() - 0.5) * 190;
    const lz = -40 - rand() * 165;
    const ly = getTerrainHeight(lx, lz);
    dummy.position.set(lx, ly + 0.16, lz);
    dummy.rotation.set(0, rand() * Math.PI, (rand() - 0.5) * 0.12);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    logs.setMatrixAt(i, dummy.matrix);
  }
  group.add(logs);

  const loadRealVegetation = async () => {
    const loader = new GLTFLoader();
    const [oakGltf, pineGltf, bushGltf] = await Promise.all([
      loader.loadAsync('/models/oak-tree.glb'),
      loader.loadAsync('/models/pine-tree.glb'),
      loader.loadAsync('/models/bush.glb'),
    ]);

    const oakGeo = extractMergedGeometry(oakGltf.scene);
    const pineGeo = extractMergedGeometry(pineGltf.scene);
    const bushGeo = extractMergedGeometry(bushGltf.scene);

    const treeThermalMat = createThermalMaterial({
      temperature: 0.16,
      coreTemperature: 0.25,
      noiseScale: 1.2,
      noiseAmplitude: 0.05,
    });
    const bushThermalMat = createThermalMaterial({
      temperature: 0.15,
      coreTemperature: 0.21,
      noiseScale: 2.2,
      noiseAmplitude: 0.05,
      windSway: true,
    });

    if (oakGeo && pineGeo) {
      const half = Math.floor(treeMatrices.length / 2);
      const oaks = new THREE.InstancedMesh(oakGeo, treeThermalMat, half);
      const pines = new THREE.InstancedMesh(pineGeo, treeThermalMat, treeMatrices.length - half);
      for (let i = 0; i < half; i++) {
        oaks.setMatrixAt(i, treeMatrices[i]);
      }
      for (let i = half; i < treeMatrices.length; i++) {
        pines.setMatrixAt(i - half, treeMatrices[i]);
      }
      group.add(oaks, pines);
      group.remove(fallbackTrees);
    }

    if (bushGeo) {
      const bushes = new THREE.InstancedMesh(bushGeo, bushThermalMat, bushMatrices.length);
      bushMatrices.forEach((m, idx) => bushes.setMatrixAt(idx, m));
      group.add(bushes);
    }
  };

  const wind = new THREE.Vector3(2.2, 0, -0.4);
  return { group, wind, terrainMesh, grassMat, loadRealVegetation };
}

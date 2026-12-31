import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createThermalMaterial } from '../thermal/ThermalMaterial';

/**
 * Deterministic rolling ranch-field height function so terrain, props,
 * boars, and ballistics share exact ground elevation.
 */
export function getTerrainHeight(x: number, z: number): number {
  const macro =
    Math.sin(x * 0.017) * Math.cos(z * 0.014) * 1.9 +
    Math.sin(x * 0.042 + 1.2) * Math.sin(z * 0.036 - 0.5) * 0.7;
  // Shallow winding drainage swale cutting diagonally through mid-field
  const swaleCenter = Math.sin(z * 0.022) * 32 - 14;
  const swaleDist = Math.abs(x - swaleCenter);
  const swaleCut = -Math.max(0, 1 - swaleDist / 18) * 1.15;

  const micro = Math.sin(x * 0.14) * Math.cos(z * 0.14) * 0.13;
  const ridgeDist = Math.max(0, -z - 250);
  const farRidge = Math.min(13.5, ridgeDist * 0.08);
  const distFromOrigin = Math.hypot(x, z);
  const ridgeBlend = Math.min(1, distFromOrigin / 30);
  return (macro + swaleCut + micro) * ridgeBlend + farRidge;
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
  swayMaterials: THREE.ShaderMaterial[];
  loadRealVegetation: () => Promise<void>;
}

/** Builds a 4-blade splayed grass clump for natural thermal grass silhouettes. */
function createCrossedGrassGeometry(): THREE.BufferGeometry {
  const blades: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) {
    const height = 0.62 + (i % 2) * 0.18;
    const blade = new THREE.ConeGeometry(0.055, height, 3);
    blade.translate(0, height * 0.5, 0);
    blade.rotateZ((i % 2 === 0 ? 1 : -1) * (0.14 + i * 0.04));
    blade.rotateY((i * Math.PI) / 4 + 0.25);
    blades.push(blade);
  }
  return mergeGeometries(blades, false)!;
}

/**
 * Splits a set of instance transforms into spatial cells so Three's frustum
 * culling can reject whole patches instead of submitting every tree/bush/grass
 * instance across the entire 500 m field on every frame.
 */
function createChunkedInstances(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  matrices: THREE.Matrix4[],
  cellSize: number
): THREE.Group {
  const buckets = new Map<string, THREE.Matrix4[]>();
  for (const matrix of matrices) {
    const x = matrix.elements[12];
    const z = matrix.elements[14];
    const key = `${Math.floor(x / cellSize)}:${Math.floor(z / cellSize)}`;
    const bucket = buckets.get(key);
    if (bucket) bucket.push(matrix);
    else buckets.set(key, [matrix]);
  }

  const root = new THREE.Group();
  for (const bucket of buckets.values()) {
    const mesh = new THREE.InstancedMesh(geometry, material, bucket.length);
    for (let i = 0; i < bucket.length; i++) mesh.setMatrixAt(i, bucket[i]);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    root.add(mesh);
  }
  return root;
}

function extractMergedGeometry(root: THREE.Object3D): THREE.BufferGeometry | null {
  const geos: THREE.BufferGeometry[] = [];
  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      const g = mesh.geometry.clone();
      g.applyMatrix4(mesh.matrixWorld);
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
  const swayMaterials: THREE.ShaderMaterial[] = [];

  // Cold night sky dome (larger than terrain so horizon never clips).
  // Drawn after all opaque geometry with depth testing but no depth write, so
  // early-Z rejects the full-screen thermal sky fragment wherever terrain or
  // vegetation already covered the pixel.
  const skyGeo = new THREE.SphereGeometry(720, 20, 14);
  const skyMat = createThermalMaterial({
    temperature: 0.05,
    coreTemperature: 0.08,
    noiseScale: 0.04,
    noiseAmplitude: 0.02,
    side: THREE.BackSide,
    simpleNoise: true,
  });
  skyMat.depthWrite = false;
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.renderOrder = 1000;
  skyMesh.frustumCulled = false;
  group.add(skyMesh);

  // Rolling ranch terrain (1000m x 1000m, higher-res 160x160 grid for crisp swales & ridges)
  const terrainGeo = new THREE.PlaneGeometry(1000, 1000, 160, 160);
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

  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // Precompute bush & fence locations so grass naturally clumps around cover
  const bushCount = 115;
  const bushMatrices: THREE.Matrix4[] = [];
  const bushCenters: Array<[number, number]> = [];
  const dummy = new THREE.Object3D();

  for (let i = 0; i < bushCount; i++) {
    let bx = 0;
    let bz = 0;
    const mode = rand();
    if (mode < 0.35) {
      // Along left woodline edge
      bx = -42 - rand() * 85;
      bz = -25 - rand() * 250;
    } else if (mode < 0.7) {
      // Along right woodline edge
      bx = 42 + rand() * 85;
      bz = -25 - rand() * 250;
    } else {
      // Scattered brush pockets in open field / creek swale
      bx = (rand() - 0.5) * 140;
      bz = -30 - rand() * 230;
    }
    const by = getTerrainHeight(bx, bz);
    dummy.position.set(bx, by - 0.06, bz);
    dummy.rotation.set(0, rand() * Math.PI * 2, 0);
    const bs = 0.7 + rand() * 1.15;
    dummy.scale.set(bs, bs * (0.75 + rand() * 0.45), bs);
    dummy.updateMatrix();
    bushMatrices.push(dummy.matrix.clone());
    bushCenters.push([bx, bz]);
  }

  // Wind-swaying 4-blade grass clumps (3600 total, clustered naturally around bushes & fence)
  const grassCount = 3600;
  const grassGeo = createCrossedGrassGeometry();
  const grassMat = createThermalMaterial({
    temperature: 0.16,
    coreTemperature: 0.21,
    noiseScale: 1.5,
    noiseAmplitude: 0.05,
    windSway: true,
    simpleNoise: true,
  });
  swayMaterials.push(grassMat);
  const grassMatrices: THREE.Matrix4[] = [];

  for (let i = 0; i < grassCount; i++) {
    let x = 0;
    let z = 0;
    if (i < 1600 && bushCenters.length > 0) {
      // Clump around bushes/cover edges
      const [cx, cz] = bushCenters[Math.floor(rand() * bushCenters.length)];
      const a = rand() * Math.PI * 2;
      const r = 1.0 + rand() * 6.5;
      x = cx + Math.cos(a) * r;
      z = cz + Math.sin(a) * r;
    } else if (i < 2200) {
      // Line the winding drainage swale
      z = -20 - rand() * 260;
      const swaleCenter = Math.sin(z * 0.022) * 32 - 14;
      x = swaleCenter + (rand() - 0.5) * 26;
    } else {
      // Sparse open-field tufts
      x = (rand() - 0.5) * 340;
      z = -15 - rand() * 310;
    }
    const y = getTerrainHeight(x, z);
    dummy.position.set(x, y - 0.04, z);
    dummy.rotation.set((rand() - 0.5) * 0.22, rand() * Math.PI * 2, (rand() - 0.5) * 0.22);
    const s = 0.65 + rand() * 1.25;
    dummy.scale.set(s, 0.7 + rand() * 0.95, s);
    dummy.updateMatrix();
    grassMatrices.push(dummy.matrix.clone());
  }
  group.add(createChunkedInstances(grassGeo, grassMat, grassMatrices, 64));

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
    simpleNoise: true,
  });

  const treeCount = 145;
  const treeMatrices: THREE.Matrix4[] = [];
  const trunkGeo = new THREE.CylinderGeometry(0.2, 0.38, 4.8, 7);
  trunkGeo.translate(0, 2.4, 0);
  const canopyGeo = new THREE.DodecahedronGeometry(2.5, 1);
  canopyGeo.translate(0, 5.4, 0);

  for (let i = 0; i < treeCount; i++) {
    const flank = rand();
    let x = 0;
    let z = 0;
    if (flank < 0.3) {
      // Left woodline flank
      x = -52 - rand() * 145;
      z = -25 - rand() * 340;
    } else if (flank < 0.6) {
      // Right woodline flank
      x = 52 + rand() * 145;
      z = -25 - rand() * 340;
    } else {
      // Distant backstop treeline framing the horizon ridgeline
      x = (rand() - 0.5) * 420;
      z = -245 - rand() * 145;
    }
    const y = getTerrainHeight(x, z);
    const scale = 0.85 + rand() * 1.1;
    dummy.position.set(x, y - 0.12, z);
    dummy.rotation.set(0, rand() * Math.PI * 2, 0);
    dummy.scale.set(scale, scale * (0.85 + rand() * 0.45), scale);
    dummy.updateMatrix();
    treeMatrices.push(dummy.matrix.clone());
  }
  fallbackTrees.add(
    createChunkedInstances(trunkGeo, trunkMat, treeMatrices, 96),
    createChunkedInstances(canopyGeo, canopyMat, treeMatrices, 96)
  );
  group.add(fallbackTrees);

  // Fence line posts + wooden horizontal rails across mid-field (~85m)
  const postGeo = new THREE.CylinderGeometry(0.08, 0.09, 1.38, 6);
  postGeo.translate(0, 0.69, 0);
  const postMat = createThermalMaterial({
    temperature: 0.26,
    coreTemperature: 0.29,
    noiseScale: 3.0,
    noiseAmplitude: 0.03,
  });
  const postCount = 24;
  const postPositions: THREE.Vector3[] = [];
  const posts = new THREE.InstancedMesh(postGeo, postMat, postCount);
  for (let i = 0; i < postCount; i++) {
    const x = -110 + i * 9.5;
    const z = -85 + Math.sin(i * 0.3) * 2;
    const y = getTerrainHeight(x, z);
    postPositions.push(new THREE.Vector3(x, y, z));
    dummy.position.set(x, y, z);
    dummy.rotation.set((rand() - 0.5) * 0.05, 0, (rand() - 0.5) * 0.05);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    posts.setMatrixAt(i, dummy.matrix);
  }
  group.add(posts);

  // Horizontal fence rails connecting consecutive posts
  const railGeo = new THREE.BoxGeometry(1, 0.07, 0.06);
  const rails = new THREE.InstancedMesh(railGeo, postMat, (postCount - 1) * 2);
  let railIdx = 0;
  for (let i = 0; i < postCount - 1; i++) {
    const p1 = postPositions[i];
    const p2 = postPositions[i + 1];
    const mid = p1.clone().add(p2).multiplyScalar(0.5);
    const len = p1.distanceTo(p2);
    const yaw = Math.atan2(p2.z - p1.z, p2.x - p1.x);
    for (const h of [0.55, 1.05]) {
      dummy.position.set(mid.x, mid.y + h, mid.z);
      dummy.rotation.set(0, -yaw, 0);
      dummy.scale.set(len, 1, 1);
      dummy.updateMatrix();
      rails.setMatrixAt(railIdx++, dummy.matrix);
    }
  }
  group.add(rails);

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
    [-18, -172],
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
  const rockCount = 34;
  const rocks = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
  for (let i = 0; i < rockCount; i++) {
    const rx = (rand() - 0.5) * 260;
    const rz = -35 - rand() * 240;
    const ry = getTerrainHeight(rx, rz);
    dummy.position.set(rx, ry + 0.14, rz);
    dummy.rotation.set(rand() * 2, rand() * 2, rand() * 2);
    const rs = 0.6 + rand() * 1.15;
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
  const logs = new THREE.InstancedMesh(logGeo, logMat, 18);
  for (let i = 0; i < 18; i++) {
    const lx = (rand() - 0.5) * 210;
    const lz = -40 - rand() * 210;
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

    // Real thermal trees: warmer lower trunks, cooler airy canopies
    const treeThermalMat = createThermalMaterial({
      temperature: 0.16,
      coreTemperature: 0.25,
      noiseScale: 1.2,
      noiseAmplitude: 0.05,
      vegetationGradient: true,
      simpleNoise: true,
    });
    const bushThermalMat = createThermalMaterial({
      temperature: 0.15,
      coreTemperature: 0.21,
      noiseScale: 2.2,
      noiseAmplitude: 0.05,
      windSway: true,
      simpleNoise: true,
    });
    swayMaterials.push(bushThermalMat);

    if (oakGeo && pineGeo) {
      const half = Math.floor(treeMatrices.length / 2);
      group.add(
        createChunkedInstances(oakGeo, treeThermalMat, treeMatrices.slice(0, half), 96),
        createChunkedInstances(pineGeo, treeThermalMat, treeMatrices.slice(half), 96)
      );
      group.remove(fallbackTrees);
      // Free GPU memory for replaced placeholder woodline
      trunkGeo.dispose();
      canopyGeo.dispose();
      trunkMat.dispose();
      canopyMat.dispose();
    }

    if (bushGeo) {
      group.add(createChunkedInstances(bushGeo, bushThermalMat, bushMatrices, 72));
    }
  };

  const wind = new THREE.Vector3(2.2, 0, -0.4);
  return { group, wind, terrainMesh, grassMat, swayMaterials, loadRealVegetation };
}

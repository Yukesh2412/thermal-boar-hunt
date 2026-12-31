import * as THREE from 'three';
import { BoarSimulation } from './animals/BoarSimulation';
import { AsmrAudioEngine } from './audio/AsmrAudioEngine';
import { computeZeroPitch, stepBallisticInPlace } from './ballistics/Ballistics';
import { AdaptiveQuality } from './perf/AdaptiveQuality';
import { PerfMonitor } from './perf/PerfMonitor';
import { computeMaxRenderScale } from './perf/RenderScale';
import { createThermalMaterial } from './thermal/ThermalMaterial';
import { ThermalPipeline } from './thermal/ThermalPipeline';
import { ThermalPalette } from './types';
import { OpticHud } from './ui/OpticHud';
import { isMobileDevice, MobileControls } from './ui/MobileControls';
import { ScopeOverlay } from './ui/ScopeOverlay';
import { SuppressedRifle } from './weapons/SuppressedRifle';
import { createNightField, getTerrainHeight } from './world/NightField';
import { raycastTerrainDistance } from './world/TerrainRay';

interface ActiveProjectile {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  mesh: THREE.Mesh;
  age: number;
  subsonic: boolean;
  zipPlayed: boolean;
}

const BASE_FOV = 52;

async function main(): Promise<void> {
  const isTouchDevice = isMobileDevice();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(
    BASE_FOV / 3.0,
    window.innerWidth / window.innerHeight,
    0.05,
    1200
  );
  const startY = getTerrainHeight(0, 0) + 1.55;
  camera.position.set(0, startY, 0);
  scene.add(camera);

  const renderer = new THREE.WebGLRenderer({
    antialias: false,
    alpha: false,
    stencil: false,
    powerPreference: 'high-performance',
  });
  document.body.appendChild(renderer.domElement);

  // Mobile-first thermal pipeline: RGBA8 scene target + lightweight final
  // thermal pass. Resolution is DPR-aware and pixel-budgeted so the canvas is
  // as crisp as the native-DOM controls; AdaptiveQuality scales this ceiling.
  const pipeline = new ThermalPipeline(renderer);
  const thermalUniforms = pipeline.uniforms;

  // Quality tiers are fractions of the device-aware ceiling below. Mobile
  // starts at full ceiling (no more soft 0.9x-CSS default) and steps down only
  // after sustained frame-time pressure.
  const qualityScales = [0.55, 0.68, 0.8, 0.9, 1.0];
  const adaptiveQuality = new AdaptiveQuality({
    scales: qualityScales,
    initialIndex: qualityScales.length - 1,
  });
  let maxRenderScale = computeMaxRenderScale(
    window.innerWidth,
    window.innerHeight,
    window.devicePixelRatio || 1,
    isTouchDevice
  );
  pipeline.setRenderScale(maxRenderScale * adaptiveQuality.currentScale);
  const perfMonitor = new PerfMonitor(
    new URLSearchParams(window.location.search).has('perf'),
    adaptiveQuality.currentIndex
  );

  // World, Audio, Rifle, Boar Sounders, Optic HUD
  const field = createNightField();
  scene.add(field.group);

  const audio = new AsmrAudioEngine();
  const rifle = new SuppressedRifle(scene, audio);
  camera.add(rifle.root);

  const boars = new BoarSimulation(getTerrainHeight);
  boars.spawnInitialSounders();
  boars.onBoarSound = (ev) => {
    const dist = camera.position.distanceTo(ev.position);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
    const toSound = ev.position.clone().sub(camera.position).normalize();
    const pan = THREE.MathUtils.clamp(toSound.dot(right) * 1.4, -1, 1);
    if (ev.kind === 'SQUEAL') {
      audio.playBoarSqueal(dist, pan, ev.force);
    } else if (ev.kind === 'RUSTLE') {
      audio.playGrassRustle(dist, pan);
    } else {
      audio.playBoarGrunt(dist, pan, ev.delaySec ?? 0);
    }
  };
  scene.add(boars.group);

  const hud = new OpticHud(isTouchDevice);
  const scopeOverlay = new ScopeOverlay();

  // State
  let yaw = 0;
  let pitch = -0.01;
  let palette: ThermalPalette = ThermalPalette.WhiteHot;
  let nucPulse = 0;
  let autoNucTimer = 26;
  let breathPhase = 0;

  const projectiles: ActiveProjectile[] = [];
  const tracerGeo = new THREE.SphereGeometry(0.032, 6, 6);
  const tracerMat = createThermalMaterial({ temperature: 1.0, coreTemperature: 1.0 });

  const clickCapture = document.getElementById('click-capture') as HTMLDivElement;
  const promptEl = clickCapture.querySelector('.optic-prompt') as HTMLDivElement | null;
  const keyHelp = document.getElementById('key-help') as HTMLDivElement;
  let prepared = false;

  const triggerNuc = () => {
    nucPulse = 1.0;
    audio.playNucClick();
  };

  const triggerFire = () => {
    if (rifle.tryFire(camera.quaternion, camera.position)) {
      spawnBullet();
      const subsonic = rifle.getStatus().ammoType === '300_SUB';
      const muzzleGasPos = camera.position
        .clone()
        .add(new THREE.Vector3(0, 0, -1.1).applyQuaternion(camera.quaternion));
      boars.spawnThermalSplash(muzzleGasPos, 3);
      boars.alertNear(camera.position, subsonic ? 32 : 76, false);
    }
  };

  const applyAimDelta = (dx: number, dy: number, baseSens = 0.0018) => {
    const status = rifle.getStatus();
    const zoomScale = status.isAds ? 1 / status.zoom : 0.9;
    const sens = baseSens * zoomScale;
    yaw -= dx * sens;
    pitch = THREE.MathUtils.clamp(pitch - dy * sens, -0.55, 0.45);
  };

  const mobileControls = new MobileControls(renderer.domElement, {
    onUnlockAudio: () => {
      if (!prepared) return;
      audio.unlock();
      clickCapture.classList.add('hidden');
      hud.setVisible(true);
    },
    onAimDelta: (dx, dy) => applyAimDelta(dx, dy, 0.0034),
    onFire: triggerFire,
    onToggleAds: () => rifle.toggleAds(),
    onCycleBolt: () => rifle.startBoltCycle(camera.quaternion, camera.position),
    onReload: () => rifle.startReload(),
    onSetZoom: (z) => rifle.setZoom(z),
    onStepZoom: (dir) => {
      rifle.stepZoom(dir);
      mobileControls.updateZoomSlider(rifle.getStatus().zoom);
    },
    onHoldBreath: (hold) => rifle.setHoldingBreath(hold),
    onCyclePalette: () => {
      palette = ((palette + 1) % 3) as ThermalPalette;
      thermalUniforms.uPalette.value = palette;
      audio.playZoomClick();
    },
    onToggleAmmo: () => rifle.toggleAmmoType(),
    onNuc: triggerNuc,
    onStepZero: (dir) => rifle.stepZero(dir),
  });

  clickCapture.addEventListener('click', () => {
    if (!prepared) return;
    audio.unlock();
    hud.setVisible(true);
    if (isTouchDevice) {
      clickCapture.classList.add('hidden');
      mobileControls.show();
      void mobileControls.toggleFullscreen();
      return;
    }
    renderer.domElement.requestPointerLock();
  });

  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement === renderer.domElement;
    if (!isTouchDevice) {
      clickCapture.classList.toggle('hidden', locked);
    }
  });

  document.addEventListener('mousemove', (e) => {
    if (document.pointerLockElement !== renderer.domElement) return;
    applyAimDelta(e.movementX, e.movementY, 0.0018);
  });

  document.addEventListener('mousedown', (e) => {
    if (document.pointerLockElement !== renderer.domElement) return;
    audio.unlock();
    if (e.button === 0) {
      triggerFire();
    } else if (e.button === 2) {
      rifle.toggleAds();
    }
  });

  document.addEventListener('contextmenu', (e) => e.preventDefault());

  document.addEventListener(
    'wheel',
    (e) => {
      if (document.pointerLockElement !== renderer.domElement) return;
      rifle.stepZoom(e.deltaY < 0 ? 1 : -1);
    },
    { passive: true }
  );

  document.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    switch (e.code) {
      case 'KeyB':
        rifle.startBoltCycle(camera.quaternion, camera.position);
        break;
      case 'KeyR':
        rifle.startReload();
        break;
      case 'KeyZ':
        rifle.cycleZoom();
        break;
      case 'KeyP':
        palette = ((palette + 1) % 3) as ThermalPalette;
        thermalUniforms.uPalette.value = palette;
        audio.playZoomClick();
        break;
      case 'KeyT':
        rifle.toggleAmmoType();
        break;
      case 'KeyN':
        triggerNuc();
        break;
      case 'ShiftLeft':
      case 'ShiftRight':
        rifle.setHoldingBreath(true);
        break;
      case 'BracketLeft':
        rifle.stepZero(-1);
        break;
      case 'BracketRight':
        rifle.stepZero(1);
        break;
      case 'KeyH':
        keyHelp.classList.toggle('hidden');
        break;
    }
  });

  document.addEventListener('keyup', (e) => {
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      rifle.setHoldingBreath(false);
    }
  });

  function spawnBullet(): void {
    const status = rifle.getStatus();
    const zeroPitch = computeZeroPitch(
      status.zeroMeters,
      rifle.config.muzzleVelocity,
      rifle.config.dragCoefficient
    );

    const dir = new THREE.Vector3(0, 0, -1);
    // Apply zeroing elevation in camera local space
    dir.applyAxisAngle(new THREE.Vector3(1, 0, 0), zeroPitch);
    dir.applyQuaternion(camera.quaternion).normalize();

    const muzzlePos = camera.position.clone().addScaledVector(dir, 0.9);
    const mesh = new THREE.Mesh(tracerGeo, tracerMat);
    mesh.position.copy(muzzlePos);
    scene.add(mesh);

    projectiles.push({
      pos: muzzlePos,
      vel: dir.multiplyScalar(rifle.config.muzzleVelocity),
      mesh,
      age: 0,
      subsonic: status.ammoType === '300_SUB',
      zipPlayed: false,
    });
    scopeOverlay.triggerFire();
  }

  const handleResize = () => {
    const w = window.visualViewport?.width ?? window.innerWidth;
    const h = window.visualViewport?.height ?? window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    pipeline.setSize(w, h);
    scopeOverlay.resize(w, h);
    const nextMaxRenderScale = computeMaxRenderScale(
      w,
      h,
      window.devicePixelRatio || 1,
      isTouchDevice
    );
    if (Math.abs(nextMaxRenderScale - maxRenderScale) > 0.001) {
      maxRenderScale = nextMaxRenderScale;
      pipeline.setRenderScale(maxRenderScale * adaptiveQuality.currentScale);
    }
  };
  handleResize();
  window.addEventListener('resize', handleResize);
  window.addEventListener('fullscreenchange', () => window.setTimeout(handleResize, 60));
  window.addEventListener('webkitfullscreenchange', () => window.setTimeout(handleResize, 60));
  window.visualViewport?.addEventListener('resize', handleResize);
  window.addEventListener('orientationchange', () => {
    window.setTimeout(handleResize, 120);
  });

  const clock = new THREE.Clock(false);
  const windSpeed = field.wind.length();
  const camEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const prevPos = new THREE.Vector3();
  const tmpRight = new THREE.Vector3();
  const tmpVec = new THREE.Vector3();
  const tmpImpactDir = new THREE.Vector3();
  const lrfDir = new THREE.Vector3();
  let lrfTimer = 0;
  let lrfMeters: number | null = null;

  function animate(): void {
    requestAnimationFrame(animate);
    const rawDt = clock.getDelta();
    const dt = Math.min(0.05, rawDt);
    const time = clock.elapsedTime;

    // Adaptive resolution: drop quickly under sustained overload, climb only
    // after seconds of headroom. Do not resize mid-shot or during NUC shutter.
    const busy = projectiles.length > 0 || nucPulse > 0.2 || rifle.isTransitioning;
    const quality = adaptiveQuality.update(rawDt, busy);
    if (quality.changed) pipeline.setRenderScale(maxRenderScale * quality.scale);

    rifle.update(dt, getTerrainHeight);
    boars.update(dt);

    const status = rifle.getStatus();

    // Breathing sway
    breathPhase += dt * (status.isHoldingBreath ? 0.5 : 1.7);
    const swayAmp = status.isHoldingBreath ? 0.00028 : 0.0014;
    const swayPitch = Math.sin(breathPhase) * swayAmp;
    const swayYaw = Math.cos(breathPhase * 0.7) * swayAmp * 0.65;

    // Apply camera orientation (zero per-frame allocation)
    camEuler.set(
      pitch + rifle.recoilPitch + swayPitch,
      yaw + rifle.recoilYaw + swayYaw,
      0,
      'YXZ'
    );
    camera.quaternion.setFromEuler(camEuler);

    // Smooth FOV zoom (only rebuild projection matrix when changed)
    const targetFov = status.isAds ? BASE_FOV / status.zoom : BASE_FOV;
    if (Math.abs(camera.fov - targetFov) > 0.005) {
      camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, Math.min(1, dt * 14));
      camera.updateProjectionMatrix();
    }

    // Update active ballistic projectiles (in-place, zero GC)
    for (let i = projectiles.length - 1; i >= 0; i--) {
      const p = projectiles[i];
      prevPos.copy(p.pos);
      stepBallisticInPlace(p.pos, p.vel, field.wind, rifle.config.dragCoefficient, dt);
      p.age += dt;
      p.mesh.position.copy(p.pos);

      if (p.subsonic && !p.zipPlayed && p.age > 0.14) {
        p.zipPlayed = true;
        tmpRight.set(1, 0, 0).applyQuaternion(camera.quaternion);
        const pan = THREE.MathUtils.clamp(
          tmpVec.copy(p.pos).sub(camera.position).normalize().dot(tmpRight) * 1.4,
          -1,
          1
        );
        audio.playBulletZip(pan);
      }

      // 1. Check boar anatomical hitboxes
      const boarHit = boars.checkBallisticHit(prevPos, p.pos);
      if (boarHit && boarHit.result.point && boarHit.result.zone) {
        const dist = camera.position.distanceTo(boarHit.result.point);
        tmpRight.set(1, 0, 0).applyQuaternion(camera.quaternion);
        const pan = THREE.MathUtils.clamp(
          tmpVec.copy(boarHit.result.point).sub(camera.position).normalize().dot(tmpRight) * 1.4,
          -1,
          1
        );
        tmpImpactDir.copy(p.vel).normalize();
        const hitResult = boars.applyHit(
          boarHit.boar,
          boarHit.result.zone,
          boarHit.result.point,
          tmpImpactDir
        );
        scopeOverlay.triggerHit(hitResult.killed);
        audio.playImpact('BOAR', dist, pan, boarHit.result.zone);
        scene.remove(p.mesh);
        projectiles.splice(i, 1);
        continue;
      }

      // Near-miss bullet whiz startles nearby boars
      boars.notifyBulletNear(prevPos, p.pos, 3.2);

      // 2. Check terrain impact
      const groundY = getTerrainHeight(p.pos.x, p.pos.z);
      if (p.pos.y <= groundY) {
        tmpVec.set(p.pos.x, groundY, p.pos.z);
        const dist = camera.position.distanceTo(tmpVec);
        tmpRight.set(1, 0, 0).applyQuaternion(camera.quaternion);
        const pan = THREE.MathUtils.clamp(
          tmpImpactDir.copy(tmpVec).sub(camera.position).normalize().dot(tmpRight) * 1.4,
          -1,
          1
        );
        boars.spawnThermalSplash(tmpVec, 5);
        boars.alertNear(tmpVec, 36, false);
        audio.playImpact('DIRT', dist, pan);
        scene.remove(p.mesh);
        projectiles.splice(i, 1);
        continue;
      }

      if (p.age > 5.5) {
        scene.remove(p.mesh);
        projectiles.splice(i, 1);
      }
    }

    // Laser rangefinder at ~6 Hz against the analytic height field. This used
    // to brute-force 51,200 terrain triangles on one frame every 160 ms.
    lrfTimer += dt;
    if (lrfTimer > 0.16) {
      lrfTimer = 0;
      camera.getWorldDirection(lrfDir);
      lrfMeters = raycastTerrainDistance(camera.position, lrfDir, 900, getTerrainHeight);
    }

    // NUC shutter calibration timer
    autoNucTimer -= dt;
    if (autoNucTimer <= 0) {
      autoNucTimer = 26 + Math.random() * 10;
      triggerNuc();
    }
    nucPulse = Math.max(0, nucPulse - dt * 6.5);

    // Update shader uniforms
    for (const mat of field.swayMaterials) {
      mat.uniforms.uTime.value = time;
    }
    thermalUniforms.uTime.value = time;
    thermalUniforms.uScopeAmount.value = rifle.scopeBlend;
    thermalUniforms.uNucPulse.value = nucPulse;
    thermalUniforms.uEyeReliefOffset.value.set(
      rifle.recoilYaw * 1.4,
      -rifle.recoilKick * 0.09
    );
    scopeOverlay.update(dt, rifle.scopeBlend, palette);

    hud.update(status, palette, lrfMeters, windSpeed, nucPulse);
    pipeline.render(scene, camera);

    const res = pipeline.resolution;
    perfMonitor.record(
      rawDt,
      adaptiveQuality.currentIndex,
      pipeline.scale,
      res.drawWidth,
      res.drawHeight,
      res.cssWidth,
      res.cssHeight
    );
  }

  // Prepare all GLBs and shader programs before gameplay starts. Inserting the
  // real boars/vegetation or compiling the first scoped view during play caused
  // visible upload/compile hitches.
  if (promptEl) promptEl.textContent = 'CALIBRATING OPTIC…';
  const assetResults = await Promise.allSettled([
    field.loadRealVegetation(),
    boars.loadRealBoarModel('/models/wild-boar.glb'),
  ]);
  for (const result of assetResults) {
    if (result.status === 'rejected') {
      console.warn('Optional thermal asset failed to load; using fallback:', result.reason);
    }
  }
  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  try {
    await renderer.compileAsync(scene, camera);
  } catch (err) {
    console.warn('Shader precompile skipped:', err);
  }
  prepared = true;
  if (promptEl) {
    promptEl.textContent = isTouchDevice
      ? 'TAP TO ENGAGE OPTIC (FULLSCREEN)'
      : 'CLICK TO ENGAGE OPTIC';
  }
  clock.start();
  animate();
}

void main();

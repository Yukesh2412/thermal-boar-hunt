import * as THREE from 'three';
import { ThermalPostShader } from './ThermalShader';

/**
 * Minimal mobile-first thermal pipeline.
 *
 * Replaces EffectComposer's half-float ping-pong targets with a single RGBA8
 * scene target plus one lightweight full-screen thermal pass. The drawing
 * buffer itself is rendered at an adaptive CSS-relative scale and stretched by
 * the browser compositor, so lowering the scale reduces every scene and
 * post-process fragment proportionally. UI, reticle and HUD stay at native DPR.
 */
export class ThermalPipeline {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly target: THREE.WebGLRenderTarget;
  private readonly postScene = new THREE.Scene();
  private readonly postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly postMaterial: THREE.ShaderMaterial;
  private readonly postMesh: THREE.Mesh;
  private readonly quadGeometry = new THREE.PlaneGeometry(2, 2);

  private cssWidth = 1;
  private cssHeight = 1;
  private drawWidth = 1;
  private drawHeight = 1;
  private renderScale = 1;

  constructor(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
    this.renderer.setPixelRatio(1);

    // The scene only stores a normalized temperature value in red; 8-bit is
    // ample for the palette look-up and halves mobile memory bandwidth versus
    // the composer's default HalfFloatType target.
    this.target = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
      generateMipmaps: false,
    });
    this.target.texture.name = 'ThermalSceneTemperature';

    this.postMaterial = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(ThermalPostShader.uniforms),
      vertexShader: ThermalPostShader.vertexShader,
      fragmentShader: ThermalPostShader.fragmentShader,
      depthTest: false,
      depthWrite: false,
    });
    this.postMaterial.uniforms.tDiffuse.value = this.target.texture;

    this.postMesh = new THREE.Mesh(this.quadGeometry, this.postMaterial);
    this.postMesh.frustumCulled = false;
    this.postScene.add(this.postMesh);
  }

  public get uniforms(): Record<string, THREE.IUniform> {
    return this.postMaterial.uniforms;
  }

  public get scale(): number {
    return this.renderScale;
  }

  public get resolution(): {
    cssWidth: number;
    cssHeight: number;
    drawWidth: number;
    drawHeight: number;
  } {
    return {
      cssWidth: this.cssWidth,
      cssHeight: this.cssHeight,
      drawWidth: this.drawWidth,
      drawHeight: this.drawHeight,
    };
  }

  public setRenderScale(scale: number): void {
    // Up to 3x CSS covers high-DPR phones while the caller's pixel budget caps
    // total buffer size; 0.5 is the adaptive floor for very weak GPUs.
    const next = Math.max(0.5, Math.min(3.0, scale));
    if (Math.abs(next - this.renderScale) < 0.0001) return;
    this.renderScale = next;
    this.applySize();
  }

  /**
   * @param width  CSS pixel width
   * @param height CSS pixel height
   */
  public setSize(width: number, height: number): void {
    this.cssWidth = Math.max(1, width);
    this.cssHeight = Math.max(1, height);
    this.uniforms.uAspect.value = this.cssWidth / this.cssHeight;
    this.applySize();
  }

  private applySize(): void {
    this.drawWidth = Math.max(1, Math.round(this.cssWidth * this.renderScale));
    this.drawHeight = Math.max(1, Math.round(this.cssHeight * this.renderScale));

    // updateStyle=false keeps the stylesheet's 100vw/100dvh CSS sizing. Only
    // the WebGL drawing buffer shrinks; the compositor upscales it for free.
    this.renderer.setSize(this.drawWidth, this.drawHeight, false);
    this.target.setSize(this.drawWidth, this.drawHeight);
    this.postMaterial.uniforms.uTexelSize.value.set(1 / this.drawWidth, 1 / this.drawHeight);
  }

  public render(scene: THREE.Scene, camera: THREE.Camera): void {
    this.renderer.setRenderTarget(this.target);
    this.renderer.render(scene, camera);
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.postScene, this.postCamera);
  }

  public dispose(): void {
    this.target.dispose();
    this.postMaterial.dispose();
    this.quadGeometry.dispose();
  }
}

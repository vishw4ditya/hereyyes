import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import gsap from 'gsap';
import {
  shardVertexShader,
  shardFragmentShader,
  dustVertexShader,
  dustFragmentShader,
} from '../shaders/fragmentShaders';
import { getAdaptiveFragmentTarget, IMAGE_CONFIG } from '../config/imageConfig';

export default function ParticleReconstruction({
  imageSrc,
  phase, // 'shattered' | 'reconstructing' | 'reconstructed'
  onImageLoaded,
  onReconstructionComplete,
}) {
  const containerRef = useRef(null);
  const stateRef = useRef({
    progress: { value: 0 },
    flash: { value: 0 },
    timeline: null,
    cameraTarget: { x: 0, y: 0 },
    phase: 'shattered',
  });

  stateRef.current.phase = phase;

  // Trigger GSAP reconstruction timeline when phase switches to 'reconstructing'
  useEffect(() => {
    if (phase !== 'reconstructing') return;
    const state = stateRef.current;

    if (state.timeline) {
      state.timeline.kill();
    }

    const tl = gsap.timeline({
      onComplete: () => {
        onReconstructionComplete?.();
      },
    });

    // Smooth camera return to center
    tl.to(
      state.cameraTarget,
      {
        x: 0,
        y: 0,
        duration: 1.4,
        ease: 'power3.out',
      },
      0
    );

    // Main 10,000-fragment convergence
    tl.to(
      state.progress,
      {
        value: 1,
        duration: IMAGE_CONFIG.reconstructionDuration,
        ease: 'power2.inOut',
      },
      0
    );

    // Subtle mid-flight & final lock-in light flash
    tl.to(
      state.flash,
      {
        value: 0.45,
        duration: 1.2,
        ease: 'sine.inOut',
      },
      IMAGE_CONFIG.reconstructionDuration * 0.45
    );
    tl.to(
      state.flash,
      {
        value: 1.0,
        duration: 0.45,
        ease: 'power2.out',
      },
      IMAGE_CONFIG.reconstructionDuration * 0.88
    );
    tl.to(
      state.flash,
      {
        value: 0.0,
        duration: 0.85,
        ease: 'power3.out',
      },
      IMAGE_CONFIG.reconstructionDuration * 0.96
    );

    state.timeline = tl;

    return () => {
      tl.kill();
    };
  }, [phase, onReconstructionComplete]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !imageSrc) return;

    let disposed = false;
    let animationFrameId = null;

    // Reset progress when imageSrc changes
    stateRef.current.progress.value = 0;
    stateRef.current.flash.value = 0;

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);

    const scene = new THREE.Scene();
    const fov = 45;
    const cameraZ = 10;
    const camera = new THREE.PerspectiveCamera(fov, width / height, 0.1, 100);
    camera.position.set(0, 0, cameraZ);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(pixelRatio);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);

    const computeVisibleSize = (w, h) => {
      const visibleHeight = 2 * Math.tan((fov * Math.PI) / 360) * cameraZ;
      const visibleWidth = visibleHeight * (w / h);
      return { visibleWidth, visibleHeight };
    };

    const computeFittedPlane = (w, h, aspect) => {
      const { visibleWidth, visibleHeight } = computeVisibleSize(w, h);
      const viewAspect = visibleWidth / visibleHeight;
      if (aspect > viewAspect) {
        return {
          visibleWidth,
          visibleHeight,
          planeWidth: visibleWidth,
          planeHeight: visibleWidth / aspect,
        };
      }
      return {
        visibleWidth,
        visibleHeight,
        planeWidth: visibleHeight * aspect,
        planeHeight: visibleHeight,
      };
    };

    const textureLoader = new THREE.TextureLoader();
    let shardMesh = null;
    let shardGeometry = null;
    let shardMaterial = null;
    let dustPoints = null;
    let dustGeometry = null;
    let dustMaterial = null;
    let loadedTexture = null;
    let imgAspect = 16 / 9;
    let initialPlaneWidth = 1;

    const buildSceneForImage = (texture) => {
      if (disposed) return;

      loadedTexture = texture;
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.generateMipmaps = true;
      texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

      const img = texture.image;
      imgAspect = img && img.width && img.height ? img.width / img.height : 16 / 9;

      const curW = container.clientWidth || window.innerWidth;
      const curH = container.clientHeight || window.innerHeight;
      const { visibleWidth, visibleHeight, planeWidth, planeHeight } = computeFittedPlane(
        curW,
        curH,
        imgAspect
      );
      initialPlaneWidth = planeWidth;

      // Compute grid dimensions so cols * rows ≈ target fragment count (~10,000 on desktop)
      const targetCount = getAdaptiveFragmentTarget();
      const cols = Math.max(20, Math.round(Math.sqrt(targetCount * imgAspect)));
      const rows = Math.max(20, Math.round(targetCount / cols));
      const totalFragments = cols * rows;

      const cellW = planeWidth / cols;
      const cellH = planeHeight / rows;

      // Base unit quad sized to exact cell dimensions
      const baseGeometry = new THREE.PlaneGeometry(cellW, cellH);
      shardGeometry = new THREE.InstancedBufferGeometry();
      shardGeometry.index = baseGeometry.index;
      shardGeometry.attributes.position = baseGeometry.attributes.position;
      shardGeometry.attributes.uv = baseGeometry.attributes.uv;
      shardGeometry.instanceCount = totalFragments;

      const startPos = new Float32Array(totalFragments * 3);
      const targetPos = new Float32Array(totalFragments * 3);
      const startRot = new Float32Array(totalFragments * 3);
      const controlOffset = new Float32Array(totalFragments * 3);
      const uvRect = new Float32Array(totalFragments * 4);
      const timing = new Float32Array(totalFragments * 2);
      const scales = new Float32Array(totalFragments);
      const seeds = new Float32Array(totalFragments);

      // Deterministic-feeling pseudo-random helper
      const rand = () => Math.random();

      let idx = 0;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const i3 = idx * 3;
          const i4 = idx * 4;
          const i2 = idx * 2;

          // Exact target position in reconstructed image plane
          const tx = (c + 0.5) * cellW - planeWidth * 0.5;
          const ty = (r + 0.5) * cellH - planeHeight * 0.5;
          targetPos[i3] = tx;
          targetPos[i3 + 1] = ty;
          targetPos[i3 + 2] = 0;

          // Exact UV sub-rectangle for this fragment
          uvRect[i4] = c / cols;
          uvRect[i4 + 1] = r / rows;
          uvRect[i4 + 2] = 1 / cols;
          uvRect[i4 + 3] = 1 / rows;

          // Scattered initial position across the entire viewport with 3D depth
          const zDepth = (rand() - 0.52) * 8.5; // [-4.4, +4.0]
          const depthFactor = (cameraZ - zDepth) / cameraZ;
          const spreadX = visibleWidth * 0.62 * depthFactor;
          const spreadY = visibleHeight * 0.62 * depthFactor;

          // Mix uniform scatter with slight organic radial swirl so it's unrecognizable
          const angle = rand() * Math.PI * 2;
          const radiusBias = Math.pow(rand(), 0.72);
          startPos[i3] = Math.cos(angle) * spreadX * radiusBias + (rand() - 0.5) * visibleWidth * 0.38;
          startPos[i3 + 1] = Math.sin(angle) * spreadY * radiusBias + (rand() - 0.5) * visibleHeight * 0.38;
          startPos[i3 + 2] = zDepth;

          // Natural 3D rotation in shattered state
          startRot[i3] = (rand() - 0.5) * Math.PI * 2.2;
          startRot[i3 + 1] = (rand() - 0.5) * Math.PI * 2.2;
          startRot[i3 + 2] = (rand() - 0.5) * Math.PI * 2.2;

          // Curved Bezier control offset for magnetic swirling attraction
          const swirlAngle = Math.atan2(ty - startPos[i3 + 1], tx - startPos[i3]) + (rand() > 0.5 ? 1.1 : -1.1);
          const swirlMag = (0.6 + rand() * 2.4) * (1.0 + Math.abs(zDepth) * 0.15);
          controlOffset[i3] = Math.cos(swirlAngle) * swirlMag;
          controlOffset[i3 + 1] = Math.sin(swirlAngle) * swirlMag;
          controlOffset[i3 + 2] = (rand() - 0.3) * 3.5;

          // Staggered timing: smaller/outer particles settle slightly later for organic feel
          const distFromCenter = Math.hypot(tx / (planeWidth * 0.5), ty / (planeHeight * 0.5));
          const scaleVal = 0.65 + rand() * 1.25;
          scales[idx] = scaleVal;
          const sizeStagger = scaleVal < 1.0 ? 0.12 : 0.0;
          timing[i2] = Math.min(0.42, distFromCenter * 0.18 + rand() * 0.16 + sizeStagger);
          timing[i2 + 1] = 0.85 + rand() * 0.3;

          seeds[idx] = rand();
          idx++;
        }
      }

      shardGeometry.setAttribute('aStartPos', new THREE.InstancedBufferAttribute(startPos, 3));
      shardGeometry.setAttribute('aTargetPos', new THREE.InstancedBufferAttribute(targetPos, 3));
      shardGeometry.setAttribute('aStartRot', new THREE.InstancedBufferAttribute(startRot, 3));
      shardGeometry.setAttribute('aControlOffset', new THREE.InstancedBufferAttribute(controlOffset, 3));
      shardGeometry.setAttribute('aUvRect', new THREE.InstancedBufferAttribute(uvRect, 4));
      shardGeometry.setAttribute('aTiming', new THREE.InstancedBufferAttribute(timing, 2));
      shardGeometry.setAttribute('aScale', new THREE.InstancedBufferAttribute(scales, 1));
      shardGeometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));

      shardMaterial = new THREE.ShaderMaterial({
        vertexShader: shardVertexShader,
        fragmentShader: shardFragmentShader,
        uniforms: {
          uTexture: { value: texture },
          uProgress: { value: stateRef.current.progress.value },
          uTime: { value: 0 },
          uFlash: { value: stateRef.current.flash.value },
          uImageSize: { value: new THREE.Vector2(planeWidth, planeHeight) },
          uPixelRatio: { value: pixelRatio },
        },
        transparent: true,
        depthWrite: true,
        side: THREE.DoubleSide,
      });

      shardMesh = new THREE.Mesh(shardGeometry, shardMaterial);
      shardMesh.frustumCulled = false;
      scene.add(shardMesh);

      // Subtle atmospheric dust motes in the background
      const dustCount = 160;
      dustGeometry = new THREE.BufferGeometry();
      const dustPos = new Float32Array(dustCount * 3);
      const dustSizes = new Float32Array(dustCount);
      const dustAlphas = new Float32Array(dustCount);

      for (let i = 0; i < dustCount; i++) {
        dustPos[i * 3] = (rand() - 0.5) * visibleWidth * 1.4;
        dustPos[i * 3 + 1] = (rand() - 0.5) * visibleHeight * 1.4;
        dustPos[i * 3 + 2] = (rand() - 0.5) * 6.0 - 1.0;
        dustSizes[i] = 1.5 + rand() * 3.5;
        dustAlphas[i] = 0.08 + rand() * 0.25;
      }

      dustGeometry.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
      dustGeometry.setAttribute('aSize', new THREE.BufferAttribute(dustSizes, 1));
      dustGeometry.setAttribute('aAlpha', new THREE.BufferAttribute(dustAlphas, 1));

      dustMaterial = new THREE.ShaderMaterial({
        vertexShader: dustVertexShader,
        fragmentShader: dustFragmentShader,
        uniforms: {
          uTime: { value: 0 },
          uProgress: { value: 0 },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });

      dustPoints = new THREE.Points(dustGeometry, dustMaterial);
      scene.add(dustPoints);

      onImageLoaded?.({ width: img.width, height: img.height });
    };

    textureLoader.load(
      imageSrc,
      buildSceneForImage,
      undefined,
      () => {
        // Fallback if primary fails
        if (imageSrc !== IMAGE_CONFIG.fallbackSrc) {
          textureLoader.load(IMAGE_CONFIG.fallbackSrc, buildSceneForImage);
        }
      }
    );

    // Subtle pointer parallax in shattered state for immersive depth
    const handlePointerMove = (e) => {
      if (stateRef.current.phase !== 'shattered') return;
      const nx = (e.clientX / window.innerWidth - 0.5) * 2;
      const ny = (e.clientY / window.innerHeight - 0.5) * 2;
      stateRef.current.cameraTarget.x = nx * 0.35;
      stateRef.current.cameraTarget.y = -ny * 0.25;
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });

    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      if (!w || !h) return;

      const nextPixelRatio = Math.min(window.devicePixelRatio || 1, 2);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(nextPixelRatio);
      renderer.setSize(w, h);

      if (shardMesh && initialPlaneWidth > 0) {
        const { planeWidth, planeHeight } = computeFittedPlane(w, h, imgAspect);
        const scaleFactor = planeWidth / initialPlaneWidth;
        shardMesh.scale.set(scaleFactor, scaleFactor, 1);
        if (shardMaterial) {
          shardMaterial.uniforms.uImageSize.value.set(planeWidth, planeHeight);
          shardMaterial.uniforms.uPixelRatio.value = nextPixelRatio;
        }
      }
    };

    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);

    const clock = new THREE.Clock();
    const animate = () => {
      if (disposed) return;
      animationFrameId = requestAnimationFrame(animate);

      const elapsed = clock.getElapsedTime();

      // Smoothly damp camera parallax
      camera.position.x += (stateRef.current.cameraTarget.x - camera.position.x) * 0.04;
      camera.position.y += (stateRef.current.cameraTarget.y - camera.position.y) * 0.04;
      camera.lookAt(0, 0, 0);

      if (shardMaterial) {
        shardMaterial.uniforms.uTime.value = elapsed;
        shardMaterial.uniforms.uProgress.value = stateRef.current.progress.value;
        shardMaterial.uniforms.uFlash.value = stateRef.current.flash.value;
      }

      if (dustMaterial) {
        dustMaterial.uniforms.uTime.value = elapsed;
        dustMaterial.uniforms.uProgress.value = stateRef.current.progress.value;
      }

      renderer.render(scene, camera);
    };

    animate();

    return () => {
      disposed = true;
      if (animationFrameId) cancelAnimationFrame(animationFrameId);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
      if (shardGeometry) shardGeometry.dispose();
      if (shardMaterial) shardMaterial.dispose();
      if (dustGeometry) dustGeometry.dispose();
      if (dustMaterial) dustMaterial.dispose();
      if (loadedTexture) loadedTexture.dispose();
      renderer.dispose();
      if (renderer.domElement && renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [imageSrc, onImageLoaded]);

  return (
    <div
      ref={containerRef}
      className="fixed inset-0 w-full h-[100dvh] pointer-events-none"
      aria-hidden="true"
    />
  );
}

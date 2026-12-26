export const shardVertexShader = /* glsl */ `
  uniform float uProgress;
  uniform float uTime;
  uniform float uFlash;
  uniform vec2 uImageSize;
  uniform float uPixelRatio;

  attribute vec3 aStartPos;
  attribute vec3 aTargetPos;
  attribute vec3 aStartRot;
  attribute vec3 aControlOffset;
  attribute vec4 aUvRect;       // xy = offset, zw = scale
  attribute vec2 aTiming;       // x = delay [0..0.45], y = speed variance
  attribute float aScale;
  attribute float aSeed;

  varying vec2 vUv;
  varying vec4 vUvRect;
  varying float vLocalProgress;
  varying float vVelocity;
  varying float vSeed;
  varying float vDepthGlow;

  // Rodrigues rotation matrix around arbitrary axis or Euler XYZ
  mat3 rotationMatrix(vec3 r) {
    float cx = cos(r.x), sx = sin(r.x);
    float cy = cos(r.y), sy = sin(r.y);
    float cz = cos(r.z), sz = sin(r.z);

    mat3 rx = mat3(
      1.0, 0.0, 0.0,
      0.0, cx, -sx,
      0.0, sx, cx
    );
    mat3 ry = mat3(
      cy, 0.0, sy,
      0.0, 1.0, 0.0,
      -sy, 0.0, cy
    );
    mat3 rz = mat3(
      cz, -sz, 0.0,
      sz, cz, 0.0,
      0.0, 0.0, 1.0
    );
    return rz * ry * rx;
  }

  // Smooth quintic ease-in-out
  float easeInOutQuint(float t) {
    return t < 0.5
      ? 16.0 * t * t * t * t * t
      : 1.0 - pow(-2.0 * t + 2.0, 5.0) / 2.0;
  }

  // Smooth exponential settle
  float easeOutExpo(float t) {
    return t >= 1.0 ? 1.0 : 1.0 - pow(2.0, -10.0 * t);
  }

  void main() {
    vUv = uv;
    vUvRect = aUvRect;
    vSeed = aSeed;

    // Staggered per-particle progress
    float delay = aTiming.x;
    float duration = 1.0 - delay;
    float rawT = clamp((uProgress - delay) / max(duration, 0.001), 0.0, 1.0);

    // Blend between quintic and expo for organic magnetic attraction
    float eased = mix(easeInOutQuint(rawT), easeOutExpo(rawT), 0.35);
    vLocalProgress = eased;

    // Approximate instantaneous velocity for motion-blur elongation & light flash
    float vel = sin(rawT * 3.14159265) * (1.0 - rawT * 0.35);
    vVelocity = vel * (uProgress > 0.001 && uProgress < 0.999 ? 1.0 : 0.0);

    // Subtle organic idle drift when shattered (uProgress == 0)
    float idleWeight = 1.0 - smoothstep(0.0, 0.18, uProgress);
    vec3 idleDrift = vec3(
      sin(uTime * 0.45 + aSeed * 19.3) * 0.08,
      cos(uTime * 0.38 + aSeed * 13.7) * 0.08,
      sin(uTime * 0.52 + aSeed * 7.1) * 0.12
    ) * idleWeight;

    // Quadratic Bezier arc from start to target for swirling 3D convergence
    vec3 p0 = aStartPos + idleDrift;
    vec3 p2 = aTargetPos;
    vec3 p1 = mix(p0, p2, 0.48) + aControlOffset * (1.0 - eased * 0.3);

    float inv = 1.0 - eased;
    vec3 worldCenter = inv * inv * p0 + 2.0 * inv * eased * p1 + eased * eased * p2;

    // Subtle rotation while tumbling, settles to 0 at target
    vec3 idleRot = vec3(
      sin(uTime * 0.3 + aSeed * 11.0),
      cos(uTime * 0.25 + aSeed * 17.0),
      sin(uTime * 0.2 + aSeed * 23.0)
    ) * 0.15 * idleWeight;

    vec3 currentRot = (aStartRot + idleRot) * (1.0 - eased);
    // Add extra spin during peak velocity
    currentRot += vec3(0.4, -0.6, 0.8) * sin(rawT * 3.14159265) * (aSeed - 0.5) * 1.4;

    // Scale: scattered shards have slight size variance, converging to exact 1.0 cell size
    float shardScale = mix(aScale, 1.0, smoothstep(0.45, 1.0, eased));

    // Subtle motion-blur stretch along movement direction during peak flight
    vec3 localPos = position;
    localPos.x *= shardScale * (1.0 + vVelocity * 0.45);
    localPos.y *= shardScale * (1.0 - vVelocity * 0.12);

    vec3 rotatedPos = rotationMatrix(currentRot) * localPos;
    vec3 finalWorldPos = worldCenter + rotatedPos;

    vDepthGlow = clamp((finalWorldPos.z + 6.0) / 10.0, 0.0, 1.0);

    vec4 mvPosition = modelViewMatrix * vec4(finalWorldPos, 1.0);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

export const shardFragmentShader = /* glsl */ `
  uniform sampler2D uTexture;
  uniform float uProgress;
  uniform float uTime;
  uniform float uFlash;

  varying vec2 vUv;
  varying vec4 vUvRect;
  varying float vLocalProgress;
  varying float vVelocity;
  varying float vSeed;
  varying float vDepthGlow;

  void main() {
    // Map local quad UV [0..1] to the exact sub-rectangle of the source image
    vec2 texUv = vUvRect.xy + vUv * vUvRect.zw;
    vec4 texColor = texture2D(uTexture, texUv);

    // Distance from center of fragment for subtle glass-shard bevel & edge highlight
    vec2 centered = abs(vUv - 0.5) * 2.0;
    float edgeDist = max(centered.x, centered.y);

    // When shattered (vLocalProgress < 1), give shards a subtle crystalline edge glint
    float shardPhase = 1.0 - smoothstep(0.75, 1.0, vLocalProgress);
    float edgeHighlight = smoothstep(0.72, 0.98, edgeDist) * shardPhase;

    // Atmospheric depth shading in shattered state
    float depthShade = mix(0.55, 1.15, vDepthGlow);
    vec3 color = mix(texColor.rgb * depthShade, texColor.rgb, vLocalProgress);

    // Subtle specular/light flash on shard edges during flight and convergence
    float glint = (edgeHighlight * 0.28 + vVelocity * 0.16) * (0.6 + 0.4 * sin(vSeed * 40.0 + uTime * 3.0));
    color += vec3(0.95, 0.92, 1.0) * glint;

    // Convergence flash pulse right as shards lock into place
    color += vec3(1.0, 0.97, 0.92) * uFlash * 0.22 * (1.0 - edgeDist * 0.4);

    // Opacity: slightly translucent in deep background when scattered, 1.0 when locked
    float alpha = mix(mix(0.68, 0.98, vDepthGlow), 1.0, smoothstep(0.5, 0.98, vLocalProgress));

    gl_FragColor = vec4(color, alpha * texColor.a);
  }
`;

export const dustVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uProgress;
  attribute float aSize;
  attribute float aAlpha;
  varying float vAlpha;

  void main() {
    vec3 pos = position;
    pos.x += sin(uTime * 0.25 + position.y * 0.8) * 0.35;
    pos.y += cos(uTime * 0.2 + position.x * 0.7) * 0.35;

    vAlpha = aAlpha * (1.0 - smoothstep(0.65, 1.0, uProgress));
    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    gl_PointSize = aSize * (18.0 / -mvPosition.z);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

export const dustFragmentShader = /* glsl */ `
  varying float vAlpha;

  void main() {
    float d = length(gl_PointCoord - 0.5);
    if (d > 0.5) discard;
    float soft = smoothstep(0.5, 0.0, d);
    gl_FragColor = vec4(0.92, 0.94, 1.0, soft * vAlpha);
  }
`;

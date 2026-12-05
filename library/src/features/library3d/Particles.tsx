"use client";

import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import * as THREE from "three";
import type { ParticleKind, ParticleLayer } from "@/domain/seasons/config";

const KIND_INDEX: Record<ParticleKind, number> = {
  snow: 0,
  rain: 1,
  leaves: 2,
  petals: 3,
  pollen: 4,
  fireflies: 5,
};

const vertexShader = /* glsl */ `
  attribute vec4 aSeed;
  attribute vec3 aColor;
  uniform float uTime;
  uniform float uSpeed;
  uniform float uDrift;
  uniform float uSize;
  uniform float uWind;
  uniform float uPixelRatio;
  uniform int uKind;
  uniform vec3 uOrigin;
  uniform vec3 uBox;
  varying vec3 vColor;
  varying float vRot;
  varying float vSeed;

  void main() {
    float t = uTime;
    float speed = uSpeed * (0.7 + 0.6 * aSeed.w);
    vec3 p;
    p.y = mod(aSeed.y * uBox.y - t * speed, uBox.y);
    float sway = sin(t * (0.4 + aSeed.w) + aSeed.x * 6.2831) * uDrift;
    p.x = mod(aSeed.x * uBox.x + sway + uWind * t * (0.3 + speed * 0.12), uBox.x);
    p.z = aSeed.z * uBox.z + cos(t * 0.3 + aSeed.y * 6.2831) * uDrift * 0.4;
    if (uKind == 5) {
      // Fireflies hover low over the garden instead of falling.
      p.y = 0.3 + aSeed.y * uBox.y * 0.35 + sin(t * 0.7 + aSeed.w * 20.0) * 0.35;
    }
    p += uOrigin;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    float s = uSize * (0.6 + 0.8 * aSeed.w);
    if (uKind == 1) s *= 6.0; // rain sprites are tall streaks drawn inside a bigger square
    gl_PointSize = s * uPixelRatio * (420.0 / -mv.z);
    vRot = t * (aSeed.w - 0.5) * 2.5 + aSeed.x * 6.2831;
    vColor = aColor;
    vSeed = aSeed.w;
  }
`;

const fragmentShader = /* glsl */ `
  uniform int uKind;
  uniform float uOpacity;
  uniform float uTime;
  varying vec3 vColor;
  varying float vRot;
  varying float vSeed;

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float a = 0.0;
    vec3 col = vColor;
    if (uKind == 0) {            // snow: soft round flake
      a = smoothstep(0.5, 0.15, length(uv));
    } else if (uKind == 1) {     // rain: thin vertical streak
      a = smoothstep(0.035, 0.0, abs(uv.x)) * smoothstep(0.5, 0.2, abs(uv.y)) * 0.55;
    } else if (uKind == 2 || uKind == 3) { // leaves / petals: rotating ellipse
      float c = cos(vRot), s = sin(vRot);
      vec2 r = vec2(c * uv.x - s * uv.y, s * uv.x + c * uv.y);
      vec2 e = uKind == 2 ? vec2(0.46, 0.22) : vec2(0.32, 0.22);
      float d = length(r / e);
      a = smoothstep(1.0, 0.85, d);
      if (uKind == 2) col *= 0.85 + 0.25 * smoothstep(0.04, 0.0, abs(r.y)); // midrib
    } else if (uKind == 4) {     // pollen: tiny glow
      a = smoothstep(0.5, 0.0, length(uv)) * 0.7;
    } else {                     // fireflies: pulsing glow
      float pulse = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(uTime * 1.7 + vSeed * 40.0), 3.0);
      a = smoothstep(0.5, 0.0, length(uv)) * pulse;
    }
    a *= uOpacity;
    if (a < 0.01) discard;
    gl_FragColor = vec4(col, a);
  }
`;

type Props = {
  layer: ParticleLayer;
  /** Count multiplier from the quality tier. */
  factor: number;
  /** 0..1 cross-fade weight while the season changes. */
  opacityRef: React.RefObject<number>;
  windRef: React.RefObject<number>;
  frozen: boolean;
};

/** Weather happens outside the windows: the reading room itself stays dry. */
const ORIGIN = new THREE.Vector3(-10, 0, -20);
const BOX = new THREE.Vector3(20, 10, 13.2);

export function Particles({ layer, factor, opacityRef, windRef, frozen }: Props) {
  const count = Math.max(1, Math.round(layer.count * factor));
  const material = useRef<THREE.ShaderMaterial>(null);

  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const seeds = new Float32Array(count * 4);
    const colors = new Float32Array(count * 3);
    const palette = layer.colors.map((c) => new THREE.Color(c));
    // Deterministic pseudo-random so the layout is stable between renders.
    let x = 1234567 + count;
    const rnd = () => ((x = (x * 16807) % 2147483647) - 1) / 2147483646;
    for (let i = 0; i < count; i++) {
      seeds.set([rnd(), rnd(), Math.pow(rnd(), 0.6), rnd()], i * 4);
      const c = palette[i % palette.length];
      colors.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    g.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 4));
    g.setAttribute("aColor", new THREE.BufferAttribute(colors, 3));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 5, -14), 20);
    return g;
  }, [count, layer.colors]);

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uSpeed: { value: layer.speed },
      uDrift: { value: layer.drift },
      uSize: { value: layer.size },
      uWind: { value: 0 },
      uPixelRatio: { value: 1 },
      uKind: { value: KIND_INDEX[layer.kind] },
      uOpacity: { value: 1 },
      uOrigin: { value: ORIGIN },
      uBox: { value: BOX },
    }),
    [layer],
  );

  useFrame((state, delta) => {
    const m = material.current;
    if (!m) return;
    if (!frozen) m.uniforms.uTime.value += Math.min(delta, 0.1);
    m.uniforms.uOpacity.value = opacityRef.current ?? 1;
    m.uniforms.uWind.value = (windRef.current ?? 0) * 1.5;
    m.uniforms.uPixelRatio.value = state.gl.getPixelRatio();
  });

  const additive = layer.kind === "fireflies" || layer.kind === "pollen";

  return (
    <points geometry={geometry} frustumCulled={false}>
      <shaderMaterial
        ref={material}
        vertexShader={vertexShader}
        fragmentShader={fragmentShader}
        uniforms={uniforms}
        transparent
        depthWrite={false}
        blending={additive ? THREE.AdditiveBlending : THREE.NormalBlending}
      />
    </points>
  );
}

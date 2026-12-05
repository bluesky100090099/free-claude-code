"use client";

import { Html, OrbitControls, PerformanceMonitor, useCursor } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useRouter } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { calmVariant, QUALITY_FACTORS, SEASON_CONFIGS, type QualityTier, type SeasonConfig } from "@/domain/seasons/config";
import type { Season } from "@/domain/seasons/schedule";
import type { Transition } from "@/features/seasons/SeasonProvider";
import { makeCoverTexture } from "./coverTexture";
import { BlendedEnvironment } from "./environment";
import { Particles } from "./Particles";

export type FeaturedBook = {
  id: string;
  slug: string;
  title: string;
  authors: string[];
  coverColor: string;
  coverAccent: string;
  hasCoverImage: boolean;
};

export type SceneProps = {
  season: Season;
  transition: Transition;
  weather: boolean;
  animations: boolean;
  calm: boolean;
  quality: QualityTier;
  featured: FeaturedBook[];
  active: boolean;
  onQualityChange?: (q: QualityTier) => void;
};

/* ---------------------------------------------------------------- helpers */

function rng(seed: number) {
  let x = seed % 2147483647;
  if (x <= 0) x += 2147483646;
  return () => ((x = (x * 16807) % 2147483647) - 1) / 2147483646;
}

const WALNUT = "#3a291d";
const WALL = "#7a5f47";
const SPINE_COLORS = ["#6b2f2a", "#2f4a5c", "#3f5b3a", "#7a5a2a", "#4a3a5c", "#8a6a3f", "#2a3a2f", "#5c2f40", "#a3804c", "#1f2f3f", "#6f4a2a", "#e3d6b8"];

/* ---------------------------------------------------------------- environment driver */

function useEnvironment({ season, transition, calm }: Pick<SceneProps, "season" | "transition" | "calm">) {
  const env = useMemo(() => new BlendedEnvironment(), []);
  const cfg = (s: Season) => (calm ? calmVariant(SEASON_CONFIGS[s]) : SEASON_CONFIGS[s]);
  const to = cfg(season);
  const from = transition ? cfg(transition.from) : to;
  // Initialise synchronously so the first frame is already correct.
  if (!transition) env.update(to, to, 1, calm);

  useFrame(() => {
    if (!transition) {
      env.update(to, to, 1, calm);
      return;
    }
    const t = Math.min(1, (performance.now() - transition.startedAt) / transition.durationMs);
    env.update(from, to, t, calm);
  });
  return { env, from, to };
}

/* ---------------------------------------------------------------- exterior */

const skyVertex = /* glsl */ `
  varying vec3 vWorld;
  void main() {
    vWorld = normalize((modelMatrix * vec4(position, 1.0)).xyz);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const skyFragment = /* glsl */ `
  uniform vec3 uTop;
  uniform vec3 uBottom;
  uniform float uFlash;
  uniform float uExposure;
  varying vec3 vWorld;
  void main() {
    float h = smoothstep(-0.05, 0.55, vWorld.y);
    vec3 col = mix(uBottom, uTop, h) * uExposure;
    col += vec3(0.75, 0.8, 1.0) * uFlash * (0.4 + 0.6 * h);
    gl_FragColor = vec4(col, 1.0);
  }
`;

function Sky({ env }: { env: BlendedEnvironment }) {
  const mat = useRef<THREE.ShaderMaterial>(null);
  const uniforms = useMemo(
    () => ({ uTop: { value: new THREE.Color() }, uBottom: { value: new THREE.Color() }, uFlash: { value: 0 }, uExposure: { value: 1 } }),
    [],
  );
  useFrame(() => {
    if (!mat.current) return;
    uniforms.uTop.value.copy(env.skyTop);
    uniforms.uBottom.value.copy(env.skyBottom);
    uniforms.uFlash.value = env.flash;
    uniforms.uExposure.value = 0.55 + 0.45 * env.exterior;
  });
  return (
    <mesh>
      <sphereGeometry args={[90, 32, 16]} />
      <shaderMaterial ref={mat} side={THREE.BackSide} depthWrite={false} fog={false} uniforms={uniforms} vertexShader={skyVertex} fragmentShader={skyFragment} />
    </mesh>
  );
}

function Lightning({ env, config, enabled }: { env: BlendedEnvironment; config: SeasonConfig; enabled: boolean }) {
  const next = useRef(0);
  const start = useRef(-10);
  const light = useRef<THREE.DirectionalLight>(null);
  useFrame(({ clock }) => {
    const now = clock.elapsedTime;
    const l = config.weather.lightning;
    if (!enabled || !l) {
      env.flash = 0;
      if (light.current) light.current.intensity = 0;
      return;
    }
    if (next.current === 0) next.current = now + l.minIntervalSec * 0.5;
    if (now >= next.current) {
      start.current = now;
      next.current = now + l.minIntervalSec + Math.random() * (l.maxIntervalSec - l.minIntervalSec);
      window.dispatchEvent(new CustomEvent("ll:lightning"));
    }
    // One soft pulse: quick rise, slow decay. Dim and exterior-only (photosensitivity-safe).
    const dt = now - start.current;
    const envelope = dt < 0 ? 0 : dt < 0.08 ? dt / 0.08 : Math.exp(-(dt - 0.08) * 4);
    env.flash = l.peak * envelope * env.t;
    if (light.current) light.current.intensity = env.flash * 1.2;
  });
  return <directionalLight ref={light} position={[0, 10, -30]} color="#cfdcff" intensity={0} />;
}

function Ground({ env }: { env: BlendedEnvironment }) {
  const mat = useRef<THREE.MeshLambertMaterial>(null);
  useFrame(() => mat.current?.color.copy(env.ground));
  return (
    <mesh rotation-x={-Math.PI / 2} position={[0, -0.02, -40]}>
      <planeGeometry args={[160, 68]} />
      <meshLambertMaterial ref={mat} />
    </mesh>
  );
}

function Trees({ env, animate }: { env: BlendedEnvironment; animate: boolean }) {
  const crowns = useRef<THREE.InstancedMesh>(null);
  const trunks = useRef<THREE.InstancedMesh>(null);
  const trees = useMemo(() => {
    const r = rng(42);
    return Array.from({ length: 34 }, (_, i) => {
      const side = i % 2 === 0 ? -1 : 1;
      return {
        x: side * (1.5 + r() * 16) * (r() > 0.85 ? 0.3 : 1),
        z: -14 - r() * 28,
        s: 1.4 + r() * 1.8,
        phase: r() * Math.PI * 2,
        tone: Math.floor(r() * 4),
      };
    });
  }, []);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const lastColorT = useRef(-1);

  useFrame(({ clock }) => {
    const c = crowns.current;
    const tr = trunks.current;
    if (!c || !tr) return;
    const time = animate ? clock.elapsedTime : 0;
    trees.forEach((t, i) => {
      const sway = Math.sin(time * 0.9 + t.phase) * 0.04 * env.wind;
      dummy.position.set(t.x, t.s * 1.1, t.z);
      dummy.rotation.set(sway, 0, sway * 0.6);
      dummy.scale.setScalar(t.s);
      dummy.updateMatrix();
      c.setMatrixAt(i, dummy.matrix);
      dummy.position.set(t.x, t.s * 0.45, t.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(t.s * 0.35, t.s * 0.9, t.s * 0.35);
      dummy.updateMatrix();
      tr.setMatrixAt(i, dummy.matrix);
    });
    c.instanceMatrix.needsUpdate = true;
    tr.instanceMatrix.needsUpdate = true;
    // Colours only change during a season transition.
    if (lastColorT.current !== env.t || !c.instanceColor) {
      trees.forEach((t, i) => c.setColorAt(i, env.foliage[t.tone]));
      if (c.instanceColor) c.instanceColor.needsUpdate = true;
      lastColorT.current = env.t;
    }
  });

  return (
    <group>
      <instancedMesh ref={trunks} args={[undefined, undefined, trees.length]} frustumCulled={false}>
        <cylinderGeometry args={[0.18, 0.26, 1, 6]} />
        <meshLambertMaterial color="#4a3526" />
      </instancedMesh>
      <instancedMesh ref={crowns} args={[undefined, undefined, trees.length]} frustumCulled={false}>
        <icosahedronGeometry args={[0.95, 1]} />
        <meshLambertMaterial flatShading />
      </instancedMesh>
    </group>
  );
}

function Flowers({ env, colors }: { env: BlendedEnvironment; colors: readonly string[] }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const flowers = useMemo(() => {
    const r = rng(7);
    return Array.from({ length: 140 }, () => ({ x: -9 + r() * 18, z: -7.2 - r() * 4.5, s: 0.06 + r() * 0.06, c: Math.floor(r() * 16) }));
  }, []);
  const palette = useMemo(() => (colors.length ? colors : ["#ffffff"]).map((c) => new THREE.Color(c)), [colors]);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  useFrame(() => {
    const m = ref.current;
    if (!m) return;
    m.visible = env.flowers > 0.01;
    if (!m.visible) return;
    flowers.forEach((f, i) => {
      dummy.position.set(f.x, f.s * 1.5 * env.flowers, f.z);
      dummy.scale.setScalar(f.s * env.flowers);
      dummy.updateMatrix();
      m.setMatrixAt(i, dummy.matrix);
      m.setColorAt(i, palette[f.c % palette.length]);
    });
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  });
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, flowers.length]} frustumCulled={false}>
      <sphereGeometry args={[1, 6, 4]} />
      <meshLambertMaterial />
    </instancedMesh>
  );
}

const streamFragment = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  varying vec2 vUv;
  void main() {
    float ripple = sin(vUv.x * 60.0 - uTime * 2.0 + sin(vUv.y * 9.0 + uTime) * 2.0);
    float edge = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.75, vUv.y);
    vec3 col = mix(vec3(0.33, 0.55, 0.62), vec3(0.75, 0.88, 0.92), 0.5 + 0.5 * ripple * 0.35);
    gl_FragColor = vec4(col, edge * uOpacity * 0.9);
  }
`;
const uvVertex = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;

function Stream({ env, animate }: { env: BlendedEnvironment; animate: boolean }) {
  const uniforms = useMemo(() => ({ uTime: { value: 0 }, uOpacity: { value: 0 } }), []);
  const mesh = useRef<THREE.Mesh>(null);
  useFrame((_, dt) => {
    if (animate) uniforms.uTime.value += Math.min(dt, 0.1);
    uniforms.uOpacity.value = env.stream;
    if (mesh.current) mesh.current.visible = env.stream > 0.01;
  });
  return (
    <mesh ref={mesh} rotation-x={-Math.PI / 2} rotation-z={0.12} position={[0, 0.01, -13]}>
      <planeGeometry args={[40, 1.6, 1, 1]} />
      <shaderMaterial transparent depthWrite={false} uniforms={uniforms} vertexShader={uvVertex} fragmentShader={streamFragment} />
    </mesh>
  );
}

function Butterflies({ env, animate }: { env: BlendedEnvironment; animate: boolean }) {
  const group = useRef<THREE.Group>(null);
  const items = useMemo(() => {
    const r = rng(99);
    return Array.from({ length: 6 }, (_, i) => ({ phase: r() * 10, cx: -6 + i * 2.4, color: ["#f2c14e", "#ffffff", "#e98a4f", "#b9d7f2"][i % 4] }));
  }, []);
  useFrame(({ clock }) => {
    const g = group.current;
    if (!g) return;
    const t = animate ? clock.elapsedTime : 0;
    g.children.forEach((b, i) => {
      const it = items[i];
      b.visible = i < Math.round(env.butterflies);
      if (!b.visible) return;
      const tt = t * 0.5 + it.phase;
      b.position.set(it.cx + Math.sin(tt) * 1.3, 0.9 + Math.sin(tt * 2.3) * 0.35, -8 + Math.cos(tt * 0.7) * 1.2);
      b.rotation.y = Math.atan2(Math.cos(tt), -Math.sin(tt * 0.7));
      const flap = Math.sin(t * 14 + it.phase) * 0.9;
      (b.children[0] as THREE.Object3D).rotation.z = flap;
      (b.children[1] as THREE.Object3D).rotation.z = -flap;
    });
  });
  return (
    <group ref={group}>
      {items.map((it, i) => (
        <group key={i}>
          <mesh position={[0, 0, 0]}>
            <planeGeometry args={[0.16, 0.12]} />
            <meshBasicMaterial color={it.color} side={THREE.DoubleSide} />
          </mesh>
          <mesh position={[0, 0, 0]}>
            <planeGeometry args={[0.16, 0.12]} />
            <meshBasicMaterial color={it.color} side={THREE.DoubleSide} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

function Birds({ env, animate }: { env: BlendedEnvironment; animate: boolean }) {
  const group = useRef<THREE.Group>(null);
  const birds = useMemo(() => Array.from({ length: 4 }, (_, i) => ({ offset: i * 7.3, y: 7 + i * 0.6, z: -26 - i * 3, speed: 2.2 + i * 0.3 })), []);
  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute([-0.35, 0.12, 0, 0, 0, 0, 0, 0, 0, 0.35, 0.12, 0], 3));
    return g;
  }, []);
  useFrame(({ clock }) => {
    const g = group.current;
    if (!g) return;
    const t = animate ? clock.elapsedTime : 0;
    g.children.forEach((b, i) => {
      const bird = birds[i];
      b.visible = i < Math.round(env.birds);
      const x = ((t * bird.speed + bird.offset * 5) % 70) - 35;
      b.position.set(x, bird.y + Math.sin(t + i) * 0.3, bird.z);
      b.scale.y = 1 + Math.sin(t * 8 + i) * 0.6;
    });
  });
  return (
    <group ref={group}>
      {birds.map((_, i) => (
        <lineSegments key={i} geometry={geometry}>
          <lineBasicMaterial color="#2b2b2b" />
        </lineSegments>
      ))}
    </group>
  );
}

/* ---------------------------------------------------------------- room */

function BackWall() {
  const geometry = useMemo(() => {
    const shape = new THREE.Shape();
    shape.moveTo(-8, 0);
    shape.lineTo(8, 0);
    shape.lineTo(8, 7.5);
    shape.lineTo(-8, 7.5);
    shape.lineTo(-8, 0);
    for (const cx of [-4.3, 0, 4.3]) {
      const hole = new THREE.Path();
      const w = 1.15;
      hole.moveTo(cx - w, 0.9);
      hole.lineTo(cx + w, 0.9);
      hole.lineTo(cx + w, 4.4);
      hole.absarc(cx, 4.4, w, 0, Math.PI, false);
      hole.lineTo(cx - w, 0.9);
      shape.holes.push(hole);
    }
    return new THREE.ExtrudeGeometry(shape, { depth: 0.5, bevelEnabled: false, curveSegments: 18 });
  }, []);
  return (
    <group position={[0, 0, -6.5]}>
      <mesh geometry={geometry}>
        <meshStandardMaterial color={WALL} roughness={0.95} />
      </mesh>
      {[-4.3, 0, 4.3].map((cx) => (
        <group key={cx} position={[cx, 0, 0.25]}>
          {/* mullion + transoms */}
          <mesh position={[0, 3.05, 0]}>
            <boxGeometry args={[0.06, 4.3, 0.06]} />
            <meshStandardMaterial color={WALNUT} />
          </mesh>
          {[2.0, 3.2, 4.4].map((y) => (
            <mesh key={y} position={[0, y, 0]}>
              <boxGeometry args={[2.3, 0.05, 0.06]} />
              <meshStandardMaterial color={WALNUT} />
            </mesh>
          ))}
          {/* window seat */}
          <mesh position={[0, 0.55, 0.55]}>
            <boxGeometry args={[2.5, 0.7, 0.7]} />
            <meshStandardMaterial color={WALNUT} roughness={0.8} />
          </mesh>
          <mesh position={[0, 0.95, 0.55]}>
            <boxGeometry args={[2.3, 0.12, 0.6]} />
            <meshStandardMaterial color="#7a3e32" roughness={1} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

function Shelves({ quality }: { quality: QualityTier }) {
  const boards = useRef<THREE.InstancedMesh>(null);
  const books = useRef<THREE.InstancedMesh>(null);
  const rows = [0.12, 0.98, 1.84, 2.7, 3.56, 4.42];
  const zStart = -5.7;
  const zEnd = 5.2;

  const layout = useMemo(() => {
    const r = rng(2026);
    const boardMats: THREE.Matrix4[] = [];
    const bookMats: THREE.Matrix4[] = [];
    const bookColors: THREE.Color[] = [];
    const dummy = new THREE.Object3D();
    const maxRows = quality === "low" ? 4 : rows.length;
    for (const side of [-1, 1]) {
      const x = side * 7.6;
      // back panel + uprights + shelves
      for (const y of [...rows, 5.3]) {
        dummy.position.set(x, y - 0.03, (zStart + zEnd) / 2);
        dummy.scale.set(0.55, 0.06, zEnd - zStart);
        dummy.updateMatrix();
        boardMats.push(dummy.matrix.clone());
      }
      for (let z = zStart; z <= zEnd + 0.01; z += (zEnd - zStart) / 6) {
        dummy.position.set(x, 2.68, z);
        dummy.scale.set(0.55, 5.36, 0.07);
        dummy.updateMatrix();
        boardMats.push(dummy.matrix.clone());
      }
      rows.slice(0, maxRows).forEach((y, ri) => {
        let z = zStart + 0.06;
        while (z < zEnd - 0.1) {
          const w = 0.035 + r() * 0.06;
          const h = 0.5 + r() * 0.28;
          if (r() < 0.04) {
            z += 0.15 + r() * 0.25; // occasional gap
            continue;
          }
          const lean = r() < 0.05 ? (r() - 0.5) * 0.35 : 0;
          dummy.position.set(x - side * 0.04, y + h / 2, z + w / 2);
          dummy.rotation.set(lean, 0, 0);
          dummy.scale.set(0.38 + r() * 0.08, h, w);
          dummy.updateMatrix();
          bookMats.push(dummy.matrix.clone());
          bookColors.push(new THREE.Color(SPINE_COLORS[Math.floor(r() * SPINE_COLORS.length)]).multiplyScalar(0.75 + r() * 0.35 + ri * 0.01));
          dummy.rotation.set(0, 0, 0);
          z += w + 0.004;
        }
      });
    }
    return { boardMats, bookMats, bookColors };
  }, [quality]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    layout.boardMats.forEach((m, i) => boards.current?.setMatrixAt(i, m));
    layout.bookMats.forEach((m, i) => {
      books.current?.setMatrixAt(i, m);
      books.current?.setColorAt(i, layout.bookColors[i]);
    });
    if (boards.current) boards.current.instanceMatrix.needsUpdate = true;
    if (books.current) {
      books.current.instanceMatrix.needsUpdate = true;
      if (books.current.instanceColor) books.current.instanceColor.needsUpdate = true;
    }
  }, [layout]);

  return (
    <group>
      <instancedMesh key={`b${layout.boardMats.length}`} ref={boards} args={[undefined, undefined, layout.boardMats.length]}>
        <boxGeometry />
        <meshStandardMaterial color={WALNUT} roughness={0.75} />
      </instancedMesh>
      <instancedMesh key={`k${layout.bookMats.length}`} ref={books} args={[undefined, undefined, layout.bookMats.length]}>
        <boxGeometry />
        <meshStandardMaterial roughness={0.85} />
      </instancedMesh>
    </group>
  );
}

function RoomShell() {
  return (
    <group>
      {/* floor */}
      <mesh rotation-x={-Math.PI / 2} position={[0, 0, 1.25]}>
        <planeGeometry args={[16, 15.5]} />
        <meshStandardMaterial color="#5a3d27" roughness={0.6} />
      </mesh>
      {/* rug */}
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.01, 0.8]}>
        <circleGeometry args={[2.6, 48]} />
        <meshStandardMaterial color="#6e2f2a" roughness={1} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.012, 0.8]}>
        <ringGeometry args={[2.2, 2.32, 48]} />
        <meshStandardMaterial color="#c89448" roughness={1} />
      </mesh>
      {/* side walls */}
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * 8, 3.75, 1.25]}>
          <boxGeometry args={[0.2, 7.5, 15.5]} />
          <meshStandardMaterial color={WALL} roughness={1} />
        </mesh>
      ))}
      {/* ceiling + beams */}
      <mesh position={[0, 7.5, 1.25]}>
        <boxGeometry args={[16, 0.2, 15.5]} />
        <meshStandardMaterial color="#2a1f17" roughness={1} />
      </mesh>
      {[-4, -1, 2, 5].map((z) => (
        <mesh key={z} position={[0, 7.2, z]}>
          <boxGeometry args={[16, 0.35, 0.3]} />
          <meshStandardMaterial color={WALNUT} roughness={0.9} />
        </mesh>
      ))}
    </group>
  );
}

function Lamps({ env, quality }: { env: BlendedEnvironment; quality: QualityTier }) {
  const lights = useRef<(THREE.PointLight | null)[]>([]);
  const shades = useRef<(THREE.MeshStandardMaterial | null)[]>([]);
  const positions: [number, number, number][] = [
    [-3.2, 5.6, 0.5],
    [3.2, 5.6, 0.5],
    [0.9, 1.35, 0.6],
  ];
  useFrame(() => {
    lights.current.forEach((l) => {
      if (!l) return;
      l.color.copy(env.lampColor);
      l.intensity = 2 + env.lampIntensity * 7;
    });
    shades.current.forEach((m) => {
      if (!m) return;
      m.emissive.copy(env.lampColor);
      m.emissiveIntensity = 0.6 + env.lampIntensity * 0.6;
    });
  });
  return (
    <group>
      {positions.map((p, i) => (
        <group key={i} position={p}>
          {i < 2 ? (
            <mesh position={[0, 0.9, 0]}>
              <cylinderGeometry args={[0.01, 0.01, 1.8]} />
              <meshBasicMaterial color="#1a1410" />
            </mesh>
          ) : null}
          <mesh>
            <sphereGeometry args={[i < 2 ? 0.22 : 0.13, 16, 12]} />
            <meshStandardMaterial ref={(m) => void (shades.current[i] = m)} color="#fff2d8" />
          </mesh>
          {quality !== "low" || i === 2 ? (
            <pointLight ref={(l) => void (lights.current[i] = l)} distance={i < 2 ? 9 : 4.5} decay={1.6} />
          ) : null}
        </group>
      ))}
    </group>
  );
}

function Daylight({ env }: { env: BlendedEnvironment }) {
  const amb = useRef<THREE.AmbientLight>(null);
  const sun = useRef<THREE.DirectionalLight>(null);
  const hemi = useRef<THREE.HemisphereLight>(null);
  const { scene } = useThree();
  useEffect(() => {
    scene.fog = new THREE.Fog("#000000", 14, 60);
    return () => {
      scene.fog = null;
    };
  }, [scene]);
  useFrame(() => {
    if (amb.current) {
      amb.current.color.copy(env.ambientColor);
      amb.current.intensity = env.ambientIntensity * 1.6;
    }
    if (sun.current) {
      sun.current.color.copy(env.sunColor);
      sun.current.intensity = env.sunIntensity * 1.6;
      sun.current.position.copy(env.sunPosition);
    }
    if (hemi.current) {
      hemi.current.color.copy(env.skyBottom);
      hemi.current.intensity = 0.55 + env.exterior * 0.45;
    }
    if (scene.fog instanceof THREE.Fog) scene.fog.color.copy(env.fog);
  });
  return (
    <>
      <ambientLight ref={amb} />
      <hemisphereLight ref={hemi} groundColor="#3a2a1e" />
      <directionalLight ref={sun} />
    </>
  );
}

/* ---------------------------------------------------------------- featured books */

function FeaturedBookMesh({ book, position, rotationY }: { book: FeaturedBook; position: [number, number, number]; rotationY: number }) {
  const router = useRouter();
  const [hovered, setHovered] = useState(false);
  useCursor(hovered);
  const group = useRef<THREE.Group>(null);
  const [cover, setCover] = useState<THREE.Texture | null>(null);

  useEffect(() => {
    let disposed = false;
    let tex: THREE.Texture | null = null;
    makeCoverTexture(book).then((t) => {
      if (disposed) return t.dispose();
      tex = t;
      setCover(t);
    });
    return () => {
      disposed = true;
      tex?.dispose();
    };
  }, [book]);

  const materials = useMemo(() => {
    const spine = new THREE.MeshStandardMaterial({ color: book.coverColor, roughness: 0.7 });
    const pages = new THREE.MeshStandardMaterial({ color: "#efe6d2", roughness: 0.95 });
    const front = new THREE.MeshStandardMaterial({
      map: cover,
      color: cover ? "#ffffff" : book.coverColor,
      roughness: 0.6,
      // A little self-illumination keeps covers legible in the darker seasons.
      emissive: cover ? new THREE.Color("#ffffff") : new THREE.Color("#000000"),
      emissiveMap: cover,
      emissiveIntensity: 0.35,
    });
    // box faces: +x, -x, +y, -y, +z (front), -z (back)
    return [pages, spine, pages, pages, front, spine];
  }, [cover, book.coverColor]);

  useEffect(() => () => materials.forEach((m) => m.dispose()), [materials]);

  useFrame((_, dt) => {
    const g = group.current;
    if (!g) return;
    const targetY = position[1] + (hovered ? 0.08 : 0);
    g.position.y += (targetY - g.position.y) * Math.min(1, dt * 10);
  });

  return (
    <group ref={group} position={position} rotation-y={rotationY}>
      <mesh
        material={materials}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHovered(true);
        }}
        onPointerOut={() => setHovered(false)}
        onClick={(e) => {
          e.stopPropagation();
          router.push(`/books/${book.slug}`);
        }}
      >
        <boxGeometry args={[0.48, 0.72, 0.08]} />
      </mesh>
      {hovered ? (
        <Html position={[0, 0.48, 0]} center distanceFactor={6} zIndexRange={[20, 0]}>
          <div className="pointer-events-none whitespace-nowrap rounded-md bg-walnut/90 px-3 py-1.5 text-center text-sm text-paper shadow-lg">
            <span className="font-display text-base">{book.title}</span>
          </div>
        </Html>
      ) : null}
    </group>
  );
}

function ReadingTable({ featured }: { featured: FeaturedBook[] }) {
  const books = featured.slice(0, 5);
  return (
    <group position={[0, 0, 0.6]}>
      <mesh position={[0, 0.74, 0]}>
        <boxGeometry args={[3.4, 0.08, 1.2]} />
        <meshStandardMaterial color="#4a3020" roughness={0.45} metalness={0.05} />
      </mesh>
      {[
        [-1.55, -0.5],
        [1.55, -0.5],
        [-1.55, 0.5],
        [1.55, 0.5],
      ].map(([x, z]) => (
        <mesh key={`${x}${z}`} position={[x, 0.37, z]}>
          <boxGeometry args={[0.1, 0.74, 0.1]} />
          <meshStandardMaterial color={WALNUT} />
        </mesh>
      ))}
      {/* small book stands */}
      {books.map((b, i) => {
        const x = (i - (books.length - 1) / 2) * 0.64;
        return <FeaturedBookMesh key={b.id} book={b} position={[x, 1.15, 0.1]} rotationY={-x * 0.12} />;
      })}
      {/* lamp base for the desk lamp light */}
      <mesh position={[0.9, 0.85, 0]}>
        <cylinderGeometry args={[0.02, 0.09, 0.5, 10]} />
        <meshStandardMaterial color="#8a6a3f" metalness={0.6} roughness={0.35} />
      </mesh>
    </group>
  );
}

/* ---------------------------------------------------------------- composition */

function World(props: SceneProps) {
  const { env, from, to } = useEnvironment(props);
  const animate = props.animations;
  const factor = QUALITY_FACTORS[props.quality];
  const fadeIn = useRef(1);
  const fadeOut = useRef(0);
  const wind = useRef(0);
  useFrame(() => {
    fadeIn.current = env.t;
    fadeOut.current = 1 - env.t;
    wind.current = env.wind;
  });
  const showWeather = props.weather && !props.calm;

  return (
    <>
      <Daylight env={env} />
      <Sky env={env} />
      <Lightning env={env} config={to} enabled={showWeather && animate} />
      <Ground env={env} />
      <Trees env={env} animate={animate} />
      <Flowers env={env} colors={to.palette.flowers.length ? to.palette.flowers : from.palette.flowers} />
      <Stream env={env} animate={animate} />
      {animate ? <Butterflies env={env} animate={animate} /> : null}
      {animate ? <Birds env={env} animate={animate} /> : null}
      {showWeather
        ? to.weather.particles.map((l) => (
            <Particles key={`to-${to.id}-${l.kind}`} layer={l} factor={factor} opacityRef={fadeIn} windRef={wind} frozen={!animate} />
          ))
        : null}
      {showWeather && props.transition && from.id !== to.id
        ? from.weather.particles.map((l) => (
            <Particles key={`from-${from.id}-${l.kind}`} layer={l} factor={factor} opacityRef={fadeOut} windRef={wind} frozen={!animate} />
          ))
        : null}
      <RoomShell />
      <BackWall />
      <Shelves quality={props.quality} />
      <Lamps env={env} quality={props.quality} />
      <ReadingTable featured={props.featured} />
    </>
  );
}

const ORDER: QualityTier[] = ["high", "medium", "low"];

export default function LibraryScene(props: SceneProps) {
  const dpr: [number, number] = props.quality === "high" ? [1, 1.75] : props.quality === "medium" ? [1, 1.25] : [0.75, 1];
  return (
    <Canvas
      dpr={dpr}
      frameloop={props.active ? "always" : "never"}
      gl={{ antialias: props.quality !== "low", powerPreference: "high-performance", alpha: false }}
      camera={{ position: [0, 1.85, 5.4], fov: 50, near: 0.1, far: 200 }}
      onCreated={({ gl }) => {
        gl.toneMapping = THREE.ACESFilmicToneMapping;
        gl.toneMappingExposure = 1.3;
      }}
      aria-hidden
    >
      <PerformanceMonitor
        onDecline={() => {
          const i = ORDER.indexOf(props.quality);
          if (i < ORDER.length - 1) props.onQualityChange?.(ORDER[i + 1]);
        }}
      />
      <Suspense fallback={null}>
        <World {...props} />
      </Suspense>
      <OrbitControls
        target={[0, 1.55, -1.2]}
        enablePan={false}
        enableZoom={false}
        enableDamping
        dampingFactor={0.08}
        rotateSpeed={0.35}
        minAzimuthAngle={-0.6}
        maxAzimuthAngle={0.6}
        minPolarAngle={1.2}
        maxPolarAngle={1.72}
      />
    </Canvas>
  );
}

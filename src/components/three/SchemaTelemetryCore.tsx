"use client";

import { useEffect, useMemo, useRef } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import * as THREE from "three";

interface SchemaTelemetryCoreProps {
  reducedMotion: boolean;
  intensity?: number;
}

interface NodeSpec {
  position: [number, number, number];
  color: string;
  size: number;
}

const ROYAL = "#2563EB";
const ROYAL_SOFT = "#3B82F6";
const CYAN = "#00F0FF";
const SILVER = "#CBD5E1";

function SchemaGraph({ pointer, scroll }: { pointer: React.MutableRefObject<{ x: number; y: number }>; scroll: React.MutableRefObject<number> }) {
  const groupRef = useRef<THREE.Group>(null);

  const nodes = useMemo<NodeSpec[]>(() => {
    const specs: NodeSpec[] = [];
    const rings = 3;
    let seed = 7;
    const rand = () => {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    };
    for (let ring = 0; ring < rings; ring++) {
      const count = 6 + ring * 4;
      const radius = 2.2 + ring * 1.6;
      for (let i = 0; i < count; i++) {
        const angle = (i / count) * Math.PI * 2 + ring * 0.5;
        const y = (rand() - 0.5) * 1.6;
        specs.push({
          position: [Math.cos(angle) * radius, y, Math.sin(angle) * radius],
          color: ring === 1 ? CYAN : ring === 0 ? ROYAL_SOFT : ROYAL,
          size: ring === 0 ? 0.16 : 0.11
        });
      }
    }
    return specs;
  }, []);

  const lines = useMemo(() => {
    const geometry = new THREE.BufferGeometry();
    const points: number[] = [];
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i].position;
      const b = nodes[(i * 7 + 3) % nodes.length].position;
      points.push(a[0], a[1], a[2], b[0], b[1], b[2]);
    }
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
    return geometry;
  }, [nodes]);

  useFrame((state) => {
    if (!groupRef.current) return;
    const t = state.clock.elapsedTime;
    groupRef.current.rotation.y = t * 0.08 + pointer.current.x * 0.35;
    groupRef.current.rotation.x = Math.sin(t * 0.12) * 0.08 - pointer.current.y * 0.22;
    const s = 1 + scroll.current * 0.25;
    groupRef.current.scale.setScalar(s);
  });

  return (
    <group ref={groupRef}>
      {nodes.map((node, i) => (
        <mesh key={i} position={node.position}>
          <sphereGeometry args={[node.size, 16, 16]} />
          <meshStandardMaterial color={node.color} emissive={node.color} emissiveIntensity={node.color === CYAN ? 2.2 : 1.1} />
        </mesh>
      ))}
      <lineSegments geometry={lines}>
        <lineBasicMaterial color={ROYAL} transparent opacity={0.28} />
      </lineSegments>
      <ShieldRings />
      <PulseBeams nodes={nodes} />
    </group>
  );
}

function ShieldRings() {
  const ref = useRef<THREE.Group>(null);
  useFrame((state) => {
    if (!ref.current) return;
    ref.current.rotation.z = state.clock.elapsedTime * 0.05;
    ref.current.rotation.x = Math.PI / 2.4 + Math.sin(state.clock.elapsedTime * 0.1) * 0.06;
  });
  return (
    <group ref={ref}>
      {[2.6, 3.6, 4.6].map((r, i) => (
        <mesh key={r}>
          <torusGeometry args={[r, 0.012, 8, 128]} />
          <meshBasicMaterial color={i === 1 ? CYAN : SILVER} transparent opacity={i === 1 ? 0.5 : 0.3} />
        </mesh>
      ))}
    </group>
  );
}

function PulseBeams({ nodes }: { nodes: NodeSpec[] }) {
  const ref = useRef<THREE.LineSegments>(null);
  const geometry = useMemo(() => {
    const points: number[] = [];
    for (let i = 0; i < 8; i++) {
      const node = nodes[i % nodes.length];
      points.push(0, 0, 0, node.position[0], node.position[1], node.position[2]);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
    return geo;
  }, [nodes]);

  useFrame((state) => {
    if (!ref.current) return;
    const material = ref.current.material as THREE.LineBasicMaterial;
    material.opacity = 0.25 + 0.55 * Math.abs(Math.sin(state.clock.elapsedTime * 1.4));
  });

  return (
    <lineSegments ref={ref} geometry={geometry}>
      <lineBasicMaterial color={CYAN} transparent opacity={0.4} />
    </lineSegments>
  );
}

export default function SchemaTelemetryCore({ reducedMotion, intensity = 1 }: SchemaTelemetryCoreProps) {
  const pointer = useRef({ x: 0, y: 0 });
  const scroll = useRef(0);

  useEffect(() => {
    const onScroll = () => {
      scroll.current = Math.min(window.scrollY / (document.body.scrollHeight || 1), 1) * intensity;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [intensity]);

  if (reducedMotion) {
    return <StaticTelemetryFallback />;
  }

  return (
    <div
      className="absolute inset-0"
      onPointerMove={(e) => {
        pointer.current.x = (e.clientX / window.innerWidth) * 2 - 1;
        pointer.current.y = (e.clientY / window.innerHeight) * 2 - 1;
      }}
    >
      <Canvas camera={{ position: [0, 1.2, 9], fov: 50 }} dpr={[1, 1.5]} gl={{ antialias: true, alpha: true }}>
        <ambientLight intensity={0.35} />
        <pointLight position={[6, 6, 6]} intensity={40} color={ROYAL_SOFT} />
        <pointLight position={[-6, -3, -4]} intensity={25} color={CYAN} />
        <SchemaGraph pointer={pointer} scroll={scroll} />
        <fog attach="fog" args={["#000000", 9, 18]} />
      </Canvas>
    </div>
  );
}

export function StaticTelemetryFallback() {
  const rows = [
    { table: "public.projects", rls: "owner_all", index: "user_id_idx" },
    { table: "public.documents", rls: "org_scoped", index: "org_id_idx" },
    { table: "public.profiles", rls: "owner_all", index: "id_pkey" },
    { table: "public.event_logs", rls: "owner_select", index: "user_id_idx" },
    { table: "public.embeddings", rls: "owner_all", index: "hnsw vector_cosine" },
    { table: "public.org_memberships", rls: "owner_all", index: "user_id_idx" }
  ];
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
      <div className="w-full max-w-md rounded-xl border border-[#1E293B] bg-[#060911]/85 p-5 backdrop-blur">
        <div className="mb-3 flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-widest text-[#94A3B8]">RLS Telemetry Core</span>
          <span className="badge-cyan">STATIC MODE</span>
        </div>
        <div className="space-y-1.5">
          {rows.map((row, i) => (
            <div key={row.table} className="flex items-center justify-between rounded-md border border-[#1E293B] bg-black/40 px-3 py-1.5 text-xs" style={{ animationDelay: `${i * 0.2}s` }}>
              <span className="mono text-[#CBD5E1]">{row.table}</span>
              <span className="flex items-center gap-2">
                <span className="mono text-[#94A3B8]">{row.rls}</span>
                <span className="text-[#00F0FF]">●</span>
                <span className="mono text-[#00F0FF]">{row.index}</span>
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

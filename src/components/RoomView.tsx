import { useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import type { Opening, Room, Wall } from "../engine/optimizer";
import { MM } from "../three/coords";

const WALL_H = 2.4; // 壁の高さ (m)
const THICK = 0.08; // 壁の厚み (m)
const DOOR_TOP = 2.05; // ドアの上端

// 壁の外向き法線 (three座標の水平成分)。カメラがその壁の側にあると
// 壁が視界を遮るため、カメラ側の壁を自動で薄くする。
const WALL_NORMAL: Record<Wall, [number, number]> = {
  north: [0, 1], // +Z
  south: [0, -1], // -Z
  west: [1, 0], // +X
  east: [-1, 0], // -X
};

type SegKind = "wall" | "glass";
interface Seg {
  from: number; // 沿壁座標 (mm)
  to: number;
  y0: number; // m
  y1: number;
  kind: SegKind;
}

// 1つの壁について、開口部を避けた壁セグメントと窓ガラスを生成する
function wallSegments(lengthMm: number, openings: Opening[]): Seg[] {
  const segs: Seg[] = [];
  const sorted = [...openings].sort((a, b) => a.offset - b.offset);
  let cursor = 0;
  const fullWall = (from: number, to: number) => {
    if (to > from) segs.push({ from, to, y0: 0, y1: WALL_H, kind: "wall" });
  };
  for (const o of sorted) {
    fullWall(cursor, o.offset);
    const end = o.offset + o.width;
    if (o.type === "window") {
      // 窓の下端 (sill) と高さ (height) でガラス範囲が決まる。下端0で掃き出し窓。
      const sill = Math.min(WALL_H, Math.max(0, (o.sill ?? 900) / 1000));
      const top = Math.min(WALL_H, sill + Math.max(0, (o.height ?? 1200) / 1000));
      if (sill > 0) segs.push({ from: o.offset, to: end, y0: 0, y1: sill, kind: "wall" });
      if (top > sill) segs.push({ from: o.offset, to: end, y0: sill, y1: top, kind: "glass" });
      if (top < WALL_H) segs.push({ from: o.offset, to: end, y0: top, y1: WALL_H, kind: "wall" });
    } else {
      // ドア: 下は開口として空け、上部だけ壁
      segs.push({ from: o.offset, to: end, y0: DOOR_TOP, y1: WALL_H, kind: "wall" });
    }
    cursor = end;
  }
  fullWall(cursor, lengthMm);
  return segs;
}

function WallView({
  room,
  wall,
  openings,
  groupRef,
}: {
  room: Room;
  wall: Wall;
  openings: Opening[];
  groupRef: (g: THREE.Group | null) => void;
}) {
  const horizontal = wall === "north" || wall === "south";
  const lengthMm = horizontal ? room.width : room.depth;
  const segs = wallSegments(lengthMm, openings);
  const W = room.width * MM;
  const D = room.depth * MM;
  return (
    <group ref={groupRef}>
      {segs.map((s, i) => {
        const lenM = (s.to - s.from) * MM;
        const midMm = (s.from + s.to) / 2;
        const h = s.y1 - s.y0;
        const y = (s.y0 + s.y1) / 2;
        let pos: [number, number, number];
        let args: [number, number, number];
        if (wall === "south") {
          pos = [(room.width / 2 - midMm) * MM, y, -D / 2 - THICK / 2];
          args = [lenM, h, THICK];
        } else if (wall === "north") {
          pos = [(room.width / 2 - midMm) * MM, y, D / 2 + THICK / 2];
          args = [lenM, h, THICK];
        } else if (wall === "west") {
          pos = [W / 2 + THICK / 2, y, (midMm - room.depth / 2) * MM];
          args = [THICK, h, lenM];
        } else {
          pos = [-W / 2 - THICK / 2, y, (midMm - room.depth / 2) * MM];
          args = [THICK, h, lenM];
        }
        if (s.kind === "glass") {
          return (
            <mesh key={i} position={pos}>
              <boxGeometry args={[args[0] === THICK ? 0.02 : args[0], h, args[2] === THICK ? 0.02 : args[2]]} />
              <meshStandardMaterial
                color="#9fc8e8"
                transparent
                opacity={0.45}
                depthWrite={false}
                roughness={0.15}
                userData={{ baseOpacity: 0.45 }}
              />
            </mesh>
          );
        }
        return (
          <mesh key={i} position={pos} receiveShadow>
            <boxGeometry args={args} />
            <meshStandardMaterial
              color="#e9e3d7"
              roughness={0.95}
              transparent
              depthWrite={false}
              userData={{ baseOpacity: 1 }}
            />
          </mesh>
        );
      })}
    </group>
  );
}

export function RoomView({ room, openings }: { room: Room; openings: Opening[] }) {
  const W = room.width * MM;
  const D = room.depth * MM;
  const walls: Wall[] = ["north", "south", "east", "west"];
  const groups = useRef<Partial<Record<Wall, THREE.Group>>>({});

  // カメラ側の壁を薄くして、部屋の中が見えるようにする。
  // カメラを回すと、薄くなる壁も追従して切り替わる。
  useFrame(({ camera }, delta) => {
    const cx = camera.position.x;
    const cz = camera.position.z;
    const len = Math.hypot(cx, cz) || 1;
    const dx = cx / len;
    const dz = cz / len;
    const k = 1 - Math.exp(-delta * 10); // なめらかに追従させる
    for (const wall of walls) {
      const g = groups.current[wall];
      if (!g) continue;
      const [nx, nz] = WALL_NORMAL[wall];
      const dot = nx * dx + nz * dz; // カメラが壁の側にいるほど1に近い
      const t = Math.min(1, Math.max(0, (dot - 0.05) / 0.5));
      const smooth = t * t * (3 - 2 * t);
      const factor = 1 - smooth * 0.92; // 最も薄いとき約8%
      g.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const mat = mesh.material as THREE.MeshStandardMaterial;
        const base = (mat.userData.baseOpacity as number | undefined) ?? 1;
        mat.opacity += (base * factor - mat.opacity) * k;
      });
    }
  });

  return (
    <group>
      {/* 床 */}
      <mesh position={[0, -0.025, 0]} receiveShadow>
        <boxGeometry args={[W, 0.05, D]} />
        <meshStandardMaterial color="#b08954" roughness={0.9} />
      </mesh>
      {walls.map((w) => (
        <WallView
          key={w}
          room={room}
          wall={w}
          openings={openings.filter((o) => o.wall === w)}
          groupRef={(g) => {
            groups.current[w] = g ?? undefined;
          }}
        />
      ))}
    </group>
  );
}

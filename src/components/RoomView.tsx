import type { Opening, Room, Wall } from "../engine/optimizer";
import { MM } from "../three/coords";

const WALL_H = 2.4; // 壁の高さ (m)
const THICK = 0.08; // 壁の厚み (m)
const SILL_H = 0.9; // 窓の下端
const WINDOW_TOP = 2.1; // 窓の上端
const DOOR_TOP = 2.05; // ドアの上端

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
      segs.push({ from: o.offset, to: end, y0: 0, y1: SILL_H, kind: "wall" });
      segs.push({ from: o.offset, to: end, y0: SILL_H, y1: WINDOW_TOP, kind: "glass" });
      segs.push({ from: o.offset, to: end, y0: WINDOW_TOP, y1: WALL_H, kind: "wall" });
    } else {
      // ドア: 下は開口として空け、上部だけ壁
      segs.push({ from: o.offset, to: end, y0: DOOR_TOP, y1: WALL_H, kind: "wall" });
    }
    cursor = end;
  }
  fullWall(cursor, lengthMm);
  return segs;
}

function WallView({ room, wall, openings }: { room: Room; wall: Wall; openings: Opening[] }) {
  const horizontal = wall === "north" || wall === "south";
  const lengthMm = horizontal ? room.width : room.depth;
  const segs = wallSegments(lengthMm, openings);
  const W = room.width * MM;
  const D = room.depth * MM;
  return (
    <group>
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
              <meshStandardMaterial color="#9fc8e8" transparent opacity={0.45} roughness={0.15} />
            </mesh>
          );
        }
        return (
          <mesh key={i} position={pos} castShadow receiveShadow>
            <boxGeometry args={args} />
            <meshStandardMaterial color="#e9e3d7" roughness={0.95} />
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
        />
      ))}
    </group>
  );
}

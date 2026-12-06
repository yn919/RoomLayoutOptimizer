import { Canvas } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import type { Furniture, Layout, Opening, Placement, Room } from "../engine/optimizer";
import { RoomView } from "./RoomView";
import { FurnitureView } from "./FurnitureView";

export function Scene({
  room,
  openings,
  furniture,
  layout,
  previewPlacements,
  generation,
}: {
  room: Room;
  openings: Opening[];
  furniture: Furniture[];
  layout: Layout | null;
  // 生成中に表示する疑似候補レイアウト (ステップ3-3)。null でなければこちらを優先表示する
  previewPlacements: Placement[] | null;
  // 生成完了ごとに増える番号 (生成直後の即配置判定に使う)
  generation: number;
}) {
  const previewActive = previewPlacements !== null;
  const placements = previewPlacements ?? layout?.placements ?? [];
  return (
    <Canvas
      shadows
      camera={{ position: [3.4, 4.4, 5.8], fov: 42, near: 0.1, far: 100 }}
    >
      <color attach="background" args={["#f2efe9"]} />
      <ambientLight intensity={0.75} />
      <directionalLight
        position={[4, 7, 3]}
        intensity={1.6}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-5}
        shadow-camera-right={5}
        shadow-camera-top={5}
        shadow-camera-bottom={-5}
      />
      <RoomView room={room} openings={openings} />
      {placements.map((p) => {
        const f = furniture.find((x) => x.name === p.name);
        if (!f) return null;
        return (
          <FurnitureView
            key={p.name}
            room={room}
            f={f}
            p={p}
            generation={generation}
            snap={previewActive}
          />
        );
      })}
      <OrbitControls
        target={[0, 0.2, 0]}
        maxPolarAngle={Math.PI / 2 - 0.05}
        minDistance={1.5}
        maxDistance={18}
      />
    </Canvas>
  );
}

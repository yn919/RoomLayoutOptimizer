import { Component, Suspense, useLayoutEffect, useMemo, useRef } from "react";
import type { ReactNode } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { Html, useGLTF } from "@react-three/drei";
import type { Furniture, Placement, Room } from "../engine/optimizer";
import {
  KIND_COLORS,
  MODEL_FILES,
  furnitureLabel,
  placementTransform,
} from "../three/coords";

interface Box3D {
  w: number;
  d: number;
  h: number;
}

// GLB の読み込み失敗時に箱表示へ切り替えるための境界
class ModelErrorBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }
  render(): ReactNode {
    return this.state.hasError ? this.props.fallback : this.props.children;
  }
}

// モデルを読み込み、原点を「底面中心」にそろえたラッパーと実寸 (m) を返す
function usePreparedModel(url: string): { object: THREE.Group; size: THREE.Vector3 } {
  const { scene } = useGLTF(url);
  return useMemo(() => {
    const inner = scene.clone(true);
    const bbox = new THREE.Box3().setFromObject(inner);
    const size = bbox.getSize(new THREE.Vector3());
    const center = bbox.getCenter(new THREE.Vector3());
    inner.position.set(-center.x, -bbox.min.y, -center.z);
    inner.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = true;
    });
    const wrapper = new THREE.Group();
    wrapper.add(inner);
    return { object: wrapper, size };
  }, [scene]);
}

// 単体モデルを外形ボックスにぴったり収める (軸ごとにスケール)。
// 一様スケールだと、制限になっていない軸の寸法を変更しても表示に反映されなかった。
// 配置検討用アプリなので「見た目の大きさ = エンジンの外形ボックス」を優先する。
function FittedSingleModel({ url, box }: { url: string; box: Box3D }) {
  const { object, size } = usePreparedModel(url);
  return (
    <primitive
      object={object}
      scale={[box.w / size.x, box.h / size.y, box.d / size.z]}
    />
  );
}

// TV: 台 (下) + 画面 (上) を積み重ねてボックス内に収める。
// ボックス高さは、幅に合わせたときの自然な高さの比で台と画面に配分する。
function FittedTvModel({ urls, box }: { urls: string[]; box: Box3D }) {
  const stand = usePreparedModel(urls[0]);
  const screen = usePreparedModel(urls[1]);
  const standNatH = stand.size.y * (box.w / stand.size.x);
  const screenNatH = screen.size.y * (box.w / screen.size.x);
  const frac = Math.min(0.65, Math.max(0.3, standNatH / (standNatH + screenNatH)));
  const standH = box.h * frac;
  const screenH = box.h - standH;
  const screenScaleX = box.w / screen.size.x;
  return (
    <group>
      <primitive
        object={stand.object}
        scale={[box.w / stand.size.x, standH / stand.size.y, box.d / stand.size.z]}
      />
      {/* 画面の奥行は幅に比例させて薄さを保つ */}
      <primitive
        object={screen.object}
        scale={[screenScaleX, screenH / screen.size.y, screenScaleX]}
        position={[0, standH, 0]}
      />
    </group>
  );
}

function BoxFallback({ f, box }: { f: Furniture; box: Box3D }) {
  return (
    <mesh position={[0, box.h / 2, 0]} castShadow receiveShadow>
      <boxGeometry args={[box.w, box.h, box.d]} />
      <meshStandardMaterial color={KIND_COLORS[f.kind]} roughness={0.8} />
    </mesh>
  );
}

// --- 案の切替アニメーション (ステップ3-3) ---
// 目標位置・回転が変わったら、現在表示中の位置から約0.8秒かけて補間する。
// 回転は最短方向に回し、位置と回転を同時にイージングする。
// アニメーション中に目標が変わったら、その時点の表示位置から引き継ぐ。
const ANIM_DURATION = 0.8; // 秒

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

interface AnimState {
  fromPos: THREE.Vector3;
  toPos: THREE.Vector3;
  fromRot: number;
  toRot: number;
  elapsed: number;
}

export function FurnitureView({
  room,
  f,
  p,
  generation,
  snap,
}: {
  room: Room;
  f: Furniture;
  p: Placement;
  // 生成が完了するたびに増える番号。変わっていたらアニメーションなしで即配置する
  generation: number;
  // true の間は目標へ即配置する (生成中プレビューの表示用)
  snap: boolean;
}) {
  const { position, rotationY, box } = placementTransform(room, f, p);
  const [px, py, pz] = position;
  const urls = MODEL_FILES[f.kind];
  const fallback = <BoxFallback f={f} box={box} />;

  const groupRef = useRef<THREE.Group>(null!);
  // 現在表示中の位置・回転 (useFrame が毎フレーム更新する)
  const curRef = useRef<{ pos: THREE.Vector3; rot: number } | null>(null);
  const animRef = useRef<AnimState | null>(null);
  const genRef = useRef(generation);

  // 目標が変わったときの処理: 初回・生成直後・プレビュー中は即配置、
  // それ以外 (案の切替) は現在位置からアニメーションを開始する
  useLayoutEffect(() => {
    const toPos = new THREE.Vector3(px, py, pz);
    const group = groupRef.current;
    if (curRef.current === null || snap || genRef.current !== generation) {
      genRef.current = generation;
      animRef.current = null;
      curRef.current = { pos: toPos.clone(), rot: rotationY };
      if (group) {
        group.position.copy(toPos);
        group.rotation.set(0, rotationY, 0);
      }
      return;
    }
    const cur = curRef.current;
    // 最短方向の回転量 (-π〜π) にして、現在角から連続的につなぐ
    const delta = Math.atan2(
      Math.sin(rotationY - cur.rot),
      Math.cos(rotationY - cur.rot),
    );
    animRef.current = {
      fromPos: cur.pos.clone(),
      toPos,
      fromRot: cur.rot,
      toRot: cur.rot + delta,
      elapsed: 0,
    };
  }, [px, py, pz, rotationY, generation, snap]);

  useFrame((_, delta) => {
    const anim = animRef.current;
    const group = groupRef.current;
    if (!anim || !group) return;
    anim.elapsed += delta;
    const t = Math.min(1, anim.elapsed / ANIM_DURATION);
    const e = easeInOutCubic(t);
    const pos = anim.fromPos.clone().lerp(anim.toPos, e);
    const rot = anim.fromRot + (anim.toRot - anim.fromRot) * e;
    group.position.copy(pos);
    group.rotation.set(0, rot, 0);
    curRef.current = { pos, rot };
    if (t >= 1) {
      animRef.current = null;
      curRef.current = { pos: anim.toPos.clone(), rot: anim.toRot };
    }
  });

  return (
    <group ref={groupRef}>
      <ModelErrorBoundary fallback={fallback}>
        <Suspense fallback={fallback}>
          {f.kind === "tv" ? (
            <FittedTvModel urls={urls} box={box} />
          ) : (
            <FittedSingleModel url={urls[0]} box={box} />
          )}
        </Suspense>
      </ModelErrorBoundary>
      <Html position={[0, box.h + 0.16, 0]} center zIndexRange={[10, 0]}>
        <div className="furniture-label">{furnitureLabel(f)}</div>
      </Html>
    </group>
  );
}

import type { Furniture, Placement, Room } from "../engine/optimizer";
import { dims, facing } from "../engine/optimizer";

// 座標変換: エンジン (x: 東, y: 北, 単位 mm, 原点は部屋の南西隅) -> three.js (単位 m)
// three 側は「平面図で窓が上・ドアが下」の感覚に合わせ、北 (+y) が手前 (+Z)、
// 東 (+x) が左 (-X) になるように置く。初期カメラは北側の上空から南を見下ろし、
// 窓のある壁 (南) が奥に見える。
export const MM = 0.001; // mm -> m

export function engineCenterToThree(
  room: Room,
  cx: number,
  cy: number,
): [number, number, number] {
  return [(room.width / 2 - cx) * MM, 0, (cy - room.depth / 2) * MM];
}

// 家具の正面 (エンジンの facing ベクトル) を three の Y 回転角に変換する。
// モデル (glTF) の正面は +Z を前提とし、種別ごとの補正は MODEL_ROT_OFFSET で行う。
export function placementRotationY(f: Furniture, p: Placement): number {
  const fv = facing(f.kind, p.rot);
  const base = Math.atan2(-fv[0], fv[1]);
  return base + MODEL_ROT_OFFSET[f.kind];
}

// 配置 -> three 上の中心位置 [x, 0, z] と回転角、外形ボックス寸法 (m)
// box は家具ローカル座標の外形 (回転前の寸法)。回転は group 側で行うため、
// ここで回転後の寸法を渡すと、90°回転した案でモデルが縮んで表示されてしまう。
export function placementTransform(
  room: Room,
  f: Furniture,
  p: Placement,
): { position: [number, number, number]; rotationY: number; box: { w: number; d: number; h: number } } {
  const { w, d } = dims(f, p.rot);
  const position = engineCenterToThree(room, p.x + w / 2, p.y + d / 2);
  return {
    position,
    rotationY: placementRotationY(f, p),
    box: { w: f.w * MM, d: f.d * MM, h: f.h * MM },
  };
}

// Kenney モデルの正面の向きの補正 (ラジアン)。モデルの正面が +Z でない場合にここを直す。
// 2026-12-02に検証済み: GLBの形状解析 + ソフトウェアレンダリングで確認。
// ソファは背もたれ(高さ0.46m)が -Z側、座面の前縁が +Z側 / TVは銀色の画面が +Z面、
// TV台は扉・棚の開口が +Z側 / 棚は開口が +Z側(前後対称に近い)。すべて +Z前提で正しい。
// 確認画像: furniture-layout-2027-plan/model-orientation-check.png。
export const MODEL_ROT_OFFSET: Record<Furniture["kind"], number> = {
  bed: 0,
  sofa: 0,
  tv: 0,
  table: 0,
  shelf: 0,
  desk: 0,
  chair: 0,
  wardrobe: 0,
  plant: 0,
};

// 種別 -> モデルファイル (public/models/)。tv は画面 + 台の2モデルで構成する。
export const MODEL_FILES: Record<Furniture["kind"], string[]> = {
  bed: ["/models/bed.glb"],
  sofa: ["/models/sofa.glb"],
  tv: ["/models/tv-stand.glb", "/models/tv.glb"],
  table: ["/models/table.glb"],
  shelf: ["/models/shelf.glb"],
  desk: ["/models/desk.glb"],
  chair: ["/models/chair.glb"],
  wardrobe: ["/models/wardrobe.glb"],
  plant: ["/models/plant.glb"],
};

// 箱フォールバック時の色分け
export const KIND_COLORS: Record<Furniture["kind"], string> = {
  bed: "#7a9e7e",
  sofa: "#c96f4a",
  tv: "#4a6fa5",
  table: "#8a9a5b",
  shelf: "#8d6e63",
  desk: "#a1887f",
  chair: "#90a4ae",
  wardrobe: "#6d4c41",
  plant: "#558b2f",
};

// 3Dラベル (役割つき)
export function furnitureLabel(f: Furniture): string {
  if (f.kind === "table") return `${f.name}（ローテーブル）`;
  return f.name;
}

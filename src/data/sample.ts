import type { Furniture, FurnitureKind, Opening, Room } from "../engine/optimizer";

// ワンルーム仕様 (2026-12-27): 部屋は6畳/8畳/10畳の3択プリセット (初期値8畳)、
// 開口部は南窓・北ドア固定、家具はカタログから出し入れ可能。

export interface RoomPreset {
  label: string;
  room: Room;
}

export const roomPresets: RoomPreset[] = [
  { label: "6畳", room: { width: 2700, depth: 3600 } },
  { label: "8畳", room: { width: 3600, depth: 3600 } },
  { label: "10畳", room: { width: 3600, depth: 4500 } },
];

export const sampleRoom: Room = { width: 3600, depth: 3600 }; // 8畳

// 窓は南の壁、ドアは北の壁に固定。窓は初期状態で掃き出し窓 (下端0mm)。
export const sampleOpenings: Opening[] = [
  { type: "door", wall: "north", offset: 300, width: 800 },
  { type: "window", wall: "south", offset: 900, width: 1800, height: 2000, sill: 0 },
];

export interface CatalogItem extends Furniture {
  defaultOn: boolean; // 初期状態で部屋に入っているか
}

// 家具カタログ (各種類1点まで出し入れ可能、サイズ変更可)
export const furnitureCatalog: CatalogItem[] = [
  { name: "ベッド", w: 1000, d: 2000, h: 600, kind: "bed", defaultOn: true },
  { name: "ソファ", w: 1800, d: 850, h: 800, kind: "sofa", defaultOn: true },
  // TVは台+画面の合計。hは台と画面を合わせた高さ
  { name: "TV", w: 1600, d: 400, h: 1150, kind: "tv", defaultOn: true },
  { name: "テーブル", w: 1100, d: 600, h: 400, kind: "table", defaultOn: true },
  { name: "棚", w: 900, d: 400, h: 1800, kind: "shelf", defaultOn: true },
  { name: "デスク", w: 1200, d: 600, h: 720, kind: "desk", defaultOn: false },
  { name: "椅子", w: 450, d: 450, h: 800, kind: "chair", defaultOn: false },
  { name: "ワードローブ", w: 1000, d: 600, h: 2000, kind: "wardrobe", defaultOn: false },
  { name: "観葉植物", w: 400, d: 400, h: 1200, kind: "plant", defaultOn: false },
];

export const sampleFurniture: Furniture[] = furnitureCatalog
  .filter((c) => c.defaultOn)
  .map(({ name, w, d, h, kind }) => ({ name, w, d, h, kind }));

export const KIND_NAMES: Record<FurnitureKind, string> = {
  bed: "ベッド",
  sofa: "ソファ",
  tv: "TV",
  table: "テーブル",
  shelf: "棚",
  desk: "デスク",
  chair: "椅子",
  wardrobe: "ワードローブ",
  plant: "観葉植物",
};

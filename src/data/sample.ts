import type { Furniture, Opening, Room } from "../engine/optimizer";

// サンプル: リビング 3600×4500mm、南窓・北ドア (フェーズ2試作と同じ条件)
export const sampleRoom: Room = { width: 3600, depth: 4500 };

export const sampleOpenings: Opening[] = [
  { type: "door", wall: "north", offset: 300, width: 800 },
  { type: "window", wall: "south", offset: 600, width: 1800 },
];

export const sampleFurniture: Furniture[] = [
  { name: "ソファ", w: 1800, d: 850, h: 800, kind: "sofa" },
  // TVは台+画面の合計。hは台と画面を合わせた高さ
  { name: "TV", w: 1600, d: 400, h: 1150, kind: "tv" },
  { name: "テーブル", w: 1100, d: 600, h: 400, kind: "table" },
  { name: "棚", w: 900, d: 400, h: 1800, kind: "shelf" },
];

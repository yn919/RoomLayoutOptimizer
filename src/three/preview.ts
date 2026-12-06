// 生成中プレビュー用: 疑似候補レイアウトの生成 (ステップ3-3)
// Worker の探索結果を待つ間、3Dビューに「探索中」らしさを出すための仮レイアウト。
// エンジン本体のロジックは使わず、ハード制約 (hardViolations) だけを借りて
// 「置ける配置」をランダムに1つ作る。スコアは付けない (表示専用)。
import { dims, hardViolations } from "../engine/optimizer";
import type { Furniture, Opening, Placement, Room } from "../engine/optimizer";

const GRID = 200; // エンジンと同じグリッド間隔 (mm)
const ROTS = [0, 90, 180, 270] as const;

// ランダムな仮レイアウトを1つ作る。全家具を置けなければ空配列を返す
// (呼び出し側は直前のプレビューを維持する)。
export function randomPreviewLayout(
  room: Room,
  openings: Opening[],
  furniture: Furniture[],
): Placement[] {
  // 大きい家具から置くと成功しやすい (エンジンの randomLayout と同じ方針)
  const ordered = [...furniture].sort((a, b) => b.w * b.d - a.w * a.d);
  for (let whole = 0; whole < 8; whole++) {
    const placed: Placement[] = [];
    let okAll = true;
    for (const f of ordered) {
      let ok: Placement | null = null;
      for (let attempt = 0; attempt < 40 && !ok; attempt++) {
        const rot = ROTS[Math.floor(Math.random() * 4)];
        const { w, d } = dims(f, rot);
        const maxX = Math.floor((room.width - w) / GRID);
        const maxY = Math.floor((room.depth - d) / GRID);
        if (maxX < 0 || maxY < 0) break;
        let x = Math.floor(Math.random() * (maxX + 1)) * GRID;
        let y = Math.floor(Math.random() * (maxY + 1)) * GRID;
        if (Math.random() < 0.6) {
          // 壁付け優先に寄せると「それらしい」配置になりやすい
          const pick = Math.floor(Math.random() * 4);
          if (pick === 0) y = 0;
          else if (pick === 1) y = maxY * GRID;
          else if (pick === 2) x = 0;
          else x = maxX * GRID;
        }
        const cand: Placement = { name: f.name, x, y, rot };
        if (hardViolations(room, openings, furniture, [...placed, cand]).length === 0) {
          ok = cand;
        }
      }
      if (!ok) {
        okAll = false;
        break;
      }
      placed.push(ok);
    }
    if (okAll) return placed;
  }
  return [];
}

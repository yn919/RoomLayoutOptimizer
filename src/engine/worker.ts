// 最適化エンジンを Web Worker で実行するためのエントリ (ステップ3-2)
// optimize() は 6,000 回探索で約10秒かかるため、メインスレッドを塞がないよう
// Worker 内で実行し、結果だけを postMessage で返す。エンジン本体には手を入れない。
import { optimize } from "./optimizer";
import type { Furniture, Layout, Opening, Room } from "./optimizer";

export interface OptimizeRequest {
  room: Room;
  openings: Opening[];
  furniture: Furniture[];
}

export interface OptimizeResponse {
  top: Layout[];
  tried: number;
  valid: number;
}

// Worker グローバルスコープの最小限の型 (DOM lib と競合させないため自前で定義)
interface WorkerScope {
  onmessage: ((event: MessageEvent<OptimizeRequest>) => void) | null;
  postMessage: (message: OptimizeResponse) => void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (event) => {
  const { room, openings, furniture } = event.data;
  scope.postMessage(optimize(room, openings, furniture));
};

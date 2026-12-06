import { useCallback, useEffect, useRef, useState } from "react";
import type { Furniture, Layout, Opening, Room } from "../engine/optimizer";
import type { OptimizeResponse } from "../engine/worker";

export interface OptimizerInput {
  room: Room;
  openings: Opening[];
  furniture: Furniture[];
}

// 生成処理を Web Worker に逃がすためのフック。
// Worker は初回マウント時に1つだけ作り、生成リクエストは直列に処理する
// (生成中の追加リクエストは無視する)。
export function useOptimizer() {
  const workerRef = useRef<Worker | null>(null);
  const busyRef = useRef(false);
  const pendingRef = useRef<OptimizerInput | null>(null);
  const [layouts, setLayouts] = useState<Layout[]>([]);
  const [generatedInput, setGeneratedInput] = useState<OptimizerInput | null>(null);
  const [generating, setGenerating] = useState(false);
  const [failed, setFailed] = useState(false);
  // 生成が完了するたびに増える世代番号。3D表示側が「生成直後はアニメーション
  // なしで即配置する」判定に使う (ステップ3-3)。
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    const worker = new Worker(new URL("../engine/worker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = (e: MessageEvent<OptimizeResponse>) => {
      busyRef.current = false;
      setLayouts(e.data.top);
      // 表示中の3Dは「生成に使った入力」と常に一致させる
      setGeneratedInput(pendingRef.current);
      setGenerating(false);
      setGeneration((g) => g + 1);
    };
    worker.onerror = () => {
      busyRef.current = false;
      setGenerating(false);
      setFailed(true);
    };
    workerRef.current = worker;
    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  const generate = useCallback((room: Room, openings: Opening[], furniture: Furniture[]) => {
    const worker = workerRef.current;
    if (!worker || busyRef.current) return;
    busyRef.current = true;
    setFailed(false);
    setGenerating(true);
    pendingRef.current = { room, openings, furniture };
    worker.postMessage({ room, openings, furniture });
  }, []);

  return { layouts, generatedInput, generating, failed, generate, generation };
}

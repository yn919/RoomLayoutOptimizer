import { describe, expect, it } from "vitest";
import { facing, hardViolations, optimize, scoreLayout } from "./optimizer";
import type { Placement } from "./optimizer";
import { sampleFurniture, sampleOpenings, sampleRoom } from "../data/sample";

// サンプル条件での基準配置 (西壁ソファ・東壁TVと棚・テーブルはソファ前)
const baseLayout: Placement[] = [
  { name: "ソファ", x: 0, y: 600, rot: 90 },
  { name: "テーブル", x: 1200, y: 800, rot: 270 },
  { name: "TV", x: 3200, y: 600, rot: 90 },
  { name: "棚", x: 3200, y: 2200, rot: 270 },
];

describe("optimize (サンプル条件)", () => {
  it(
    "制約を満たす上位3案をスコア順に返す",
    () => {
      const { top } = optimize(sampleRoom, sampleOpenings, sampleFurniture, 3000);
      expect(top).toHaveLength(3);
      for (const layout of top) {
        expect(
          hardViolations(sampleRoom, sampleOpenings, sampleFurniture, layout.placements)
        ).toEqual([]);
        const s = layout.score;
        expect(s.total).toBeCloseTo(s.flow + s.tvSofa + s.openings + s.wallMargin, 5);
        expect(s.total).toBeGreaterThan(80);
        expect(s.total).toBeLessThanOrEqual(100);
      }
      expect(top[0].score.total).toBeGreaterThanOrEqual(top[1].score.total);
      expect(top[1].score.total).toBeGreaterThanOrEqual(top[2].score.total);
    },
    30000
  );

  it(
    "同じ入力では同じ結果になる (固定シード)",
    () => {
      const a = optimize(sampleRoom, sampleOpenings, sampleFurniture, 1000);
      const b = optimize(sampleRoom, sampleOpenings, sampleFurniture, 1000);
      expect(a.top[0].score.total).toBe(b.top[0].score.total);
      expect(a.top[0].placements).toEqual(b.top[0].placements);
    },
    30000
  );
});

describe("facing", () => {
  it("正面ベクトルを返す。TVは画面が逆向き", () => {
    expect(facing("sofa", 0)).toEqual([0, 1]);
    expect(facing("sofa", 90)).toEqual([1, 0]);
    expect(facing("shelf", 270)).toEqual([-1, 0]);
    expect(facing("tv", 0)).toEqual([0, -1]);
    expect(facing("tv", 90)).toEqual([-1, 0]);
  });
});

describe("hardViolations", () => {
  it("重なりを検出する", () => {
    const layout = baseLayout.map((p) =>
      p.name === "棚" ? { ...p, x: 0, y: 600 } : p
    );
    const v = hardViolations(sampleRoom, sampleOpenings, sampleFurniture, layout);
    expect(v.some((s) => s.includes("重なり"))).toBe(true);
  });

  it("ドア経路をふさぐ配置を検出する", () => {
    // ドアは北壁 offset300 幅800 → 経路ゾーンは x200〜1200, y3600〜4500
    const layout = baseLayout.map((p) =>
      p.name === "棚" ? { ...p, x: 400, y: 4000, rot: 0 as const } : p
    );
    const v = hardViolations(sampleRoom, sampleOpenings, sampleFurniture, layout);
    expect(v.some((s) => s.includes("ドア経路"))).toBe(true);
  });

  it("部屋からのはみ出しを検出する", () => {
    const layout = baseLayout.map((p) =>
      p.name === "ソファ" ? { ...p, x: 3000, rot: 0 as const } : p
    );
    const v = hardViolations(sampleRoom, sampleOpenings, sampleFurniture, layout);
    expect(v.some((s) => s.includes("はみ出し"))).toBe(true);
  });
});

describe("向きの採点", () => {
  it("棚の開口が壁側を向くと壁付け点が下がる", () => {
    const flipped = baseLayout.map((p) =>
      p.name === "棚" ? { ...p, rot: 90 as const } : p
    );
    const a = scoreLayout(sampleRoom, sampleOpenings, sampleFurniture, baseLayout);
    const b = scoreLayout(sampleRoom, sampleOpenings, sampleFurniture, flipped);
    expect(b.wallMargin).toBeLessThan(a.wallMargin);
  });

  it("テーブルの長辺がソファと平行な方がTV-ソファ点が高い", () => {
    // テーブル中心 (1500, 1350) を保ったまま90°回す
    const perpendicular = baseLayout.map((p) =>
      p.name === "テーブル" ? { ...p, x: 950, y: 1050, rot: 0 as const } : p
    );
    const a = scoreLayout(sampleRoom, sampleOpenings, sampleFurniture, baseLayout);
    const b = scoreLayout(sampleRoom, sampleOpenings, sampleFurniture, perpendicular);
    expect(b.tvSofa).toBeLessThan(a.tvSofa);
  });

  it("高い棚がソファ→TVの視線を遮るとTV-ソファ点が下がる", () => {
    const blocking = baseLayout.map((p) =>
      p.name === "棚" ? { ...p, x: 1600, y: 1350, rot: 0 as const } : p
    );
    const a = scoreLayout(sampleRoom, sampleOpenings, sampleFurniture, baseLayout);
    const b = scoreLayout(sampleRoom, sampleOpenings, sampleFurniture, blocking);
    expect(b.tvSofa).toBeLessThan(a.tvSofa);
  });
});

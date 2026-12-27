import { describe, expect, it } from "vitest";
import { facing, furnitureOccupancy, hardViolations, occupancyScore, optimize, scoreLayout } from "./optimizer";
import type { Placement } from "./optimizer";
import { sampleFurniture, sampleOpenings, sampleRoom } from "../data/sample";

// サンプル条件 (8畳・南窓掃き出し・北ドア) での基準配置
const baseLayout: Placement[] = [
  { name: "ベッド", x: 2600, y: 1600, rot: 180 },
  { name: "ソファ", x: 0, y: 800, rot: 90 },
  { name: "テーブル", x: 1250, y: 1150, rot: 270 },
  { name: "TV", x: 3200, y: 0, rot: 90 },
  { name: "棚", x: 0, y: 0, rot: 0 },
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
        expect(s.total).toBeGreaterThan(75);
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
    // ドアは北壁 offset300 幅800 → 経路ゾーンは x200〜1200, y2700〜3600
    const layout = baseLayout.map((p) =>
      p.name === "棚" ? { ...p, x: 400, y: 3000, rot: 0 as const } : p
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
      p.name === "棚" ? { ...p, rot: 180 as const } : p
    );
    const a = scoreLayout(sampleRoom, sampleOpenings, sampleFurniture, baseLayout);
    const b = scoreLayout(sampleRoom, sampleOpenings, sampleFurniture, flipped);
    expect(b.wallMargin).toBeLessThan(a.wallMargin);
  });

  it("テーブルの長辺がソファと平行な方がTV-ソファ点が高い", () => {
    // テーブル中心 (1550, 1700) を保ったまま90°回す
    const perpendicular = baseLayout.map((p) =>
      p.name === "テーブル" ? { ...p, x: 1000, y: 1400, rot: 0 as const } : p
    );
    const a = scoreLayout(sampleRoom, sampleOpenings, sampleFurniture, baseLayout);
    const b = scoreLayout(sampleRoom, sampleOpenings, sampleFurniture, perpendicular);
    expect(b.tvSofa).toBeLessThan(a.tvSofa);
  });

  it("高い棚がソファ→TVの視線を遮るとTV-ソファ点が下がる", () => {
    const blocking = baseLayout.map((p) =>
      p.name === "棚" ? { ...p, x: 1600, y: 1300, rot: 0 as const } : p
    );
    const a = scoreLayout(sampleRoom, sampleOpenings, sampleFurniture, baseLayout);
    const b = scoreLayout(sampleRoom, sampleOpenings, sampleFurniture, blocking);
    expect(b.tvSofa).toBeLessThan(a.tvSofa);
  });
});

describe("ワンルーム化の採点 (2026-12-27)", () => {
  it("家具占有率とその評価", () => {
    expect(furnitureOccupancy(sampleRoom, sampleFurniture)).toBeCloseTo(0.4, 1);
    expect(occupancyScore(0.3)).toBe(1);
    expect(occupancyScore(0.45)).toBeCloseTo(0.5, 5);
    expect(occupancyScore(0.6)).toBe(0);
  });

  it("掃き出し窓の前の低い家具は、腰窓の場合より大きく減点される", () => {
    // テーブル (h400) を窓の前に置く
    const layout = baseLayout.map((p) =>
      p.name === "テーブル" ? { ...p, x: 1500, y: 0, rot: 0 as const } : p
    );
    const sliding = scoreLayout(sampleRoom, sampleOpenings, sampleFurniture, layout);
    const waistOpenings = sampleOpenings.map((o) =>
      o.type === "window" ? { ...o, sill: 900, height: 1200 } : o
    );
    const waist = scoreLayout(sampleRoom, waistOpenings, sampleFurniture, layout);
    expect(sliding.openings).toBeLessThan(waist.openings);
  });

  it("ベッドの頭側が壁に付く向きの方が壁付け点が高い", () => {
    const headAway = baseLayout.map((p) =>
      p.name === "ベッド" ? { ...p, rot: 0 as const } : p
    );
    const a = scoreLayout(sampleRoom, sampleOpenings, sampleFurniture, baseLayout);
    const b = scoreLayout(sampleRoom, sampleOpenings, sampleFurniture, headAway);
    expect(b.wallMargin).toBeLessThan(a.wallMargin);
  });

  it("ソファとTVがない場合はTV-ソファ項目を除外して100点に正規化する", () => {
    const furniture = sampleFurniture.filter((f) => f.kind !== "sofa" && f.kind !== "tv");
    const placements = baseLayout.filter((p) => p.name !== "ソファ" && p.name !== "TV");
    const s = scoreLayout(sampleRoom, sampleOpenings, furniture, placements);
    expect(s.max.tvSofa).toBe(0);
    expect(s.max.flow + s.max.tvSofa + s.max.openings + s.max.wallMargin).toBeCloseTo(100, 5);
    expect(s.total).toBeLessThanOrEqual(100);
    expect(s.total).toBeCloseTo(s.flow + s.tvSofa + s.openings + s.wallMargin, 5);
  });

  it("椅子がデスクの正面にある方が壁付け・余白点が高い", () => {
    const furniture = [
      ...sampleFurniture,
      { name: "デスク", w: 1200, d: 600, h: 720, kind: "desk" as const },
      { name: "椅子", w: 450, d: 450, h: 800, kind: "chair" as const },
    ];
    const paired: Placement[] = [
      ...baseLayout,
      { name: "デスク", x: 1200, y: 3000, rot: 180 },
      { name: "椅子", x: 1575, y: 2400, rot: 0 },
    ];
    const apart: Placement[] = [
      ...baseLayout,
      { name: "デスク", x: 1200, y: 3000, rot: 180 },
      { name: "椅子", x: 200, y: 3000, rot: 180 },
    ];
    const a = scoreLayout(sampleRoom, sampleOpenings, furniture, paired);
    const b = scoreLayout(sampleRoom, sampleOpenings, furniture, apart);
    expect(b.wallMargin).toBeLessThan(a.wallMargin);
  });
});

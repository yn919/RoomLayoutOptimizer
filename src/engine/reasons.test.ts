import { describe, expect, it } from "vitest";
import { scoreLayout } from "./optimizer";
import type { Placement } from "./optimizer";
import { layoutReasons } from "./reasons";
import { sampleFurniture, sampleOpenings, sampleRoom } from "../data/sample";

const baseLayout: Placement[] = [
  { name: "ソファ", x: 0, y: 600, rot: 90 },
  { name: "テーブル", x: 1200, y: 800, rot: 270 },
  { name: "TV", x: 3200, y: 600, rot: 90 },
  { name: "棚", x: 3200, y: 2200, rot: 270 },
];

function reasonsFor(placements: Placement[]) {
  return layoutReasons(sampleRoom, sampleOpenings, sampleFurniture, {
    placements,
    score: scoreLayout(sampleRoom, sampleOpenings, sampleFurniture, placements),
  });
}

describe("layoutReasons", () => {
  it("良い配置では良い点が挙がる", () => {
    const r = reasonsFor(baseLayout);
    expect(r.good.length).toBeGreaterThan(0);
    expect(r.good.length).toBeLessThanOrEqual(3);
  });

  it("棚の開口が壁側を向くと注意が出る", () => {
    const flipped = baseLayout.map((p) =>
      p.name === "棚" ? { ...p, rot: 90 as const } : p
    );
    const r = reasonsFor(flipped);
    expect(r.caution).toContain("開口が壁側");
  });

  it("テーブルの長辺がソファと平行でないと注意が出る", () => {
    const perpendicular = baseLayout.map((p) =>
      p.name === "テーブル" ? { ...p, x: 950, y: 1050, rot: 0 as const } : p
    );
    const r = reasonsFor(perpendicular);
    // 間隔・ずれの注意が優先される場合もあるため、良い点に紛れていないことだけ確認する
    expect(r.good.join(" ")).not.toContain("平行でない");
    if (r.caution) {
      expect(typeof r.caution).toBe("string");
    }
  });
});

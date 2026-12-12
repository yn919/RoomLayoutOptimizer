import { describe, expect, it } from "vitest";
import { placementTransform } from "./coords";
import { sampleFurniture, sampleRoom } from "../data/sample";

describe("placementTransform", () => {
  it("boxは回転によらず家具ローカル寸法のまま (90°回転でモデルが縮むバグの再発防止)", () => {
    const sofa = sampleFurniture.find((f) => f.kind === "sofa")!;
    for (const rot of [0, 90, 180, 270] as const) {
      const t = placementTransform(sampleRoom, sofa, {
        name: sofa.name,
        x: 0,
        y: 0,
        rot,
      });
      expect(t.box.w).toBeCloseTo(sofa.w * 0.001);
      expect(t.box.d).toBeCloseTo(sofa.d * 0.001);
      expect(t.box.h).toBeCloseTo(sofa.h * 0.001);
    }
  });

  it("中心位置がエンジン座標からthree座標へ変換される", () => {
    const sofa = sampleFurniture.find((f) => f.kind === "sofa")!;
    // ソファ rot90: 外形 850×1800、中心はエンジン座標 (425, 1500)
    // three座標: x=(3600/2-425)/1000=1.375, z=(1500-4500/2)/1000=-0.75
    const t = placementTransform(sampleRoom, sofa, {
      name: sofa.name,
      x: 0,
      y: 600,
      rot: 90,
    });
    expect(t.position[0]).toBeCloseTo(1.375);
    expect(t.position[1]).toBe(0);
    expect(t.position[2]).toBeCloseTo(-0.75);
  });
});

// 理由テキストの自動生成 (フェーズ3 ステップ3-4)
// scoreLayout は内訳の点数しか返さないため、ここでは配置データから
// 「測れる事実」を独自に測り直し、短い日本語の理由文にする。
// 測定方法と閾値・帯域はエンジンの採点基準 (trial/scoring-evidence.md) に合わせている:
//   視野角の満点帯 30〜40° (THX/SMPTE)、ソファ〜テーブル推奨 300〜450mm、
//   視線を遮る家具の高さ 1200mm 以上、窓の前 600mm 以内、ドア付近 600mm 以内。
import { dims, facing, furnitureOccupancy } from "./optimizer";
import type { Furniture, Layout, Opening, Placement, Room, Wall } from "./optimizer";

export interface LayoutReasons {
  good: string[]; // 良い点 (最大3つ)
  caution: string | null; // 気になる点 (あれば1つだけ)
}

interface Cand {
  priority: number; // 小さいほど優先
  text: string;
}

export function layoutReasons(
  room: Room,
  openings: Opening[],
  furniture: Furniture[],
  layout: Layout
): LayoutReasons {
  const placements = layout.placements;
  const fp = (p: Placement) => {
    const f = furniture.find((x) => x.name === p.name)!;
    const { w, d } = dims(f, p.rot);
    return { f, w, d, cx: p.x + w / 2, cy: p.y + d / 2 };
  };
  const byKind = (kind: Furniture["kind"]) => placements.find((p) => fp(p).f.kind === kind);

  const good: Cand[] = [];
  const caution: Cand[] = [];

  const sofa = byKind("sofa");
  const tv = byKind("tv");

  if (sofa && tv) {
    const a = fp(sofa), b = fp(tv);
    const dx = b.cx - a.cx, dy = b.cy - a.cy;
    const dist = Math.hypot(dx, dy);

    // 視野角 (エンジンと同じ計算)
    const screenW = tv.rot % 180 === 0 ? b.w : b.d;
    const angDeg = (2 * Math.atan2(screenW / 2, dist) * 180) / Math.PI;
    const ang = Math.round(angDeg);
    if (angDeg >= 30 && angDeg <= 40) {
      good.push({ priority: 10, text: `視野角${ang}°（満点帯30〜40°）` });
    } else if (angDeg > 40) {
      caution.push({ priority: 40, text: `TVが近めです（視野角${ang}°、満点帯30〜40°）` });
    } else {
      caution.push({ priority: 40, text: `TVが遠めです（視野角${ang}°、満点帯30〜40°）` });
    }

    // 視線: ソファ中心→TV中心を高い家具 (h>=1200mm) が遮るか (エンジンと同じサンプリング)
    let blocker: Placement | null = null;
    {
      const steps = 40;
      for (let i = 1; i < steps && !blocker; i++) {
        const t = i / steps;
        const px = a.cx + dx * t, py = a.cy + dy * t;
        blocker =
          placements.find((p) => {
            if (p.name === sofa.name || p.name === tv.name) return false;
            const q = fp(p);
            if (q.f.h < 1200) return false;
            return px >= p.x - 200 && px < p.x + q.w + 200 && py >= p.y - 200 && py < p.y + q.d + 200;
          }) ?? null;
      }
    }
    if (blocker) {
      caution.push({ priority: 10, text: `「${blocker.name}」がソファからTVへの視線を遮っている` });
    } else {
      const tall = placements.find(
        (p) => p.name !== sofa.name && p.name !== tv.name && fp(p).f.h >= 1200
      );
      good.push({
        priority: 30,
        text: tall ? `「${tall.name}」が視線の外にある` : "ソファからTVへの視線が開けている",
      });
    }

    // ソファ〜テーブルの間隔 (エンジンと同じ gap の定義)
    const table = byKind("table");
    if (table) {
      const t = fp(table);
      const sf = facing("sofa", sofa.rot);
      const relX = t.cx - a.cx, relY = t.cy - a.cy;
      const forward = relX * sf[0] + relY * sf[1];
      const lateral = Math.abs(relX * sf[1] - relY * sf[0]);
      const sofaExt = (sf[0] !== 0 ? a.w : a.d) / 2;
      const tableExt = (sf[0] !== 0 ? t.w : t.d) / 2;
      const gap = Math.round(forward - sofaExt - tableExt);
      if (gap >= 300 && gap <= 450 && lateral <= 250) {
        good.push({ priority: 20, text: `ソファ〜テーブル間隔 ${gap}mm（推奨300〜450mm）` });
      } else if (gap < 300) {
        caution.push({ priority: 30, text: `テーブルがソファに近めです（間隔${gap}mm、推奨300〜450mm）` });
      } else if (gap > 450) {
        caution.push({ priority: 30, text: `テーブルがソファから遠めです（間隔${gap}mm、推奨300〜450mm）` });
      } else {
        caution.push({ priority: 35, text: "テーブルがソファの正面からずれている" });
      }
      if ((table.rot - sofa.rot) % 180 !== 0) {
        caution.push({ priority: 36, text: "テーブルの長辺がソファと平行でない" });
      }
    }
  }

  // 開口部まわり (エンジンと同じ壁距離・スパン判定)
  const distToWall = (p: Placement, q: { w: number; d: number }, wall: Wall): number =>
    wall === "north"
      ? room.depth - (p.y + q.d)
      : wall === "south"
        ? p.y
        : wall === "east"
          ? room.width - (p.x + q.w)
          : p.x;
  const spanOverlap = (p: Placement, q: { w: number; d: number }, o: Opening): boolean =>
    o.wall === "north" || o.wall === "south"
      ? p.x < o.offset + o.width && p.x + q.w > o.offset
      : p.y < o.offset + o.width && p.y + q.d > o.offset;
  const spanGap = (p: Placement, q: { w: number; d: number }, o: Opening): number =>
    o.wall === "north" || o.wall === "south"
      ? Math.max(o.offset - (p.x + q.w), p.x - (o.offset + o.width))
      : Math.max(o.offset - (p.y + q.d), p.y - (o.offset + o.width));

  const win = openings.find((o) => o.type === "window");
  if (win) {
    const sill = win.sill ?? 900;
    const inFront = placements.find((p) => {
      const q = fp(p);
      return distToWall(p, q, win.wall) < 600 && spanOverlap(p, q, win) && q.f.h > sill;
    });
    if (inFront) {
      caution.push({
        priority: 20,
        text:
          sill <= 100
            ? `掃き出し窓の前に「${inFront.name}」があり、ベランダに出にくい`
            : `窓の前に「${inFront.name}」がある`,
      });
    } else {
      good.push({ priority: 40, text: "窓の前に家具なし" });
    }
    if (tv && distToWall(tv, fp(tv), win.wall) <= 10) {
      caution.push({ priority: 22, text: "TVが窓と同じ壁にあり、逆光でまぶしくなりやすい" });
    }
  }

  const door = openings.find((o) => o.type === "door");
  if (door) {
    const near = placements.find((p) => {
      const q = fp(p);
      return distToWall(p, q, door.wall) <= 10 && spanGap(p, q, door) < 600;
    });
    if (near) {
      caution.push({ priority: 28, text: `ドアの近くに「${near.name}」がある` });
    } else {
      good.push({ priority: 50, text: "ドア付近が空いている" });
    }
  }

  // 向き: 正面が接している壁を向いている家具 (棚の開口が壁側など)
  {
    const bad = placements.find((p) => {
      const q = fp(p);
      if (q.f.kind === "table") return false;
      const fv = facing(q.f.kind, p.rot);
      const touched: [number, number][] = [];
      if (p.y <= 10) touched.push([0, -1]);
      if (p.y + q.d >= room.depth - 10) touched.push([0, 1]);
      if (p.x <= 10) touched.push([-1, 0]);
      if (p.x + q.w >= room.width - 10) touched.push([1, 0]);
      return touched.some(([nx, ny]) => fv[0] * nx + fv[1] * ny >= 0.5);
    });
    if (bad) {
      const q = fp(bad);
      caution.push({
        priority: 15,
        text:
          q.f.kind === "shelf"
            ? `「${bad.name}」の開口が壁側を向いている`
            : `「${bad.name}」の正面が壁を向いている`,
      });
    }
  }

  // 家具占有率 (狭い部屋に家具が多い窮屈さ)
  {
    const occ = furnitureOccupancy(room, furniture);
    if (occ > 0.45) {
      caution.push({
        priority: 25,
        text: `家具が多く窮屈です（占有率${Math.round(occ * 100)}%）`,
      });
    }
  }

  // ベッドの頭側が壁に付いているか (正面=足側が壁と反対を向く)
  {
    const bed = byKind("bed");
    if (bed) {
      const q = fp(bed);
      const fv = facing("bed", bed.rot);
      const touched: [number, number][] = [];
      if (bed.y <= 10) touched.push([0, -1]);
      if (bed.y + q.d >= room.depth - 10) touched.push([0, 1]);
      if (bed.x <= 10) touched.push([-1, 0]);
      if (bed.x + q.w >= room.width - 10) touched.push([1, 0]);
      if (touched.some(([nx, ny]) => fv[0] * nx + fv[1] * ny <= -0.5)) {
        good.push({ priority: 45, text: "ベッドの頭側が壁に付いている" });
      }
    }
  }

  // 壁付け (テーブル以外の家具が壁に接しているか)
  {
    const targets = placements.filter((p) => fp(p).f.kind !== "table");
    const touching = targets.filter((p) => {
      const q = fp(p);
      return p.x <= 10 || p.y <= 10 || p.x + q.w >= room.width - 10 || p.y + q.d >= room.depth - 10;
    }).length;
    if (targets.length > 0 && touching === targets.length) {
      good.push({ priority: 60, text: "大きな家具はすべて壁付け" });
    } else if (targets.length > 0 && touching > 0) {
      good.push({ priority: 65, text: `家具${targets.length}点中${touching}点が壁付け` });
    }
  }

  good.sort((x, y) => x.priority - y.priority);
  caution.sort((x, y) => x.priority - y.priority);
  return {
    good: good.slice(0, 3).map((c) => c.text),
    caution: caution.length > 0 ? caution[0].text : null,
  };
}

// RoomLayout Optimizer — 最適化エンジン (フェーズ2試作 trial/optimizer.ts からの移植)
// 入力: 部屋・開口部・家具 (単位 mm, 家具は直方体近似, 回転は90度単位)
// 探索: グリッド(200mm) + 壁付け優先 + ランダム探索 + 山登り改善
// 評価: 合計100点 (動線35 / TVとソファ30 / 開口部20 / 壁付け・余白15)
//       2026-12-01 根拠調査に基づく配点 (trial/scoring-evidence.md 参照)
// 決定的な再現のため乱数は固定シード。スコア計算のロジックは試作と同一。

export type Wall = "north" | "south" | "east" | "west";
export interface Room { width: number; depth: number }
// 窓は高さ (height) と下端の高さ (sill) を持つ。下端0mmでベランダへの掃き出し窓になる。
export interface Opening {
  type: "door" | "window";
  wall: Wall;
  offset: number;
  width: number;
  height?: number; // 窓の高さ (mm)
  sill?: number; // 窓の下端の高さ (mm)
}
export type FurnitureKind =
  | "bed" | "sofa" | "tv" | "table" | "shelf" | "desk" | "chair" | "wardrobe" | "plant";
export interface Furniture { name: string; w: number; d: number; h: number; kind: FurnitureKind }
export interface Placement { name: string; x: number; y: number; rot: 0 | 90 | 180 | 270 }
export interface Breakdown {
  flow: number;
  tvSofa: number;
  openings: number;
  wallMargin: number;
  total: number;
  // 各項目の満点。対象家具がない項目 (例: ソファなしでTV-ソファ) は満点0で除外し、
  // 残りの項目を合計100点に正規化する (2026-12-27 家具カタログ出し入れ対応)。
  max: { flow: number; tvSofa: number; openings: number; wallMargin: number };
}

// 家具占有率 = 家具の床面積合計 / 部屋面積。狭い部屋に家具が多い窮屈さの指標。
export function furnitureOccupancy(room: Room, furniture: Furniture[]): number {
  const area = room.width * room.depth;
  if (area <= 0) return 0;
  return furniture.reduce((a, f) => a + f.w * f.d, 0) / area;
}

// 占有率の評価 (0〜1)。35%以下で満点、45%で半分、55%以上でほぼ0。
// 公的な数値基準はないため独自指標 (窓の遮蔽減点と同じ扱い)。
export function occupancyScore(occupancy: number): number {
  if (occupancy <= 0.35) return 1;
  if (occupancy >= 0.55) return 0;
  return 1 - (occupancy - 0.35) / 0.2;
}
export interface Layout { placements: Placement[]; score: Breakdown }

const GRID = 200;

export function dims(f: Furniture, rot: number): { w: number; d: number } {
  return rot % 180 === 0 ? { w: f.w, d: f.d } : { w: f.d, d: f.w };
}

// facing: rot 0 = 北(+y), 90 = 東(+x), 180 = 南, 270 = 西。TVは画面が逆向き。
export function facing(kind: string, rot: number): [number, number] {
  const base: [number, number][] = [[0, 1], [1, 0], [0, -1], [-1, 0]];
  const v = base[((rot / 90) % 4 + 4) % 4];
  if (kind !== "tv") return v;
  // -0 を避けるため 0 に正規化する
  return [v[0] === 0 ? 0 : -v[0], v[1] === 0 ? 0 : -v[1]];
}

// 希望する正面ベクトルになる rot を返す (TVは画面が逆向きな分ずらす)
function rotForFacing(kind: string, fv: [number, number]): Placement["rot"] {
  const base: [number, number][] = [[0, 1], [1, 0], [0, -1], [-1, 0]];
  const idx = base.findIndex(([x, y]) => x === fv[0] && y === fv[1]);
  const rot = idx * 90;
  return ((kind === "tv" ? rot + 180 : rot) % 360) as Placement["rot"];
}

function overlap(ax: number, ay: number, aw: number, ad: number, bx: number, by: number, bw: number, bd: number): boolean {
  return ax < bx + bw && ax + aw > bx && ay < by + bd && ay + ad > by;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function doorZone(room: Room, openings: Opening[]): { x0: number; y0: number; x1: number; y1: number } | null {
  const door = openings.find((o) => o.type === "door");
  if (!door) return null;
  const a0 = door.offset - 100, a1 = door.offset + door.width + 100;
  switch (door.wall) {
    case "south": return { x0: a0, y0: 0, x1: a1, y1: 900 };
    case "north": return { x0: a0, y0: room.depth - 900, x1: a1, y1: room.depth };
    case "west": return { x0: 0, y0: a0, x1: 900, y1: a1 };
    case "east": return { x0: room.width - 900, y0: a0, x1: room.width, y1: a1 };
  }
}

// ハード制約: はみ出し / 重なり / ドアの開閉・出入り経路をふさぐ配置は候補から外す
export function hardViolations(room: Room, openings: Opening[], furniture: Furniture[], placements: Placement[]): string[] {
  const bad: string[] = [];
  const dz = doorZone(room, openings);
  for (const p of placements) {
    const f = furniture.find((x) => x.name === p.name)!;
    const { w, d } = dims(f, p.rot);
    if (p.x < 0 || p.y < 0 || p.x + w > room.width || p.y + d > room.depth) bad.push(`${p.name}: はみ出し`);
    if (dz && overlap(p.x, p.y, w, d, dz.x0, dz.y0, dz.x1 - dz.x0, dz.y1 - dz.y0)) bad.push(`${p.name}: ドア経路をふさぐ`);
  }
  for (let i = 0; i < placements.length; i++) {
    for (let j = i + 1; j < placements.length; j++) {
      const a = placements[i], b = placements[j];
      const fa = furniture.find((x) => x.name === a.name)!, fb = furniture.find((x) => x.name === b.name)!;
      const da = dims(fa, a.rot), db = dims(fb, b.rot);
      if (overlap(a.x, a.y, da.w, da.d, b.x, b.y, db.w, db.d)) bad.push(`${a.name}×${b.name}: 重なり`);
    }
  }
  return bad;
}

export function scoreLayout(room: Room, openings: Opening[], furniture: Furniture[], placements: Placement[]): Breakdown {
  const fp = (p: Placement) => { const f = furniture.find((x) => x.name === p.name)!; const { w, d } = dims(f, p.rot); return { f, w, d, cx: p.x + w / 2, cy: p.y + d / 2 }; };
  // 家具は固定名ではなく kind で引く (ステップ3-4: フォームで改名しても採点が壊れないように。
  // 参照方法のみの変更で、計算式・重み・閾値は試作と同一)
  const byKind = (kind: Furniture["kind"]) => placements.find((p) => fp(p).f.kind === kind);

  // 動線35: 到達可能性 (0.5) + 600mm以上で通れる床の割合 (0.3) + 780mm以上で通れる床の割合 (0.2)。
  // 根拠: 600mm=大人1人の移動幅 (UR都市機構)、780mm=通路の基本レベル (国土交通省告示第1301号)。
  // 旧版の450mm基準は根拠に対して甘かったため改定 (2026-12-01)。
  let flow = 0;
  {
    const cols = Math.floor(room.width / GRID), rows = Math.floor(room.depth / GRID);
    const cellFree = (cx: number, cy: number) => !placements.some((p) => {
      const q = fp(p); const px = p.x, py = p.y;
      return cx * GRID + GRID / 2 >= px && cx * GRID + GRID / 2 < px + q.w && cy * GRID + GRID / 2 >= py && cy * GRID + GRID / 2 < py + q.d;
    });
    const door = openings.find((o) => o.type === "door");
    let start: [number, number] = [0, 0];
    if (door) {
      const along = Math.floor((door.offset + door.width / 2) / GRID);
      if (door.wall === "south") start = [Math.min(cols - 1, along), 0];
      else if (door.wall === "north") start = [Math.min(cols - 1, along), rows - 1];
      else if (door.wall === "west") start = [0, Math.min(rows - 1, along)];
      else start = [cols - 1, Math.min(rows - 1, along)];
    }
    const seen = new Set<string>(); const q: [number, number][] = [start];
    let free = 0, reach = 0;
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) if (cellFree(x, y)) free++;
    if (cellFree(start[0], start[1])) q.push(start);
    while (q.length) {
      const [x, y] = q.pop()!;
      const key = `${x},${y}`;
      if (seen.has(key)) continue;
      seen.add(key); reach++;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx, ny = y + dy;
        if (nx >= 0 && nx < cols && ny >= 0 && ny < rows && cellFree(nx, ny) && !seen.has(`${nx},${ny}`)) q.push([nx, ny]);
      }
    }
    // 通れる幅のある床の割合 (セル中心から壁・家具までの実距離で判定)
    let open600 = 0, open780 = 0;
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      if (!cellFree(x, y)) continue;
      const cx = x * GRID + GRID / 2, cy = y * GRID + GRID / 2;
      let clearance = Math.min(cx, cy, room.width - cx, room.depth - cy);
      for (const p of placements) {
        const f = furniture.find((v) => v.name === p.name)!; const { w, d } = dims(f, p.rot);
        const dx = Math.max(p.x - cx, 0, cx - (p.x + w)), dy = Math.max(p.y - cy, 0, cy - (p.y + d));
        clearance = Math.min(clearance, Math.hypot(dx, dy));
      }
      if (clearance >= 300) open600++; // セル中心から両側300mm = 幅600mmの通路の中心
      if (clearance >= 390) open780++; // 同390mm = 幅780mm
    }
    const reachFrac = free > 0 ? reach / free : 0;
    const open600Frac = free > 0 ? open600 / free : 0;
    const open780Frac = free > 0 ? open780 / free : 0;
    flow = 35 * (0.5 * reachFrac + 0.3 * open600Frac + 0.2 * open780Frac);
  }

  // TVとソファ30: 視聴距離 (0.32) + 向き合い (0.14+0.14) + テーブルの位置 (0.20) + 視線 (0.20)
  // 視聴距離は視野角で評価する (2026-12-01 根拠調査): 満点帯は水平視野角30〜40°
  // (SMPTE 30° / THX 36〜40°)、60°超は近すぎとして0点 (4Kの1.5H≒視野角約60°、ソニー/パナソニック公式)。
  // 視線: ソファ→TVの間に高い家具 (h>=1200mm) があると見えない (2026-12-01 ユーザー指摘で追加)。
  // テーブルは「ソファ前のローテーブル」という役割で評価する (2026-12-01 ユーザー評価の反映)。
  // ソファとの間隔の理想は300〜450mm (ディノス公式30〜40cm / 海外設計実務355〜457mm)。
  let tvSofaRatio: number | null = null; // ソファかTVがなければ項目自体を除外する
  {
    const sofa = byKind("sofa"), tv = byKind("tv");
    if (sofa && tv) {
      const a = fp(sofa), b = fp(tv);
      const dx = b.cx - a.cx, dy = b.cy - a.cy;
      const dist = Math.hypot(dx, dy);
      const screenW = tv.rot % 180 === 0 ? b.w : b.d; // 画面の横幅 (家具の幅で近似)
      const angDeg = 2 * Math.atan2(screenW / 2, dist) * 180 / Math.PI;
      const distScore = angDeg >= 30 && angDeg <= 40 ? 1 : angDeg > 40 ? Math.max(0, 1 - (angDeg - 40) / 20) : Math.max(0, 1 - (30 - angDeg) / 10);
      const sf = facing("sofa", sofa.rot), tf = facing("tv", tv.rot);
      const sofaFace = Math.max(0, (sf[0] * dx + sf[1] * dy) / dist);
      const tvFace = Math.max(0, (tf[0] * -dx + tf[1] * -dy) / dist);
      // 視線チェック: ソファ中心→TV中心をサンプリングし、高い家具に遮られる割合を見る
      let sightScore = 1;
      {
        const steps = 40; let blockedCount = 0;
        for (let i = 1; i < steps; i++) {
          const t = i / steps;
          const px = a.cx + dx * t, py = a.cy + dy * t;
          const hit = placements.some((p) => {
            if (p.name === sofa.name || p.name === tv.name) return false;
            const q = fp(p);
            if (q.f.h < 1200) return false; // 低い家具は視線を遮らない
            return px >= p.x - 200 && px < p.x + q.w + 200 && py >= p.y - 200 && py < p.y + q.d + 200;
          });
          if (hit) blockedCount++;
        }
        sightScore = Math.max(0, 1 - (blockedCount / (steps - 1)) * 2.5);
      }
      let tableScore: number | null = null; // テーブルがなければサブウェイトから除外する
      const table = byKind("table");
      if (table) {
        const t = fp(table);
        const relX = t.cx - a.cx, relY = t.cy - a.cy;
        const forward = relX * sf[0] + relY * sf[1];
        const lateral = Math.abs(relX * sf[1] - relY * sf[0]);
        const sofaExt = (sf[0] !== 0 ? a.w : a.d) / 2;
        const tableExt = (sf[0] !== 0 ? t.w : t.d) / 2;
        const gap = forward - sofaExt - tableExt;
        const fScore = gap >= 300 && gap <= 450 ? 1 : gap < 300 ? Math.max(0, 1 - (300 - gap) / 200) : Math.max(0, 1 - (gap - 450) / 350);
        const lScore = lateral <= 250 ? 1 : Math.max(0, 1 - (lateral - 250) / 1000);
        // テーブルの長辺がソファと平行か (向きも採点する。2026-12-12 ユーザー指摘)
        const alignScore = (table.rot - sofa.rot) % 180 === 0 ? 1 : 0;
        tableScore = 0.4 * fScore + 0.4 * lScore + 0.2 * alignScore;
      }
      const parts: [number, number][] = [
        [0.32, distScore],
        [0.14, sofaFace],
        [0.14, tvFace],
        [0.2, sightScore],
      ];
      if (tableScore !== null) parts.push([0.2, tableScore]);
      const wSum = parts.reduce((a, [w]) => a + w, 0);
      tvSofaRatio = parts.reduce((a, [w, v]) => a + w * v, 0) / wSum;
    }
  }

  // 開口部20: 窓をふさがないか / 窓のある壁に家具が並ばないか / ドア付近が空いているか / TVのまぶしさ
  // (2026-12-01 ユーザー評価の反映: 窓正面でなくても「窓と同じラインに並ぶ」ことに違和感、
  //  ドアの側にTVがある配置は良くない、TVが窓と同じ壁にあると視聴者が窓の方向を向いて逆光でまぶしい)
  // 注: 採光そのものは建築基準法第28条 (居室の有効採光面積≧床面積の1/7) が根拠だが、
  // 家具による遮蔽の減点はその趣旨を転用した独自指標 (公式の数値基準は存在しない)。
  let openingsScore = 20;
  {
    const distToWall = (p: Placement, q: { w: number; d: number }, wall: Wall): number =>
      wall === "north" ? room.depth - (p.y + q.d) : wall === "south" ? p.y : wall === "east" ? room.width - (p.x + q.w) : p.x;
    const spanOverlap = (p: Placement, q: { w: number; d: number }, o: Opening): boolean =>
      (o.wall === "north" || o.wall === "south") ? (p.x < o.offset + o.width && p.x + q.w > o.offset) : (p.y < o.offset + o.width && p.y + q.d > o.offset);
    const spanGap = (p: Placement, q: { w: number; d: number }, o: Opening): number =>
      (o.wall === "north" || o.wall === "south") ? Math.max(o.offset - (p.x + q.w), p.x - (o.offset + o.width)) : Math.max(o.offset - (p.y + q.d), p.y - (o.offset + o.width));
    const win = openings.find((o) => o.type === "window");
    if (win) {
      // 窓前ペナルティは下端高さで判定する (2026-12-27 ワンルーム化):
      // 掃き出し窓 (下端0mm) の前はベランダへの出入り口なので強く減点し、
      // 腰窓では窓台より低い家具は減点小、窓を覆う高い家具は減点大にする。
      const sill = win.sill ?? 900;
      for (const p of placements) {
        const q = fp(p);
        const dWall = distToWall(p, q, win.wall);
        if (dWall < 600 && spanOverlap(p, q, win)) {
          openingsScore -= q.f.h <= sill ? 1 : Math.min(10, 4 + 6 * Math.min(1, (q.f.h - sill) / 900));
        }
        else if (dWall <= 10) openingsScore -= 3; // 窓と同じライン (窓のある壁) に並ぶ家具は小さく減点
        if (q.f.kind === "tv" && dWall <= 10) openingsScore -= 5; // TVが窓と同じ壁: 逆光でまぶしい
      }
    }
    const door = openings.find((o) => o.type === "door");
    if (door) {
      for (const p of placements) {
        const q = fp(p);
        if (distToWall(p, q, door.wall) > 10) continue; // ドアのある壁に接する家具だけが対象
        if (spanGap(p, q, door) < 600) openingsScore -= q.f.kind === "tv" ? 6 : 3;
      }
    }
    openingsScore = Math.max(0, openingsScore);
  }

  // 壁付け・余白15 (統合): 壁付けの割合 (0.5) + 余白の偏りのなさ (0.5)。
  // 数値基準は調査しても見つからなかったため「設計上の好み指標」として小さく統合した (2026-12-01)。
  // 壁付けは向きも見る (2026-12-12 ユーザー指摘): 背面を壁に向けて正面が部屋側を
  // 向いているとき満点、側面が壁なら部分点、正面が壁を向いている (棚の開口が
  // 壁側など) 場合は壁付けとして数えない。
  let wallMarginRatio = 0;
  {
    const targets = placements.filter((p) => fp(p).f.kind !== "table");
    // デスク-椅子ペア評価 (2026-12-27): 椅子がデスクの正面にあり、椅子の正面が
    // デスクを向いているか。椅子の壁付け評価の代わりに使う。
    const deskChairScore = (): number | null => {
      const desk = byKind("desk"), chair = byKind("chair");
      if (!desk || !chair) return null;
      const a = fp(desk), b = fp(chair);
      const df = facing("desk", desk.rot);
      const relX = b.cx - a.cx, relY = b.cy - a.cy;
      const forward = relX * df[0] + relY * df[1];
      const lateral = Math.abs(relX * df[1] - relY * df[0]);
      const deskExt = (df[0] !== 0 ? a.w : a.d) / 2;
      const chairExt = (df[0] !== 0 ? b.w : b.d) / 2;
      const gap = forward - deskExt - chairExt;
      const gapScore = gap >= -100 && gap <= 300 ? 1 : gap < -100 ? Math.max(0, 1 - (-100 - gap) / 300) : Math.max(0, 1 - (gap - 300) / 600);
      const latScore = lateral <= 250 ? 1 : Math.max(0, 1 - (lateral - 250) / 800);
      const cf = facing("chair", chair.rot);
      const dist = Math.hypot(relX, relY) || 1;
      const faceScore = Math.max(0, (cf[0] * -relX + cf[1] * -relY) / dist);
      return 0.4 * gapScore + 0.3 * latScore + 0.3 * faceScore;
    };
    const pairScore = deskChairScore();
    const wallCredit = (p: Placement): number => {
      const q = fp(p);
      if (q.f.kind === "chair" && pairScore !== null) return pairScore;
      const fv = facing(q.f.kind, p.rot);
      const touched: [number, number][] = []; // 接している壁の外向き法線
      if (p.y <= 10) touched.push([0, -1]); // 南壁
      if (p.y + q.d >= room.depth - 10) touched.push([0, 1]); // 北壁
      if (p.x <= 10) touched.push([-1, 0]); // 西壁
      if (p.x + q.w >= room.width - 10) touched.push([1, 0]); // 東壁
      if (touched.length === 0) return 0;
      if (q.f.kind === "plant") return 1; // 観葉植物は向きを問わず壁・隅にあればよい
      return Math.max(
        ...touched.map(([nx, ny]) => {
          const dot = fv[0] * nx + fv[1] * ny;
          return dot <= -0.5 ? 1 : dot >= 0.5 ? 0 : 0.4;
        })
      );
    };
    const wallRatio = targets.length
      ? targets.reduce((a, p) => a + wallCredit(p), 0) / targets.length
      : 0;
    const quads = [0, 0, 0, 0];
    const cell = 200;
    for (let y = 0; y < room.depth; y += cell) for (let x = 0; x < room.width; x += cell) {
      const cx = x + cell / 2, cy = y + cell / 2;
      const occupied = placements.some((p) => { const q = fp(p); return cx >= p.x && cx < p.x + q.w && cy >= p.y && cy < p.y + q.d; });
      if (!occupied) quads[(cy >= room.depth / 2 ? 2 : 0) + (cx >= room.width / 2 ? 1 : 0)]++;
    }
    const totalFree = quads.reduce((a, b) => a + b, 0);
    const dev = totalFree > 0 ? quads.reduce((a, q) => a + Math.abs(q / totalFree - 0.25), 0) : 1.5;
    const marginRatio = Math.max(0, 1 - dev / 1.5);
    // 家具占有率も組み込む (2026-12-27)。占有率は配置によらず家具セットで決まるため
    // 同じセットの案同士の順位には影響せず、セット自体の窮屈さを点数に反映する。
    const occScore = occupancyScore(furnitureOccupancy(room, furniture));
    wallMarginRatio = 0.4 * wallRatio + 0.3 * marginRatio + 0.3 * occScore;
  }

  // 対象家具がない項目を除外し、残りを合計100点に正規化する
  const items: { key: "flow" | "tvSofa" | "openings" | "wallMargin"; weight: number; ratio: number | null }[] = [
    { key: "flow", weight: 35, ratio: flow / 35 },
    { key: "tvSofa", weight: 30, ratio: tvSofaRatio },
    { key: "openings", weight: 20, ratio: openingsScore / 20 },
    { key: "wallMargin", weight: 15, ratio: wallMarginRatio },
  ];
  const weightSum = items.reduce((a, i) => a + (i.ratio === null ? 0 : i.weight), 0) || 1;
  const scaled = (i: (typeof items)[number]) =>
    i.ratio === null ? { value: 0, max: 0 } : { value: (i.ratio * i.weight * 100) / weightSum, max: (i.weight * 100) / weightSum };
  const f = scaled(items[0]), t = scaled(items[1]), o = scaled(items[2]), w = scaled(items[3]);
  const total = f.value + t.value + o.value + w.value;
  return {
    flow: f.value,
    tvSofa: t.value,
    openings: o.value,
    wallMargin: w.value,
    total,
    max: { flow: f.max, tvSofa: t.max, openings: o.max, wallMargin: w.max },
  };
}

function randomLayout(room: Room, openings: Opening[], furniture: Furniture[], rnd: () => number): Placement[] | null {
  const ordered = [...furniture].sort((a, b) => b.w * b.d - a.w * a.d);
  const placed: Placement[] = [];
  for (const f of ordered) {
    let ok: Placement | null = null;
    for (let attempt = 0; attempt < 60 && !ok; attempt++) {
      let rot = ([0, 90, 180, 270] as const)[Math.floor(rnd() * 4)] as Placement["rot"];
      let { w, d } = dims(f, rot);
      let maxX = Math.floor((room.width - w) / GRID), maxY = Math.floor((room.depth - d) / GRID);
      if (maxX < 0 || maxY < 0) continue;
      let x = Math.floor(rnd() * (maxX + 1)) * GRID;
      let y = Math.floor(rnd() * (maxY + 1)) * GRID;
      if (rnd() < 0.6) {
        // 壁付け優先: 1辺を壁に寄せる。その際、背面が壁を向く向き
        // (正面が部屋側) を優先する (2026-12-12 向きの考慮)
        const wallPick = Math.floor(rnd() * 4);
        if (rnd() < 0.85) {
          // 南壁→北向き / 北壁→南向き / 西壁→東向き / 東壁→西向き
          const desired: [number, number][] = [[0, 1], [0, -1], [1, 0], [-1, 0]];
          rot = rotForFacing(f.kind, desired[wallPick]);
          ({ w, d } = dims(f, rot));
          maxX = Math.floor((room.width - w) / GRID);
          maxY = Math.floor((room.depth - d) / GRID);
          if (maxX < 0 || maxY < 0) continue;
          x = Math.floor(rnd() * (maxX + 1)) * GRID;
          y = Math.floor(rnd() * (maxY + 1)) * GRID;
        }
        if (wallPick === 0) y = 0; else if (wallPick === 1) y = maxY * GRID;
        else if (wallPick === 2) x = 0; else x = maxX * GRID;
      }
      const cand: Placement = { name: f.name, x, y, rot };
      if (hardViolations(room, openings, furniture, [...placed, cand]).length === 0) ok = cand;
    }
    if (!ok) return null;
    placed.push(ok);
  }
  return placed;
}

function hillClimb(room: Room, openings: Opening[], furniture: Furniture[], start: Placement[], rnd: () => number, iters = 3000): Layout {
  let cur = start.map((p) => ({ ...p }));
  let curScore = scoreLayout(room, openings, furniture, cur);
  for (let i = 0; i < iters; i++) {
    const next = cur.map((p) => ({ ...p }));
    const idx = Math.floor(rnd() * next.length);
    const p = next[idx];
    const f = furniture.find((x) => x.name === p.name)!;
    const move = rnd();
    if (move < 0.6) {
      const { w, d } = dims(f, p.rot);
      const dx = [GRID, -GRID, 0, 0][Math.floor(rnd() * 4)], dy = [0, 0, GRID, -GRID][Math.floor(rnd() * 4)];
      p.x = Math.min(Math.max(0, p.x + dx), room.width - w);
      p.y = Math.min(Math.max(0, p.y + dy), room.depth - d);
    } else if (move < 0.8) {
      p.rot = ((p.rot + 90) % 360) as 0 | 90 | 180 | 270;
      const { w, d } = dims(f, p.rot);
      p.x = Math.min(p.x, room.width - w); p.y = Math.min(p.y, room.depth - d);
    } else {
      const j = Math.floor(rnd() * next.length);
      if (j !== idx) { const t = next[idx].x; next[idx].x = next[j].x; next[j].x = t; const u = next[idx].y; next[idx].y = next[j].y; next[j].y = u; }
    }
    if (hardViolations(room, openings, furniture, next).length > 0) continue;
    const s = scoreLayout(room, openings, furniture, next);
    if (s.total > curScore.total) { cur = next; curScore = s; }
  }
  return { placements: cur, score: curScore };
}

function layoutDistance(a: Placement[], b: Placement[]): number {
  let sum = 0;
  for (const p of a) {
    const q = b.find((x) => x.name === p.name)!;
    sum += Math.hypot(p.x - q.x, p.y - q.y);
  }
  return sum;
}

export function optimize(room: Room, openings: Opening[], furniture: Furniture[], samples = 6000, seed = 20261201): { top: Layout[]; tried: number; valid: number } {
  const rnd = mulberry32(seed);
  const candidates: Layout[] = [];
  let valid = 0;
  for (let i = 0; i < samples; i++) {
    const placed = randomLayout(room, openings, furniture, rnd);
    if (!placed) continue;
    valid++;
    candidates.push({ placements: placed, score: scoreLayout(room, openings, furniture, placed) });
  }
  candidates.sort((a, b) => b.score.total - a.score.total);
  const improved = candidates.slice(0, 5).map((c) => hillClimb(room, openings, furniture, c.placements, rnd));
  improved.sort((a, b) => b.score.total - a.score.total);
  const top: Layout[] = [];
  for (const c of improved) {
    if (top.every((t) => layoutDistance(t.placements, c.placements) > 1200)) top.push(c);
    if (top.length >= 3) break;
  }
  return { top, tried: samples, valid };
}

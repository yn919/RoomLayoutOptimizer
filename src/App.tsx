import { useEffect, useState } from "react";
import type { Furniture, Opening, Placement, Room, Wall } from "./engine/optimizer";
import { sampleFurniture, sampleOpenings, sampleRoom } from "./data/sample";
import { layoutReasons } from "./engine/reasons";
import { useOptimizer } from "./hooks/useOptimizer";
import type { OptimizerInput } from "./hooks/useOptimizer";
import { randomPreviewLayout } from "./three/preview";
import { Scene } from "./components/Scene";
import "./App.css";

const WALL_NAMES: Record<Wall, string> = {
  north: "北",
  south: "南",
  east: "東",
  west: "西",
};
const WALLS: Wall[] = ["north", "south", "east", "west"];

const OPENING_TYPE_NAMES: Record<Opening["type"], string> = {
  door: "ドア",
  window: "窓",
};

const KIND_NAMES: Record<Furniture["kind"], string> = {
  sofa: "ソファ",
  tv: "TV",
  table: "テーブル",
  shelf: "棚",
};
const KINDS: Furniture["kind"][] = ["sofa", "tv", "table", "shelf"];

function ScoreBar({ label, value, max }: { label: string; value: number; max: number }) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div className="score-row">
      <span className="score-label">{label}</span>
      <div className="score-track">
        <div className="score-fill" style={{ width: `${pct}%` }} />
      </div>
      <span className="score-value">
        {value.toFixed(1)}/{max}
      </span>
    </div>
  );
}

function NumberField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <input
        type="number"
        step={100}
        value={Number.isFinite(value) ? value : ""}
        onChange={(e) => onChange(e.target.value === "" ? NaN : Number(e.target.value))}
      />
    </label>
  );
}

// 入力チェック。エラーがある間は「提案を生成」を無効化する。
function validateInputs(room: Room, openings: Opening[], furniture: Furniture[]): string[] {
  const errors: string[] = [];
  const notPositive = (v: number) => !Number.isFinite(v) || v <= 0;

  if (notPositive(room.width)) errors.push("部屋の幅は0より大きい数値を入力してください。");
  if (notPositive(room.depth)) errors.push("部屋の奥行は0より大きい数値を入力してください。");

  openings.forEach((o, i) => {
    const label = `開口部${i + 1}（${OPENING_TYPE_NAMES[o.type]}・${WALL_NAMES[o.wall]}の壁）`;
    const wallLen = o.wall === "north" || o.wall === "south" ? room.width : room.depth;
    if (!Number.isFinite(o.offset) || o.offset < 0) {
      errors.push(`${label}：位置は0以上の数値を入力してください。`);
    }
    if (notPositive(o.width)) {
      errors.push(`${label}：幅は0より大きい数値を入力してください。`);
    }
    if (
      Number.isFinite(o.offset) &&
      Number.isFinite(o.width) &&
      Number.isFinite(wallLen) &&
      o.offset + o.width > wallLen
    ) {
      errors.push(
        `${label}：位置＋幅（${o.offset + o.width}mm）が壁の長さ（${wallLen}mm）を超えています。`
      );
    }
  });

  if (furniture.length === 0) errors.push("家具が1つもありません。家具を追加してください。");
  const names = new Set<string>();
  furniture.forEach((f, i) => {
    const label = f.name.trim() ? `家具「${f.name}」` : `家具${i + 1}`;
    if (!f.name.trim()) {
      errors.push(`家具${i + 1}：名前を入力してください。`);
    } else if (names.has(f.name)) {
      errors.push(`家具「${f.name}」：名前が重複しています。`);
    }
    names.add(f.name);
    if (notPositive(f.w)) errors.push(`${label}：幅は0より大きい数値を入力してください。`);
    if (notPositive(f.d)) errors.push(`${label}：奥行は0より大きい数値を入力してください。`);
    if (notPositive(f.h)) errors.push(`${label}：高さは0より大きい数値を入力してください。`);
    if (
      !notPositive(f.w) &&
      !notPositive(f.d) &&
      Number.isFinite(room.width) &&
      Number.isFinite(room.depth) &&
      room.width > 0 &&
      room.depth > 0
    ) {
      // 回転しても部屋に収まらない家具は配置できない
      const fits = (f.w <= room.width && f.d <= room.depth) || (f.d <= room.width && f.w <= room.depth);
      if (!fits) {
        errors.push(`${label}：部屋（${room.width}×${room.depth}mm）に収まる大きさにしてください。`);
      }
    }
  });

  return errors;
}

export default function App() {
  const [room, setRoom] = useState<Room>({ ...sampleRoom });
  const [openings, setOpenings] = useState<Opening[]>(() => sampleOpenings.map((o) => ({ ...o })));
  const [furniture, setFurniture] = useState<Furniture[]>(() => sampleFurniture.map((f) => ({ ...f })));
  const [selected, setSelected] = useState(0);
  const { layouts, generatedInput, generating, failed, generate, generation } = useOptimizer();
  // 生成リクエストに使った入力。生成中は3D表示をこの条件に合わせ、
  // 疑似プレビューもこの条件で作る (ステップ3-3)
  const [requestedInput, setRequestedInput] = useState<OptimizerInput | null>(null);
  // 生成中に表示する疑似候補レイアウト
  const [preview, setPreview] = useState<Placement[] | null>(null);

  const requestGenerate = (input: OptimizerInput) => {
    setRequestedInput(input);
    generate(input.room, input.openings, input.furniture);
  };

  // 初回はサンプル条件で自動生成する
  useEffect(() => {
    requestGenerate({
      room: sampleRoom,
      openings: sampleOpenings,
      furniture: sampleFurniture,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [generate]);

  // 新しい提案が返ってきたら、選択中の案を1番目に戻す
  useEffect(() => {
    setSelected(0);
  }, [layouts]);

  const errors = validateInputs(room, openings, furniture);
  const canGenerate = !generating && errors.length === 0;
  // 3D表示は「生成に使った入力」に合わせる (フォーム編集中に表示がずれないように)。
  // 生成中はリクエストした入力を先に表示し、疑似プレビューをその条件で出す。
  const view =
    generating && requestedInput
      ? requestedInput
      : generatedInput ?? { room, openings, furniture };
  const current = layouts[selected] ?? null;
  // 理由テキストは「生成に使った入力」を基準に測る (フォーム編集中の値では測らない)
  const reasonSource = generatedInput ?? { room, openings, furniture };

  // 生成中は疑似候補レイアウトを短い間隔で切り替えて表示する (ステップ3-3)。
  // 仮レイアウト生成は軽い処理だけなので、メインスレッドを塞がない。
  const viewRoom = view.room;
  const viewOpenings = view.openings;
  const viewFurniture = view.furniture;
  useEffect(() => {
    if (!generating) {
      setPreview(null);
      return;
    }
    const tick = () => {
      const next = randomPreviewLayout(viewRoom, viewOpenings, viewFurniture);
      if (next.length > 0) setPreview(next);
    };
    tick();
    const id = setInterval(tick, 450);
    return () => clearInterval(id);
  }, [generating, viewRoom, viewOpenings, viewFurniture]);

  const patchOpening = (i: number, patch: Partial<Opening>) =>
    setOpenings((prev) => prev.map((o, j) => (j === i ? { ...o, ...patch } : o)));
  const patchFurniture = (i: number, patch: Partial<Furniture>) =>
    setFurniture((prev) => prev.map((f, j) => (j === i ? { ...f, ...patch } : f)));

  const addOpening = () =>
    setOpenings((prev) => [...prev, { type: "window", wall: "south", offset: 0, width: 900 }]);
  const addFurniture = () =>
    setFurniture((prev) => {
      let n = prev.length + 1;
      while (prev.some((f) => f.name === `家具${n}`)) n++;
      return [...prev, { name: `家具${n}`, w: 800, d: 400, h: 800, kind: "shelf" as const }];
    });

  return (
    <div className="app">
      {/* 左: 入力パネル (ステップ3-2で編集可能に) */}
      <aside className="panel panel-left">
        <h1>RoomLayout Optimizer</h1>
        <p className="subtitle">家具配置の自動提案</p>

        <h2>部屋（mm）</h2>
        <div className="field-row">
          <NumberField
            label="幅"
            value={room.width}
            onChange={(v) => setRoom((r) => ({ ...r, width: v }))}
          />
          <NumberField
            label="奥行"
            value={room.depth}
            onChange={(v) => setRoom((r) => ({ ...r, depth: v }))}
          />
        </div>

        <h2>開口部</h2>
        {openings.map((o, i) => (
          <div className="item-card" key={i}>
            <div className="item-head">
              <select
                value={o.type}
                onChange={(e) => patchOpening(i, { type: e.target.value as Opening["type"] })}
              >
                {(Object.keys(OPENING_TYPE_NAMES) as Opening["type"][]).map((t) => (
                  <option key={t} value={t}>
                    {OPENING_TYPE_NAMES[t]}
                  </option>
                ))}
              </select>
              <select
                value={o.wall}
                onChange={(e) => patchOpening(i, { wall: e.target.value as Wall })}
              >
                {WALLS.map((w) => (
                  <option key={w} value={w}>
                    {WALL_NAMES[w]}の壁
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="remove-button"
                onClick={() => setOpenings((prev) => prev.filter((_, j) => j !== i))}
              >
                削除
              </button>
            </div>
            <div className="field-row">
              <NumberField
                label="位置（端からmm）"
                value={o.offset}
                onChange={(v) => patchOpening(i, { offset: v })}
              />
              <NumberField
                label="幅（mm）"
                value={o.width}
                onChange={(v) => patchOpening(i, { width: v })}
              />
            </div>
          </div>
        ))}
        <button type="button" className="add-button" onClick={addOpening}>
          ＋ 開口部を追加
        </button>

        <h2>家具</h2>
        {furniture.map((f, i) => (
          <div className="item-card" key={i}>
            <div className="item-head">
              <input
                type="text"
                className="item-name-input"
                value={f.name}
                onChange={(e) => patchFurniture(i, { name: e.target.value })}
              />
              <select
                value={f.kind}
                onChange={(e) => patchFurniture(i, { kind: e.target.value as Furniture["kind"] })}
              >
                {KINDS.map((k) => (
                  <option key={k} value={k}>
                    {KIND_NAMES[k]}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="remove-button"
                onClick={() => setFurniture((prev) => prev.filter((_, j) => j !== i))}
              >
                削除
              </button>
            </div>
            <div className="field-row field-row-3">
              <NumberField
                label="幅"
                value={f.w}
                onChange={(v) => patchFurniture(i, { w: v })}
              />
              <NumberField
                label="奥行"
                value={f.d}
                onChange={(v) => patchFurniture(i, { d: v })}
              />
              <NumberField
                label="高さ"
                value={f.h}
                onChange={(v) => patchFurniture(i, { h: v })}
              />
            </div>
          </div>
        ))}
        <button type="button" className="add-button" onClick={addFurniture}>
          ＋ 家具を追加
        </button>

        {errors.length > 0 && (
          <ul className="errors">
            {errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        )}
        {failed && <p className="error-note">生成に失敗しました。条件を変えて再度お試しください。</p>}

        <button
          className="generate-button"
          onClick={() => requestGenerate({ room, openings, furniture })}
          disabled={!canGenerate}
        >
          {generating ? "生成中…" : "提案を生成"}
        </button>
        <p className="note">値を変更して「提案を生成」を押すと、新しい条件で提案を作り直します。</p>
      </aside>

      {/* 中央: 3Dビュー */}
      <main className="view">
        <Scene
          room={view.room}
          openings={view.openings}
          furniture={view.furniture}
          layout={current}
          previewPlacements={generating ? preview : null}
          generation={generation}
        />
        {generating && (
          <div className="generating-overlay">
            <div className="generating-box">
              提案を生成中…
              <span>6,000通りの配置を探索しています</span>
              <span>候補レイアウトをプレビュー表示中</span>
              <div className="generating-progress">
                <div className="generating-progress-fill" />
              </div>
            </div>
          </div>
        )}
      </main>

      {/* 右: 提案リスト */}
      <aside className="panel panel-right">
        <h2>提案</h2>
        {layouts.length === 0 && !generating && (
          <p className="value">「提案を生成」を押してください。</p>
        )}
        {layouts.map((layout, i) => {
          const s = layout.score;
          const reasons = layoutReasons(
            reasonSource.room,
            reasonSource.openings,
            reasonSource.furniture,
            layout
          );
          return (
            <button
              key={i}
              className={`proposal-card${i === selected ? " selected" : ""}${i === 0 ? " first" : ""}`}
              onClick={() => setSelected(i)}
            >
              <div className="proposal-head">
                <span className="proposal-name">
                  案{i + 1}
                  {i === 0 && <span className="rank-badge">1位</span>}
                </span>
                <span className="proposal-total">{s.total.toFixed(1)}点</span>
              </div>
              <ScoreBar label="動線" value={s.flow} max={35} />
              <ScoreBar label="TV-ソファ" value={s.tvSofa} max={30} />
              <ScoreBar label="開口部" value={s.openings} max={20} />
              <ScoreBar label="壁付け・余白" value={s.wallMargin} max={15} />
              {(reasons.good.length > 0 || reasons.caution) && (
                <div className="reasons">
                  {reasons.good.map((g, j) => (
                    <div className="reason-good" key={j}>
                      ✓ {g}
                    </div>
                  ))}
                  {reasons.caution && <div className="reason-caution">△ {reasons.caution}</div>}
                </div>
              )}
            </button>
          );
        })}
        {layouts.length > 0 && (
          <p className="basis-note">
            採点の根拠：視野角30〜40°（THX／SMPTE）、通路幅600mm／780mm（UR都市機構／国土交通省告示）、ソファ〜テーブル間隔300〜450mmなど、公的な数値基準に基づきます。
          </p>
        )}
      </aside>
    </div>
  );
}

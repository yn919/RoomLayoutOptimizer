import { useEffect, useState } from "react";
import type { Furniture, Opening, Placement, Room } from "./engine/optimizer";
import { furnitureOccupancy } from "./engine/optimizer";
import { furnitureCatalog, roomPresets, sampleOpenings, sampleRoom } from "./data/sample";
import type { CatalogItem } from "./data/sample";
import { layoutReasons } from "./engine/reasons";
import { useOptimizer } from "./hooks/useOptimizer";
import type { OptimizerInput } from "./hooks/useOptimizer";
import { randomPreviewLayout } from "./three/preview";
import { Scene } from "./components/Scene";
import "./App.css";

interface CatalogState extends CatalogItem {
  enabled: boolean;
}

function ScoreBar({ label, value, max }: { label: string; value: number; max: number }) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div className="score-row">
      <span className="score-label">{label}</span>
      <div className="score-track">
        <div className="score-fill" style={{ width: `${pct}%` }} />
      </div>
      <span className="score-value">
        {value.toFixed(1)}/{Math.round(max)}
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

  // 開口部は南窓・北ドア固定 (2026-12-27 ワンルーム化)
  openings.forEach((o) => {
    const label = o.type === "window" ? "窓（南の壁）" : "ドア（北の壁）";
    const wallLen = room.width;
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
    if (o.type === "window") {
      if (notPositive(o.height ?? NaN)) {
        errors.push("窓：高さは0より大きい数値を入力してください。");
      }
      if (!Number.isFinite(o.sill) || (o.sill ?? -1) < 0) {
        errors.push("窓：下端の高さは0以上の数値を入力してください。");
      }
      if (
        Number.isFinite(o.sill) &&
        Number.isFinite(o.height) &&
        (o.sill ?? 0) + (o.height ?? 0) > 2400
      ) {
        errors.push("窓：下端の高さ＋高さが天井（2400mm）を超えています。");
      }
    }
  });

  if (furniture.length === 0) {
    errors.push("家具を1点以上入れてください。");
  }
  furniture.forEach((f) => {
    const label = `家具「${f.name}」`;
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
  const [catalog, setCatalog] = useState<CatalogState[]>(() =>
    furnitureCatalog.map((c) => ({ ...c, enabled: c.defaultOn }))
  );
  const furniture: Furniture[] = catalog
    .filter((c) => c.enabled)
    .map(({ name, w, d, h, kind }) => ({ name, w, d, h, kind }));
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

  // 新しい提案が返ってきたら、選択中の案を1番目に戻す
  useEffect(() => {
    setSelected(0);
  }, [layouts]);

  // スマホ表示では生成後に提案リストまで自動スクロールする
  // (3Dビューは上部に固定表示されるので、案の切替アニメーションも見える)
  useEffect(() => {
    if (layouts.length === 0) return;
    if (!window.matchMedia("(max-width: 860px)").matches) return;
    document.getElementById("proposals")?.scrollIntoView({ behavior: "smooth" });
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
  const patchCatalog = (i: number, patch: Partial<CatalogState>) =>
    setCatalog((prev) => prev.map((c, j) => (j === i ? { ...c, ...patch } : c)));

  const occupancy = furnitureOccupancy(room, furniture);
  const activePreset = roomPresets.find(
    (p) => p.room.width === room.width && p.room.depth === room.depth
  );

  return (
    <div className="app">
      {/* スマホ用ヘッダー (PC表示では非表示。左パネルのタイトルと重複するため) */}
      <header className="mobile-header">
        <h1>RoomLayout Optimizer</h1>
        <p className="subtitle">家具配置の自動提案</p>
      </header>

      {/* 左: 入力パネル (ステップ3-2で編集可能に) */}
      <aside className="panel panel-left">
        <h1>RoomLayout Optimizer</h1>
        <p className="subtitle">一人暮らしワンルームの家具配置を自動提案</p>

        <h2>部屋の広さ</h2>
        <div className="preset-row">
          {roomPresets.map((p) => (
            <button
              key={p.label}
              type="button"
              className={`preset-button${activePreset?.label === p.label ? " selected" : ""}`}
              onClick={() => setRoom({ ...p.room })}
            >
              {p.label}
            </button>
          ))}
          {!activePreset && <span className="preset-custom">カスタム</span>}
        </div>
        <div className="field-row">
          <NumberField
            label="幅（mm）"
            value={room.width}
            onChange={(v) => setRoom((r) => ({ ...r, width: v }))}
          />
          <NumberField
            label="奥行（mm）"
            value={room.depth}
            onChange={(v) => setRoom((r) => ({ ...r, depth: v }))}
          />
        </div>

        <h2>窓とドア</h2>
        {openings.map((o, i) => (
          <div className="item-card" key={o.type}>
            <div className="item-head">
              <span className="item-name">
                {o.type === "window" ? "窓（南の壁・ベランダ側）" : "ドア（北の壁・玄関側）"}
              </span>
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
            {o.type === "window" && (
              <div className="field-row">
                <NumberField
                  label="高さ（mm）"
                  value={o.height ?? 2000}
                  onChange={(v) => patchOpening(i, { height: v })}
                />
                <NumberField
                  label="下端の高さ（mm）"
                  value={o.sill ?? 0}
                  onChange={(v) => patchOpening(i, { sill: v })}
                />
              </div>
            )}
            {o.type === "window" && (
              <p className="note">下端の高さ0mmで床まで開く掃き出し窓、900mm程度で腰窓になります。</p>
            )}
          </div>
        ))}

        <h2>家具</h2>
        <p className="note">
          チェックで出し入れできます。家具占有率{" "}
          <strong className={occupancy > 0.45 ? "occupancy-high" : undefined}>
            {Math.round(occupancy * 100)}%
          </strong>
          {occupancy > 0.45 ? "（窮屈です。家具を減らすか部屋を広くしてください）" : ""}
        </p>
        {catalog.map((c, i) => (
          <div className="item-card" key={c.kind}>
            <div className="item-head">
              <label className="catalog-toggle">
                <input
                  type="checkbox"
                  checked={c.enabled}
                  onChange={(e) => patchCatalog(i, { enabled: e.target.checked })}
                />
                <span className="item-name">{c.name}</span>
              </label>
            </div>
            {c.enabled && (
              <div className="field-row field-row-3">
                <NumberField
                  label="幅"
                  value={c.w}
                  onChange={(v) => patchCatalog(i, { w: v })}
                />
                <NumberField
                  label="奥行"
                  value={c.d}
                  onChange={(v) => patchCatalog(i, { d: v })}
                />
                <NumberField
                  label="高さ"
                  value={c.h}
                  onChange={(v) => patchCatalog(i, { h: v })}
                />
              </div>
            )}
          </div>
        ))}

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
        {layouts.length === 0 && !generating && (
          <div className="view-hint">条件を決めて「提案を生成」を押してください</div>
        )}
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
      <aside className="panel panel-right" id="proposals">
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
              <ScoreBar label="動線" value={s.flow} max={s.max.flow} />
              {s.max.tvSofa > 0 && (
                <ScoreBar label="TV-ソファ" value={s.tvSofa} max={s.max.tvSofa} />
              )}
              <ScoreBar label="開口部" value={s.openings} max={s.max.openings} />
              <ScoreBar label="壁付け・余白" value={s.wallMargin} max={s.max.wallMargin} />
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
            採点の根拠：視野角30〜40°（THX／SMPTE）、通路幅600mm／780mm（UR都市機構／国土交通省告示）、ソファ〜テーブル間隔300〜450mmなど、公的な数値基準に基づきます。家具占有率の評価は独自指標です。
          </p>
        )}
      </aside>

      {/* スマホ用: 画面下部に固定する生成ボタン (PC表示では非表示) */}
      <div className="mobile-generate-bar">
        <button
          className="generate-button"
          onClick={() => requestGenerate({ room, openings, furniture })}
          disabled={!canGenerate}
        >
          {generating ? "生成中…" : "提案を生成"}
        </button>
      </div>
    </div>
  );
}

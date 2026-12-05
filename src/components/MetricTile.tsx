import styles from "./MetricTile.module.css";
import type { Severity } from "../lib/format";

type Tone = Severity | "accent";

interface MetricTileProps {
  label: string;
  value: string;
  /** 副值：与 `value` 同一行、弱一档（「5 / 8」里的「/ 8」）。 */
  unit?: string;
  hint?: string;
  tone?: Tone;
  loading?: boolean;
  /** 0..1 的占比条（主卡用）；不给就不画。 */
  progress?: number;
  /** 主卡（占两列、字号更大）与次卡。 */
  size?: "lg" | "md";
}

const TONE_CLASS: Record<Tone, string> = {
  accent: "toneAccent",
  ok: "toneOk",
  warn: "toneWarn",
  crit: "toneCrit",
  unknown: "toneUnknown",
};

/**
 * 总览 KPI 磁贴：左侧色条表达状态，数值等宽，副文案补充判断依据。
 *
 * 两档尺寸：`lg` 是这一行的**主**指标（占两列、带占比条），`md` 是次级指标。
 * 数值字号按长度自动收一档 —— 「3 天 4 小时」这类长值在 27px 下会把磁贴撑成两行，
 * 四张卡的高度就不齐了（1100 宽下尤其明显）。
 */
export function MetricTile({
  label,
  value,
  unit,
  hint,
  tone = "unknown",
  loading,
  progress,
  size = "md",
}: MetricTileProps) {
  const compact = value.length > 6;
  return (
    <div
      className={`${styles.tile} ${styles[TONE_CLASS[tone]]} ${
        size === "lg" ? styles.large : ""
      }`}
      data-loading={loading ? "true" : undefined}
    >
      <span className={styles.label}>{label}</span>
      <span className={styles.valueRow}>
        <span className={compact ? styles.valueCompact : styles.value}>
          {loading ? "—" : value}
        </span>
        {unit && !loading ? <span className={styles.unit}>{unit}</span> : null}
      </span>
      {typeof progress === "number" ? (
        <span className={styles.meter} aria-hidden="true">
          <span
            className={styles.meterFill}
            style={{
              width: `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%`,
            }}
          />
        </span>
      ) : null}
      {hint ? <span className={styles.hint}>{hint}</span> : null}
    </div>
  );
}

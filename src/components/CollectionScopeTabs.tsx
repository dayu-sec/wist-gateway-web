import { t } from "../i18n";
import { FAMILY_SCOPES, type FamilyScopeId } from "./collectionFamilyGroups";
import styles from "./CollectionScopeTabs.module.css";

interface CollectionScopeTabsProps {
  value: FamilyScopeId;
  onChange: (scope: FamilyScopeId) => void;
  /** 每个大类下的面数（跟着页面上其它筛选一起算，口径由调用方定）。 */
  counts: ReadonlyMap<FamilyScopeId, number>;
  /** 有操作在提交时整组禁用（与页面上的其它筛选一致）。 */
  disabled?: boolean;
}

/**
 * 采集面的大类 tab（系统 / 服务）。
 *
 * 为什么抽出来：「采集授权」与「知识库 → 采集面」两个页面都要按同一个口径切
 * （服务面 = 跟着服务实例走的四个面），各写一份必然漂 —— 一处改文案、一处改配色。
 * 判定与顺序都在 `collectionFamilyGroups` 里，这里只管画。
 */
export function CollectionScopeTabs({
  value,
  onChange,
  counts,
  disabled = false,
}: CollectionScopeTabsProps) {
  return (
    <div
      className={styles.scopeTabs}
      role="tablist"
      aria-label={t("采集面大类", "Collection family scope")}
    >
      {FAMILY_SCOPES.map((scope) => {
        const active = value === scope.id;
        return (
          <button
            key={scope.id}
            type="button"
            role="tab"
            aria-selected={active}
            className={`${styles.scopeTab} ${active ? styles.scopeTabActive : ""}`}
            disabled={disabled}
            onClick={() => onChange(scope.id)}
          >
            {t(scope.labelZh, scope.labelEn)}
            <span className={styles.scopeTabCount}>
              {counts.get(scope.id) ?? 0}
            </span>
          </button>
        );
      })}
    </div>
  );
}

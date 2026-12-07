import type { KeyServiceView } from "../api";
import { keyServiceEndpointLines } from "../lib/keyService";
import styles from "./SubsystemAgentKeyServicesPage.module.css";

/** 折叠前最多显示几行端点；再多的折成「+N」，完整清单在单元格的 `title` 上。 */
const MAX_LINES = 2;

/**
 * 端点列的内容：一行一条端点，超过两行折成「+N」。
 *
 * 早先是把端点用「 · 」拼成一串塞在同一行：一台宿主发布 4 个端口，那一格就能到 500px，
 * 整张表被撑出横向滚动条，最右边的「操作」列直接被裁掉。列宽该由**最长的一条**决定，
 * 而不是由**有多少条**决定。两个关键服务页（机队列表 / 主机内 tab）共用这一份。
 */
export function KeyServiceEndpointsCell({
  service,
}: {
  service: KeyServiceView;
}) {
  const lines = keyServiceEndpointLines(service);
  const shown = lines.slice(0, MAX_LINES);
  const hidden = lines.slice(shown.length);
  return (
    <span className={styles.endpoints}>
      {shown.map((line, index) => (
        <span key={`${index}:${line}`} className={styles.endpointLine}>
          {line}
        </span>
      ))}
      {hidden.length > 0 ? (
        <>
          <span
            className={styles.endpointMore}
            title={hidden.join(" · ")}
          >
            +{hidden.length}
          </span>
          {/* 折叠掉的那几条也要能被读屏拿到，不能只活在鼠标悬浮里。 */}
          <span className={styles.srOnly}>{hidden.join(" · ")}</span>
        </>
      ) : null}
    </span>
  );
}

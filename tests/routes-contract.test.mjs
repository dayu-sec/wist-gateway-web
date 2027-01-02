// 路由与网关信息页的**源码守卫**：本仓没有组件渲染测试环境（无 jsdom），所以用读源码的方式
// 钉住两条容易在后续改动里被无声弄坏的决定：
//   1. `/control`（Agent 控制中心）已删 —— 路由、导航、面包屑都不该再提它；
//   2. 「网关信息」页的分界线：**对外地址只读**（由部署配置决定），**上送目标与启用开关可写**
//      （新装机没有生效工作，没这个开关就永远待命）。见 `docs/design/agent-uplink-enablement.md` §4.1。
// 参考范式：`tests/admin-token-bundle.test.mjs`（纯 node 脚本，失败即非零退出）。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => readFileSync(join(root, relative), "utf8");

const failures = [];
const check = (ok, message) => {
  if (!ok) failures.push(message);
};

const app = read("src/App.tsx");
const nav = read("src/components/SubsystemAdminTopNavigation.tsx");
const statusBar = read("src/components/AppStatusBar.tsx");
const infoPage = read("src/components/SubsystemGatewayInfoPage.tsx");
const layout = read("src/components/AppLayout.tsx");
const loginPage = read("src/components/LoginPage.tsx");
const readme = read("README.md");

// ── ① `/control` 已删 ────────────────────────────────────────────────────────
check(
  !app.includes('path="/control"'),
  "App.tsx 仍在注册 /control 路由（该页已删；未知路径由 `*` 兜底回首页）",
);
check(
  !nav.includes("/control"),
  "侧边栏仍在链接 /control（该页已删）",
);
check(
  !statusBar.includes('case "/control"'),
  "面包屑仍在描述 /control（该页已删）",
);
check(!readme.includes("`/control`"), "README 路由表仍有 /control");
check(
  !app.includes("SubsystemAgentControlCenterPage"),
  "App.tsx 仍在导入已删的控制中心页面组件",
);

// ── ② `/gateway-info` 落地，旧路名保留重定向 ──────────────────────────────────
check(
  app.includes('path="/gateway-info"') &&
    app.includes("<SubsystemGatewayInfoPage />"),
  "App.tsx 未把 /gateway-info 挂到 SubsystemGatewayInfoPage",
);
for (const legacy of ["/gateway-init", "/uplink", "/agent-init"]) {
  check(
    new RegExp(
      `path="${legacy}"[^>]*Navigate to="/gateway-info"`,
      "s",
    ).test(app),
    `${legacy} 应保留到 /gateway-info 的重定向（旧书签/外链不失效）`,
  );
}
check(
  nav.includes('to: "/gateway-info"'),
  "侧边栏未指向 /gateway-info",
);
check(
  statusBar.includes('case "/gateway-info"'),
  "面包屑缺少 /gateway-info 的 case（会显示「未知页面」）",
);

// ── ③ 节点配置页：接入地址（只读）+ 上送地址（只读，由部署配置决定）+ 接入上级 ──
//
// 上送地址/端口是 agent 实际连通的数据面入口，接口人必须在页面上直接看得到；
// 但它是**部署配置**（`[server] agent_uplink_port`）派生的，
// 不入库、管理面不可写 —— 配置在就能自动重建。
check(
  !infoPage.includes("useSetAgentUplink") &&
    !infoPage.includes("setAgentUplink") &&
    !infoPage.includes("<form"),
  "节点配置页不应提供上送设置的写入口（它由部署配置决定，不入库）",
);
check(
  !infoPage.includes("useSetAgentAdvertiseUrl"),
  "节点配置页引用了对外地址的写接口 hook（那一项只读，由部署配置决定）",
);
check(
  infoPage.includes("上送地址"),
  "节点配置页必须展示上送地址（只读）",
);
check(
  infoPage.includes("useAgentUplink"),
  "节点配置页必须读取上送目标（GET /admin/agent/uplink）才能显示当前地址",
);
check(
  !infoPage.includes("修改上送设置") && !infoPage.includes("gateway-info-uplink"),
  "节点配置页不应再包含「修改上送设置」表单卡片（上送目标改为配置派生、只读）",
);
check(
  !infoPage.includes("上送开关") && !infoPage.includes("AGENT_UPLINK_ENABLED"),
  "节点配置页不应展示上送开关（部署级开关已取消）",
);
check(
  infoPage.includes("AGENT_UPLINK_PORT"),
  "节点配置页应告诉接口人上送目标改哪里（栈变量 AGENT_UPLINK_PORT）",
);

// ── ④ 页面名与组件名一起归位（别再出现旧页名）────────────────────────────────
check(
  infoPage.includes("节点配置"),
  "节点配置页缺少页名「节点配置」（路由 /gateway-info 的 h1 应与菜单一致）",
);
check(
  !readme.includes("/gateway-init` | Gateway 初始化"),
  "README 路由表仍把 /gateway-init 写成当前路由",
);

// ── ⑤ `/knowledge`（知识库）落地：路由 / 导航 / 面包屑 / README 四处一致 ────────
// 这四处任缺一处，知识库就会变成「有接口但没入口」，而那正是它当初被提出来的原因。
check(
  app.includes('path="/knowledge"') &&
    app.includes("<SubsystemKnowledgePage />"),
  "App.tsx 未把 /knowledge 挂到 SubsystemKnowledgePage",
);
check(
  nav.includes('to: "/knowledge"'),
  "侧边栏未指向 /knowledge（知识库就没有入口了）",
);
check(
  statusBar.includes('case "/knowledge"'),
  "面包屑缺少 /knowledge 的 case（会显示「未知页面」）",
);
check(
  readme.includes("`/knowledge`"),
  "README 路由表缺少 /knowledge",
);

// ── ⑤b 授权页：采集面与调查面两个 tab，四处都要一致 ────────────────────────
check(
  app.includes('path="/collection-grants"') &&
    app.includes("<SubsystemAuthorizationPage />"),
  "App.tsx 未把 /collection-grants 挂到 SubsystemAuthorizationPage",
);
check(
  app.includes('path="/authorization"'),
  "App.tsx 缺少 /authorization 兼容路由（旧书签会落到首页）",
);
check(
  nav.includes('to: "/collection-grants"'),
  "侧边栏未指向 /collection-grants（授权就没有入口）",
);
check(
  readme.includes("`/collection-grants`"),
  "README 路由表缺少 /collection-grants",
);
check(
  read("src/components/SubsystemAuthorizationPage.tsx").includes(
    "InvestigationGrantsPanel",
  ),
  "授权页没有挂上调查授权 tab（两个授权轴要能在一页里找到）",
);
// ④ 工作授权页的「任务知识更新」tab：全机队一次对齐，不能退化成逐台操作。
const authorizationPage = read("src/components/SubsystemAuthorizationPage.tsx");
const taskUpdatePanel = read("src/components/KnowledgeTaskUpdatePanel.tsx");
check(
  authorizationPage.includes("task-update") &&
    authorizationPage.includes("KnowledgeTaskUpdatePanel") &&
    authorizationPage.includes("任务知识更新"),
  "工作授权页缺少「任务知识更新」tab（或未挂 KnowledgeTaskUpdatePanel）",
);
check(
  taskUpdatePanel.includes("useReconcileKnowledgeLocks") &&
    /reconcile\.mutate\(\s*\{\s*dryRun:\s*false,\s*allowExpand\s*\}/.test(
      taskUpdatePanel,
    ) &&
    taskUpdatePanel.includes("runUpdate(false)") &&
    taskUpdatePanel.includes("runUpdate(true)") &&
    taskUpdatePanel.includes("确认范围扩张并更新") &&
    !taskUpdatePanel.includes("预演更新"),
  "任务知识更新 tab 必须直接调用全机队对齐，并给范围扩张留显式确认入口",
);
check(
  readme.includes("任务知识更新"),
  "README 路由表缺少 /collection-grants 的「任务知识更新」tab 说明",
);
check(
  taskUpdatePanel.includes("useAgentWorks") &&
    taskUpdatePanel.includes("各 Agent 汇总") &&
    taskUpdatePanel.includes("agentDeviationSummary") &&
    taskUpdatePanel.includes("buildAgentLinkWork") &&
    taskUpdatePanel.includes("/link"),
  "任务知识更新 tab 必须按 Agent 实例汇总工作与偏离，并链接到该 Agent 工作状态页",
);
check(
  !read("src/components/SubsystemKnowledgePage.tsx").includes(
    "knowledge-locks",
  ),
  "知识库页不应再保留「锁在旧版目录的工作」卡片（已移到工作授权 tab）",
);

// ── ⑤c 自定义采集目录（`ApplicationLog` 面）：路由 / tab / 面包屑 / README 一致 ──
//
// 这一页是按**机器**配的（不是侧边栏项），所以只看四处：App 路由、AgentFeatureNav 的 tab、
// 状态条的面包屑、README；漏一处就是“有接口没入口”或“当前页认不出来”。
const featureNav = read("src/components/AgentFeatureNav.tsx");
check(
  app.includes('path="/agents/:agentId/log-sources"') &&
    app.includes("<SubsystemAgentLogSourcesPage />"),
  "App.tsx 未把 /agents/:agentId/log-sources 挂到 SubsystemAgentLogSourcesPage",
);
check(
  featureNav.includes('"log-sources"'),
  "AgentFeatureNav 缺少 log-sources tab（采集目录没有入口）",
);
check(
  statusBar.includes('matchPath("/agents/:agentId/log-sources"'),
  "面包屑缺少 /agents/:agentId/log-sources（会显示「未知页面」）",
);
check(
  readme.includes("`/agents/:agentId/log-sources`"),
  "README 路由表缺少 /agents/:agentId/log-sources",
);
check(
  read("src/components/SubsystemAgentLogSourcesPage.tsx").includes(
    "useCustomLogSources",
  ),
  "自定义采集目录页未接上 useCustomLogSources（页面会恒空）",
);

// ── ⑤d 单机「链接」页：agentd 的工作/任务与按 Agent 对齐按钮 ──────────────────
//
// 页面按机器展示，入口是 AgentFeatureNav 的 link tab，不在侧边栏；仍要钉住关键接线：
// 面板要挂进链接页，且对齐按钮必须带 agent_id 过滤（不然会误对齐整支机队）。
const linkPage = read("src/components/SubsystemAgentLinkPage.tsx");
const workTasksPanel = read("src/components/SubsystemAgentWorkTasksPanel.tsx");
check(
  linkPage.includes("<SubsystemAgentWorkTasksPanel"),
  "链接页没有挂上「工作与任务」面板（agentd 的工作/任务看不到）",
);
check(
  workTasksPanel.includes("useReconcileKnowledgeLocks") &&
    workTasksPanel.includes("dryRun: false") &&
    /reconcile\.mutate\(\{\s*dryRun:\s*false,\s*agentId\s*\}\)/.test(
      workTasksPanel,
    ),
  "工作与任务面板的更新任务按钮必须按 agentId 过滤（不能更新整支机队）",
);
check(
  workTasksPanel.includes("更新任务") &&
    workTasksPanel.includes("撤销历史任务"),
  "工作与任务面板缺少「更新任务」或「撤销历史任务」按钮",
);
// 「链接」tab 改名「工作状态」且排第一（用户可见序）。
const linkTabIndex = featureNav.indexOf('key: "link"');
const metricsTabIndex = featureNav.indexOf('key: "metrics"');
check(
  linkTabIndex !== -1 &&
    metricsTabIndex !== -1 &&
    linkTabIndex < metricsTabIndex &&
    featureNav.includes('"工作状态"'),
  "AgentFeatureNav 应将「工作状态」放在第一位（在主机指标之前）",
);

// ── ⑥ 侧边栏每一项都要有面包屑：漏一条就落到 default 的「未知页面」─────────────
// 之前是逐条手写 check（/gateway-info、/knowledge 各一条），新加页面时照样会漏 ——
// /gwlinkd 就是这样在状态条上写着「监控 / 未知页面」的。这里改成从导航
// 源码里取全部 `to:` 反查：以后新增页面，只要忘了在 AppStatusBar 里补 case 就会失败。
const navRoutes = [...nav.matchAll(/to: "(\/[^"]*)"/g)].map((match) => match[1]);
check(navRoutes.length >= 10, "没能从侧边栏源码里解析出导航项（正则可能已与 JSX 写法漂移）");
for (const route of navRoutes) {
  const casePath = route === "/" ? 'case "/"' : `case "${route}"`;
  check(
    statusBar.includes(casePath),
    `面包屑缺少 ${route} 的 case（会显示「未知页面」）`,
  );
}
// 分组也要对：面包屑的首段来自 section，写错分组时页面标题对、归属却错了。
//
// 2026-12-26：导航改为**二级** —— 顶部一级三档（agentd / 灯塔 / 节点）切换，
// 左侧只显示当前档的二级菜单；面包屑首段与顶部当前档必须与侧边栏一致。
const NAV_GROUPS = [
  {
    section: "agentd",
    routes: [
      "/",
      "/hosts",
      "/key-services",
      "/discovery-snapshot",
      "/pipeline",
      "/logs",
      "/commands",
      "/collection-grants",
      "/install",
      "/upgrade",
      "/certificates",
      "/harvest",
      "/approvals",
      "/knowledge",
    ],
  },
  { section: "lighthouse", routes: ["/light-probes", "/light-authorizations"] },
  {
    section: "node",
    routes: ["/gwlinkd", "/gateway-info", "/link-upstream", "/install-package"],
  },
];

// 顶部一级导航：三档都要有，且切换入口在状态条（顶栏）上。
const navigation = read("src/lib/navigation.ts");
for (const label of ["agentd", "灯塔", "节点"]) {
  check(
    navigation.includes(label),
    `一级导航缺少「${label}」分类`,
  );
}
check(
  statusBar.includes("consoleSections") &&
    statusBar.includes("navSectionEntry") &&
    statusBar.includes("sectionTabs"),
  "顶栏缺少一级导航三档切换（agentd / 灯塔 / 节点）",
);
check(
  nav.includes("navSectionOfPath") &&
    nav.includes("navItemsBySection"),
  "侧边栏必须按当前一级分类只展示对应二级菜单",
);

for (const { section, routes } of NAV_GROUPS) {
  for (const route of routes) {
    const pattern =
      route === "/"
        ? new RegExp(`case "/":[\\s\\S]{0,200}?section: "${section}"`)
        : new RegExp(`case "${route}":[\\s\\S]{0,200}?section: "${section}"`);
    check(pattern.test(statusBar), `${route} 应归「${section}」组（与侧边栏一致）`);
  }
}

// ── ⑥b /certificates（客户端证书）：路由 / 导航 / 面包屑 / README 四处一致 ──────
// 证书页回答「证书什么时候到期 / 更新是否成功」，漏一处入口就等于功能不存在。
const certificatesPage = read(
  "src/components/SubsystemAgentCertificatesPage.tsx",
);
check(
  app.includes('path="/certificates"') &&
    app.includes("<SubsystemAgentCertificatesPage />"),
  "App.tsx 未把 /certificates 挂到 SubsystemAgentCertificatesPage",
);
check(
  nav.includes('to: "/certificates"'),
  "侧边栏未指向 /certificates（证书页没有入口）",
);
check(
  statusBar.includes('case "/certificates"'),
  "面包屑缺少 /certificates 的 case（会显示「未知页面」）",
);
check(
  readme.includes("`/certificates`"),
  "README 路由表缺少 /certificates",
);
check(
  certificatesPage.includes("useAllRegisteredAgents") &&
    certificatesPage.includes("credentialExpiresAt") &&
    certificatesPage.includes("useBatchRefreshAgentCredentials"),
  "证书页必须显示到期时间，并接入续期入口",
);

// ── ⑦ 登录页与首页分离 / 退出登录 / 代理模式下隐藏维护授权页 ──────────────────
// 未经登录（无令牌）不得渲染侧边栏与首页壳；退出必须清令牌并丢弃查询缓存；
// 中心托管（代理）模式下维护授权入口与直接访问都要被收起来。
check(
  /if\s*\(!hasToken\)\s*return\s*<LoginPage\s*\/>/.test(layout),
  "AppLayout 在无令牌时必须直接渲染独立 LoginPage（不能渲染首页壳）",
);
check(
  layout.indexOf("<LoginPage") !== -1 &&
    layout.indexOf("<Outlet />", layout.indexOf("<LoginPage")) !== -1,
  "AppLayout 的壳与 Outlet 必须位于登录检查之后",
);
check(
  loginPage.includes("setAdminApiToken") &&
    loginPage.includes("isConsoleProxyMode") &&
    loginPage.includes("centerReturnPath"),
  "LoginPage 必须支持直连/代理模式并提交令牌",
);
check(
  /const handleLogout = \(\) => \{[\s\S]{0,200}?clearAdminApiToken\(\);[\s\S]{0,120}?queryClient\.removeQueries\(\);/.test(
    statusBar,
  ),
  "退出登录必须先清令牌再丢弃查询缓存（否则下一个登录会看到旧缓存）",
);
check(
  /hasToken\s*&&\s*!isConsoleProxyMode\(\)[\s\S]{0,300}?to="\/maintenance-grants"/.test(
    statusBar,
  ),
  "中心托管（代理）模式下顶栏不应显示维护授权入口",
);
check(
  /function MaintenanceGrantsRoute\(\)\s*\{[\s\S]{0,240}?isConsoleProxyMode\(\)[\s\S]{0,120}?<Navigate to="\/" replace \/>/.test(
    app,
  ),
  "代理模式下直接访问 /maintenance-grants 应重定向回首页",
);

if (failures.length > 0) {
  for (const message of failures) console.error(`FAIL: ${message}`);
  process.exit(1);
}
console.log("routes contract test passed");

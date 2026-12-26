// 可选运行态配置（静态部署覆盖用）。默认不改变控制台行为；
// 灯塔独立部署（wist-light-stack）由站点 nginx 覆盖 /console-config.js 返回
// `window.__WIST_GATEWAY_CONSOLE__ = { sections: ["lighthouse"] }` 以关闭 agentd / 节点页面。
window.__WIST_GATEWAY_CONSOLE__ = window.__WIST_GATEWAY_CONSOLE__ || {};

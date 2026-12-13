export const COMPONENT_RESOURCES = {
  "graph-layout": { file: "graph-layout.js", global: "sandTableGraphLayout" },
  "pdf-worker": { file: "pdf-worker.js", global: "pdfjsWorker" },
  "pdf-api": { file: "pdf-api.js", global: "sandTablePdf" },
  charts: { file: "charts.js", global: "sandTableChart" },
  lens: { file: "lens.js", global: "sandTableLens", react: true },
  compare: { file: "compare.js", global: "sandTableCompare", react: true },
  "context-views": {
    file: "context-views.js",
    global: "sandTableContextViews",
    react: true,
  },
  "media-views": {
    file: "media-views.js",
    global: "sandTableMediaViews",
    react: true,
  },
} as const;

export type ComponentResource = keyof typeof COMPONENT_RESOURCES;
export const COMPONENT_RESOURCE_MIME = "text/javascript";

export function componentResourceUri(name: ComponentResource): string {
  if (!Object.hasOwn(COMPONENT_RESOURCES, name))
    throw Error("这个组件资源未注册。");
  return "ui://sand-table/chunks/" + COMPONENT_RESOURCES[name].file;
}

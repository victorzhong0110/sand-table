import { getMeta, type Db } from "./db.ts";
import { readOnly } from "./read.ts";
import { toObjectRow } from "./rows.ts";

// 仅供可信发布端调用。表格读取不依赖任何一处展示。
export function publicationInput(
  db: Db,
  workspace: string,
  sourceId: string,
  placement?: { boardId: string; presentationId: string; chartId: string },
) {
  return readOnly(db, () => {
    const unavailable = () => {
      throw Error("无法核对发布范围。");
    };
    if (getMeta(db, "workspace_id") !== workspace) return unavailable();
    function object(id: string, type: string) {
      const row = db
        .prepare(
          "SELECT * FROM objects WHERE id=? AND type=? AND deleted_rev IS NULL",
        )
        .get(id, type);
      if (!row) return unavailable();
      return toObjectRow(row);
    }
    const table = object(sourceId, "base.table");
    if (table.typeVersion !== 2) return unavailable();
    if (!placement) return { table };
    const { boardId, presentationId, chartId } = placement;
    object(boardId, "base.board");
    const chart = object(chartId, "base.chart");
    const display = db
      .prepare(
        "SELECT version FROM presentations WHERE id=? AND board_id=? AND object_id=? AND deleted_rev IS NULL",
      )
      .get(presentationId, boardId, chartId);
    const links = db
      .prepare(
        "SELECT target_id,status FROM relations WHERE source_id=? AND kind='base.data_source' AND deleted_rev IS NULL",
      )
      .all(chartId);
    // 动态联动筛选没有可靠的离线等价物，不能用整表代替。
    const filtered = db
      .prepare(
        "SELECT 1 FROM relations WHERE target_id IN (?,?) AND kind='base.filters' AND deleted_rev IS NULL",
      )
      .get(sourceId, chartId);
    if (
      !display ||
      chart.typeVersion !== 2 ||
      links.length !== 1 ||
      links[0].target_id !== sourceId ||
      links[0].status !== "confirmed" ||
      filtered
    )
      return unavailable();
    return {
      table,
      chart,
      revision: Number(getMeta(db, "revision")),
      placementVersion: Number(display.version),
    };
  });
}

import { getMeta, type Db } from "./db.ts";
import { CommandError } from "./errors.ts";
import { readOnly } from "./read.ts";

export type CommentEntry = {
  id: string;
  rootId: string;
  parentId: string | null;
  scope: "object" | "presentation";
  presentationId: string | null;
  originalRemoved: boolean;
  targetRemoved: boolean;
  removed: boolean;
  threadRemoved: boolean;
  body: string;
  resolved: boolean;
  version: number;
  createdAt: number;
  createdBy: string;
};

export function readCommentCounts(db: Db, boardId: string) {
  return readOnly(db, () => {
    const rows = db
      .prepare(
        `WITH RECURSIVE threads(presentationId, commentId) AS (
         SELECT p.id, r.source_id FROM presentations p
         JOIN relations r ON r.target_id = p.object_id AND r.kind = 'base.comments_on'
         WHERE p.board_id = ? AND p.deleted_rev IS NULL AND r.deleted_rev IS NULL
           AND (json_extract(r.attributes, '$.presentationId') IS NULL
             OR json_extract(r.attributes, '$.presentationId') = p.id)
         UNION
         SELECT t.presentationId, r.source_id FROM threads t
         JOIN relations r ON r.target_id = t.commentId AND r.kind = 'base.reply_to'
         WHERE r.deleted_rev IS NULL
       )
       SELECT t.presentationId, COUNT(*) AS count FROM threads t
       JOIN objects c ON c.id = t.commentId AND c.type = 'base.comment'
       WHERE c.deleted_rev IS NULL AND COALESCE(json_extract(c.data, '$.resolved'), 0) <> 1
       GROUP BY t.presentationId`,
      )
      .all(boardId);
    return {
      revision: Number(getMeta(db, "revision")),
      counts: Object.fromEntries(
        rows.map((row) => [String(row.presentationId), Number(row.count)]),
      ),
    };
  });
}

export function readComments(
  db: Db,
  objectId: string,
  presentationId?: string,
  page?: { offset: number; revision?: number },
) {
  return readOnly(db, () => {
    const revision = Number(getMeta(db, "revision"));
    if (
      page &&
      (!Number.isSafeInteger(page.offset) ||
        page.offset < 0 ||
        (page.offset > 0 && page.revision === undefined))
    )
      throw new CommandError(
        "INVALID_DATA",
        "续读讨论时需要上页修订号与有效偏移量。",
      );
    if (page?.revision !== undefined && page.revision !== revision)
      throw new CommandError(
        "VERSION_CONFLICT",
        "讨论或项目已变化，请从第一页重新读取。",
      );
    const limit = page ? 20 : 200;
    const target = db
      .prepare(
        "SELECT version, deleted_rev AS removed FROM objects WHERE id = ?",
      )
      .get(objectId);
    if (!target || (page && target.removed !== null))
      throw new CommandError("NOT_FOUND", "找不到评论所附的对象。", null);
    if (
      presentationId &&
      !db
        .prepare(
          "SELECT 1 FROM presentations WHERE id = ? AND object_id = ? AND (? = 0 OR deleted_rev IS NULL)",
        )
        .get(presentationId, objectId, page ? 1 : 0)
    )
      throw new CommandError("NOT_FOUND", "此展示不属于评论所附的对象。", null);
    const rows = db
      .prepare(
        `WITH RECURSIVE owners AS (
         SELECT r.* FROM relations r
         WHERE r.kind IN ('base.comments_on', 'base.reply_to')
           AND (r.deleted_rev IS NULL OR (
             r.cascade_object_id IN (r.target_id, r.source_id) AND NOT EXISTS (
               SELECT 1 FROM relations live WHERE live.source_id = r.source_id
                 AND live.kind IN ('base.comments_on', 'base.reply_to') AND live.deleted_rev IS NULL
             )
           ))
       ), roots AS (
         SELECT r.source_id AS id,
           json_extract(r.attributes, '$.presentationId') AS presentationId,
           (p.id IS NULL OR p.deleted_rev IS NOT NULL) AS placementRemoved,
           (r.deleted_rev IS NOT NULL OR c.deleted_rev IS NOT NULL) AS threadRemoved
         FROM owners r
         JOIN objects c ON c.id = r.source_id AND c.type = 'base.comment'
         LEFT JOIN presentations p
           ON p.id = json_extract(r.attributes, '$.presentationId') AND p.object_id = r.target_id
         WHERE r.kind = 'base.comments_on' AND r.target_id = ?
           AND (json_extract(r.attributes, '$.presentationId') IS NULL
             OR p.id = ? OR p.id IS NULL OR p.deleted_rev IS NOT NULL)
       ), tree(rootId, id, parentId, threadRemoved) AS (
         SELECT DISTINCT id, id, NULL, threadRemoved FROM roots
         UNION
         SELECT t.rootId, r.source_id, t.id,
           (t.threadRemoved OR r.deleted_rev IS NOT NULL OR c.deleted_rev IS NOT NULL)
         FROM tree t
         JOIN owners r ON r.target_id = t.id AND r.kind = 'base.reply_to'
         JOIN objects c ON c.id = r.source_id AND c.type = 'base.comment'
         LIMIT ?
       )
       SELECT c.id, t.rootId, t.parentId, roots.presentationId, roots.placementRemoved,
         t.threadRemoved,
         c.deleted_rev IS NOT NULL AS removed,
         CASE WHEN c.deleted_rev IS NULL THEN json_extract(c.data, '$.body') ELSE '' END AS body,
         json_extract(c.data, '$.resolved') AS resolved,
         c.version, c.created_at AS createdAt, c.created_by AS createdBy
       FROM tree t JOIN roots ON roots.id = t.rootId
       JOIN objects c ON c.id = t.id
       WHERE ?=0 OR (t.threadRemoved=0 AND (roots.presentationId IS NULL OR roots.placementRemoved=0))
       ORDER BY c.created_at, c.id LIMIT ? OFFSET ?`,
      )
      .all(
        objectId,
        presentationId ?? null,
        page ? -1 : 201,
        page ? 1 : 0,
        limit + 1,
        page?.offset ?? 0,
      );
    const targetRemoved = target.removed !== null;
    const entries = rows.slice(0, limit).map((row): CommentEntry => ({
      id: String(row.id),
      rootId: String(row.rootId),
      parentId: row.parentId ? String(row.parentId) : null,
      scope: row.presentationId ? "presentation" : "object",
      presentationId: row.presentationId ? String(row.presentationId) : null,
      originalRemoved: Boolean(row.presentationId && row.placementRemoved),
      targetRemoved,
      removed: Boolean(row.removed),
      threadRemoved: Boolean(row.threadRemoved),
      body: typeof row.body === "string" ? row.body : "",
      resolved: row.resolved === 1,
      version: Number(row.version),
      createdAt: Number(row.createdAt),
      createdBy: String(row.createdBy),
    }));
    return {
      revision: Number(getMeta(db, "revision")),
      targetVersion: Number(target.version),
      targetRemoved,
      entries,
      truncated: rows.length > limit,
    };
  });
}

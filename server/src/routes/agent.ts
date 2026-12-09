import { z } from "zod";

import { canReadDoc, canWriteDoc } from "../authz";
import { generateRoomId, generateRoomKey } from "../crypto";
import { query, withTransaction } from "../db";
import { HttpError } from "../errors";
import { requireUser } from "../guards";
import {
  decryptScene,
  encryptScene,
  getSceneVersion,
  type SceneElement,
} from "../scene";

import type { FastifyInstance } from "fastify";

const docIdParams = z.object({ id: z.string().uuid() });

const elementSchema = z.record(z.unknown());

const elementsSchema = z.object({
  elements: z.array(elementSchema).max(5000),
  mode: z.enum(["replace", "merge"]).optional(),
  baseVersion: z.number().int().nonnegative().nullable().optional(),
});

const deleteSchema = z.object({ ids: z.array(z.string()).min(1).max(5000) });

type ElementRow = Record<string, unknown>;

const summarise = (elements: ElementRow[]) =>
  elements.map((element) => ({
    id: typeof element.id === "string" ? element.id : undefined,
    type: element.type,
    x: element.x,
    y: element.y,
    width: element.width,
    height: element.height,
    text: typeof element.text === "string" ? element.text : undefined,
    isDeleted: element.isDeleted === true,
  }));

const readScene = async (docId: string, roomKey: string) => {
  const { rows } = await query<{ blob: string; scene_version: number }>(
    "select blob, scene_version from doc_scenes where doc_id = $1",
    [docId],
  );
  const row = rows[0];
  if (!row) {
    return { elements: [] as SceneElement[], sceneVersion: 0 };
  }
  return {
    elements: decryptScene(roomKey, row.blob),
    sceneVersion: Number(row.scene_version),
  };
};

/** Merge by element id; incoming elements win, absent ones are kept. */
const mergeElements = (
  existing: readonly SceneElement[],
  incoming: readonly SceneElement[],
) => {
  const byId = new Map<string, SceneElement>();
  const order: string[] = [];
  const push = (element: SceneElement, replace: boolean) => {
    const id = typeof element.id === "string" ? element.id : undefined;
    if (!id) {
      order.push(`anon:${order.length}`);
      byId.set(`anon:${order.length}`, element);
      return;
    }
    if (!byId.has(id)) {
      order.push(id);
    }
    if (replace || !byId.has(id)) {
      byId.set(id, element);
    }
  };
  for (const element of existing) {
    push(element, false);
  }
  for (const element of incoming) {
    push(element, true);
  }
  return order.map((key) => byId.get(key)!);
};

const persistScene = async ({
  docId,
  roomKey,
  elements,
  baseVersion,
  enforceBaseVersion,
}: {
  docId: string;
  roomKey: string;
  elements: SceneElement[];
  baseVersion?: number | null;
  enforceBaseVersion: boolean;
}) => {
  const sceneVersion = getSceneVersion(elements);
  const blob = encryptScene(roomKey, elements);

  return withTransaction(async (client) => {
    const existing = await client.query<{ scene_version: number }>(
      "select scene_version from doc_scenes where doc_id = $1 for update",
      [docId],
    );
    const current = existing.rows[0];
    if (enforceBaseVersion && current && baseVersion != null) {
      if (Number(current.scene_version) !== baseVersion) {
        throw new HttpError(
          409,
          "Scene version conflict",
          "scene_version_conflict",
        );
      }
    }

    await client.query(
      `insert into doc_scenes (doc_id, scene_version, blob, updated_at)
       values ($1, $2, $3, now())
       on conflict (doc_id) do update
         set scene_version = excluded.scene_version,
             blob = excluded.blob,
             updated_at = now()`,
      [docId, sceneVersion, blob],
    );
    await client.query(
      "update documents set scene_version = $2, updated_at = now() where id = $1",
      [docId, sceneVersion],
    );

    return sceneVersion;
  });
};

export const registerAgentRoutes = (app: FastifyInstance) => {
  app.get("/agent/boards", async (req) => {
    const user = requireUser(req);
    const { rows } = await query(
      `select d.id, d.title, d.is_public, d.public_edit, d.scene_version,
              d.created_at, d.updated_at,
              case when d.owner_id = $1 then 'owner' else m.role end as role
       from documents d
       left join doc_members m on m.doc_id = d.id and m.user_id = $1
       where d.owner_id = $1 or m.user_id is not null
       order by d.updated_at desc`,
      [user.id],
    );
    return rows;
  });

  app.post("/agent/boards", async (req) => {
    const user = requireUser(req);
    const body = z
      .object({
        title: z.string().max(200).optional(),
        elements: z.array(elementSchema).max(5000).optional(),
      })
      .parse(req.body ?? {});

    const title = (body.title ?? "Untitled").trim() || "Untitled";
    const { rows } = await query<{
      id: string;
      title: string;
      room_id: string;
      room_key: string;
    }>(
      `insert into documents (owner_id, owner_email, title, room_id, room_key)
       values ($1, $2, $3, $4, $5)
       returning id, title, room_id, room_key`,
      [user.id, user.email, title, generateRoomId(), generateRoomKey()],
    );
    const doc = rows[0];

    if (body.elements && body.elements.length > 0) {
      await persistScene({
        docId: doc.id,
        roomKey: doc.room_key,
        elements: body.elements as SceneElement[],
        enforceBaseVersion: false,
      });
    }

    return {
      id: doc.id,
      title: doc.title,
      room_id: doc.room_id,
      url: `/d/${doc.id}`,
    };
  });

  app.get("/agent/boards/:id", async (req) => {
    const user = requireUser(req);
    const { id } = docIdParams.parse(req.params);
    const access = await canReadDoc(user, id);
    if (!access) {
      throw new HttpError(404, "Board not found");
    }
    const querySchema = z.object({
      summary: z.enum(["0", "1"]).optional(),
    });
    const { summary } = querySchema.parse(req.query);

    const { elements, sceneVersion } = await readScene(
      id,
      access.doc.room_key,
    );
    const { rows } = await query<{ title: string; updated_at: string }>(
      "select title, updated_at from documents where id = $1",
      [id],
    );

    return {
      id,
      title: rows[0]?.title ?? "Untitled",
      sceneVersion,
      updatedAt: rows[0]?.updated_at,
      role: access.role,
      count: elements.length,
      ...(summary === "1"
        ? { elements: summarise(elements) }
        : { elements }),
    };
  });

  app.put(
    "/agent/boards/:id/scene",
    { config: { rateLimit: { max: 240, timeWindow: "1 minute" } } },
    async (req) => {
      const user = requireUser(req);
      const { id } = docIdParams.parse(req.params);
      const access = await canWriteDoc(user, id);
      if (!access) {
        throw new HttpError(403, "You cannot edit this board");
      }
      const body = elementsSchema.parse(req.body);
      const mode = body.mode ?? "replace";

      let elements = body.elements as SceneElement[];
      if (mode === "merge") {
        const current = await readScene(id, access.doc.room_key);
        elements = mergeElements(current.elements, elements);
      }

      const sceneVersion = await persistScene({
        docId: id,
        roomKey: access.doc.room_key,
        elements,
        baseVersion: body.baseVersion,
        enforceBaseVersion: body.baseVersion != null,
      });

      return { id, sceneVersion, count: elements.length };
    },
  );

  app.delete("/agent/boards/:id/elements", async (req) => {
    const user = requireUser(req);
    const { id } = docIdParams.parse(req.params);
    const access = await canWriteDoc(user, id);
    if (!access) {
      throw new HttpError(403, "You cannot edit this board");
    }
    const { ids } = deleteSchema.parse(req.body);
    const remove = new Set(ids);

    const current = await readScene(id, access.doc.room_key);
    const remaining = current.elements.filter(
      (element) => typeof element.id !== "string" || !remove.has(element.id),
    );

    const sceneVersion = await persistScene({
      docId: id,
      roomKey: access.doc.room_key,
      elements: remaining,
      enforceBaseVersion: false,
    });

    return {
      id,
      sceneVersion,
      removed: current.elements.length - remaining.length,
      count: remaining.length,
    };
  });
};

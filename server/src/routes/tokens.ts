import { z } from "zod";

import {
  createApiToken,
  deleteApiToken,
  listApiTokens,
} from "../auth/apiTokens";
import { requireUser } from "../guards";

import type { FastifyInstance } from "fastify";

const nameSchema = z.object({ name: z.string().max(80).optional() });

export const registerTokenRoutes = (app: FastifyInstance) => {
  app.get("/auth/tokens", async (req) => {
    const user = requireUser(req);
    return listApiTokens(user.id);
  });

  app.post("/auth/tokens", async (req) => {
    const user = requireUser(req);
    const body = nameSchema.parse(req.body ?? {});
    return createApiToken(user.id, body.name?.trim() || "mcp");
  });

  app.delete("/auth/tokens/:id", async (req) => {
    const user = requireUser(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    await deleteApiToken(user.id, id);
    return { ok: true };
  });
};

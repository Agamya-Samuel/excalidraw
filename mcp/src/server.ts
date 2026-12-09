import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { ApiError, apiRequest, type ApiConfig } from "./client.js";
import { buildDiagram } from "./elements.js";

const text = (value: unknown) => ({
  content: [
    { type: "text" as const, text: JSON.stringify(value, null, 2) },
  ],
});

const elementSchema = z.record(z.unknown());

const run = async <T>(fn: () => Promise<T>) => {
  try {
    return text(await fn());
  } catch (error) {
    const message =
      error instanceof ApiError
        ? `Excalidraw API ${error.status}: ${error.message}`
        : error instanceof Error
        ? error.message
        : String(error);
    return {
      isError: true,
      content: [{ type: "text" as const, text: message }],
    };
  }
};

type Board = {
  id: string;
  title: string;
  role?: string;
  scene_version?: number;
  updated_at?: string;
};

export const createServer = (config: ApiConfig): McpServer => {
  const server = new McpServer({
    name: "excalidraw-cloud",
    version: "0.1.0",
  });

  const boardUrl = (id: string) => `${config.baseUrl}/d/${id}`;

  server.registerTool(
    "list_boards",
    {
      title: "List boards",
      description:
        "List the Excalidraw boards the configured token can access, newest first.",
      inputSchema: {},
    },
    () =>
      run(async () => {
        const boards =
          await apiRequest<Board[]>(config, "/agent/boards");
        return boards.map((board) => ({
          ...board,
          url: boardUrl(board.id),
        }));
      }),
  );

  server.registerTool(
    "create_board",
    {
      title: "Create board",
      description: "Create a new empty Excalidraw board.",
      inputSchema: {
        title: z.string().optional().describe("Board title"),
      },
    },
    ({ title }) =>
      run(async () => {
        const board = await apiRequest<{ id: string; title: string }>(
          config,
          "/agent/boards",
          { method: "POST", body: { title: title ?? "Untitled" } },
        );
        return { ...board, url: boardUrl(board.id) };
      }),
  );

  server.registerTool(
    "read_board",
    {
      title: "Read board",
      description:
        "Read a board's elements. Returns a compact summary (ids, types, positions, labels) by default.",
      inputSchema: {
        boardId: z.string().describe("Board id"),
        summary: z
          .boolean()
          .optional()
          .describe("Return a compact summary instead of raw elements (default true)"),
      },
    },
    ({ boardId, summary }) =>
      run(() =>
        apiRequest(
          config,
          `/agent/boards/${boardId}?summary=${summary === false ? "0" : "1"}`,
        ),
      ),
  );

  server.registerTool(
    "set_scene",
    {
      title: "Set scene",
      description:
        "Replace or merge a board's elements with raw Excalidraw elements. Use mode=merge to add/update by element id while keeping the rest.",
      inputSchema: {
        boardId: z.string(),
        elements: z.array(elementSchema),
        mode: z.enum(["replace", "merge"]).optional(),
      },
    },
    ({ boardId, elements, mode }) =>
      run(() =>
        apiRequest(config, `/agent/boards/${boardId}/scene`, {
          method: "PUT",
          body: { elements, mode: mode ?? "replace" },
        }),
      ),
  );

  server.registerTool(
    "delete_elements",
    {
      title: "Delete elements",
      description: "Remove elements from a board by id.",
      inputSchema: {
        boardId: z.string(),
        ids: z.array(z.string()).min(1),
      },
    },
    ({ boardId, ids }) =>
      run(() =>
        apiRequest(config, `/agent/boards/${boardId}/elements`, {
          method: "DELETE",
          body: { ids },
        }),
      ),
  );

  server.registerTool(
    "draw_diagram",
    {
      title: "Draw diagram",
      description:
        "Draw a node/edge diagram (flowchart, architecture) of labeled boxes and arrows. Creates a board when boardId is omitted; otherwise merges into the existing board.",
      inputSchema: {
        boardId: z
          .string()
          .optional()
          .describe("Existing board id; omit to create a new board"),
        title: z.string().optional().describe("Title for a new board"),
        nodes: z
          .array(
            z.object({
              id: z.string(),
              label: z.string().optional(),
              x: z.number().optional(),
              y: z.number().optional(),
              width: z.number().optional(),
              height: z.number().optional(),
              color: z.string().optional(),
            }),
          )
          .min(1),
        edges: z
          .array(
            z.object({
              from: z.string(),
              to: z.string(),
              label: z.string().optional(),
            }),
          )
          .optional(),
      },
    },
    ({ boardId, title, nodes, edges }) =>
      run(async () => {
        const elements = buildDiagram({ nodes, edges });
        if (boardId) {
          const result = await apiRequest<{ sceneVersion: number }>(
            config,
            `/agent/boards/${boardId}/scene`,
            { method: "PUT", body: { elements, mode: "merge" } },
          );
          return { boardId, url: boardUrl(boardId), ...result };
        }
        const board = await apiRequest<{ id: string; title: string }>(
          config,
          "/agent/boards",
          {
            method: "POST",
            body: { title: title ?? "Untitled", elements },
          },
        );
        return { boardId: board.id, title: board.title, url: boardUrl(board.id) };
      }),
  );

  return server;
};

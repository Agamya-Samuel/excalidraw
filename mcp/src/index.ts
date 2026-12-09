#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createServer } from "node:http";

import { readConfig } from "./client.js";
import { createServer as createMcpServer } from "./server.js";

const main = async () => {
  const config = readConfig();
  const mcpServer = createMcpServer(config);

  const transportMode = process.env.MCP_TRANSPORT ?? "stdio";
  const port = Number(process.env.MCP_PORT) || 3005;

  if (transportMode === "http") {
    const httpServer = createServer();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    await mcpServer.connect(transport);

    httpServer.on("request", (req, res) => {
      if (req.url === "/mcp" || req.url?.startsWith("/mcp/")) {
        transport.handleRequest(req, res);
      } else {
        res.writeHead(404);
        res.end("Not found");
      }
    });

    httpServer.listen(port, "0.0.0.0", () => {
      console.log(`MCP HTTP server listening on port ${port}`);
    });

    const shutdown = async () => {
      await transport.close();
      await mcpServer.close();
      httpServer.close();
      process.exit(0);
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  } else {
    const transport = new StdioServerTransport();
    await mcpServer.connect(transport);
  }
};

main().catch((error) => {
  // eslint-disable-next-line no-console
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

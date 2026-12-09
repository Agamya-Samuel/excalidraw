# MCP Server for Excalidraw Cloud
# Build: docker build -t excalidraw-mcp -f mcp/Dockerfile .
# Run stdio: docker run -i --rm -e EXCALIDRAW_API_URL=http://api:8080 -e EXCALIDRAW_API_TOKEN=... excalidraw-mcp
# Run HTTP/SSE: docker run -d -p 3005:3005 -e EXCALIDRAW_API_URL=http://api:8080 -e EXCALIDRAW_API_TOKEN=... -e MCP_TRANSPORT=http excalidraw-mcp

FROM node:24 AS build

WORKDIR /opt/node_app

COPY . .

RUN corepack enable && yarn install --immutable

RUN yarn workspace excalidraw-cloud-mcp build

# Prune node_modules to production dependencies for this workspace only.
RUN yarn workspaces focus excalidraw-cloud-mcp --production

FROM node:24-slim AS runtime

WORKDIR /app

ENV NODE_ENV=production

COPY --from=build /opt/node_app/node_modules ./node_modules
COPY --from=build /opt/node_app/mcp/package.json ./package.json
COPY --from=build /opt/node_app/mcp/dist ./dist

# Default to stdio transport (for local AI clients)
ENV MCP_TRANSPORT=stdio
# For HTTP/SSE: set MCP_TRANSPORT=http and MCP_PORT=3005
ENV MCP_PORT=3005

EXPOSE 3005

CMD ["node", "dist/index.js"]

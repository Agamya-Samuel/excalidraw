FROM node:24 AS build

WORKDIR /opt/node_app

COPY . .

RUN corepack enable && yarn install --immutable

RUN yarn workspace server build

# Prune node_modules to production dependencies for this workspace only.
RUN yarn workspaces focus server --production

FROM node:24-slim AS runtime

WORKDIR /app
ENV NODE_ENV=production

COPY --from=build /opt/node_app/node_modules ./node_modules
COPY --from=build /opt/node_app/server/package.json ./package.json
COPY --from=build /opt/node_app/server/dist ./dist
COPY --from=build /opt/node_app/server/migrations ./migrations

EXPOSE 8080 3002

CMD ["node", "dist/api.js"]

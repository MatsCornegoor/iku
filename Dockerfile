FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/iku/package.json packages/iku/
COPY packages/create-iku/package.json packages/create-iku/
# npm only links the command when its file is there.
COPY packages/iku/bin packages/iku/bin
COPY apps/demo/package.json apps/demo/
RUN npm ci --no-audit --no-fund

# Also the image for command-line tools: docker compose run --rm tools <command>
FROM deps AS tools
ENV NEXT_TELEMETRY_DISABLED=1
COPY . .
RUN npm run build -w iku-cms
WORKDIR /app/apps/demo
ENTRYPOINT ["npx", "iku-cms"]

FROM tools AS build
RUN npm run build

FROM node:24-alpine AS app
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000 \
    LIBSQL_URL=file:/data/cms.db MEDIA_DIR=/data/media
RUN mkdir /data && chown node:node /data
COPY --from=build --chown=node:node /app/apps/demo/.next/standalone ./
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s CMD wget -qO- http://127.0.0.1:3000/api/cms/health || exit 1
CMD ["node", "apps/demo/server.js"]

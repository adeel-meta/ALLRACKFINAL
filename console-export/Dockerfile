FROM oven/bun:1.4.5 AS client-build
WORKDIR /app/console-build
COPY console-build/package.json console-build/bun.lock ./
COPY console-build/local-packages/ ./local-packages/
RUN bun install --frozen-lockfile
COPY console-build/client/build-local.mjs console-build/client/index.html ./client/
COPY console-build/client/src/ ./client/src/
COPY model-manifest.json ../model-manifest.json
RUN bun ./client/build-local.mjs

FROM oven/bun:1.4.5 AS runtime
WORKDIR /app/console-build
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*
COPY console-build/package.json console-build/bun.lock ./
COPY console-build/local-packages/ ./local-packages/
RUN bun install --frozen-lockfile --production
COPY console-build/server-local.ts .
COPY console-build/server/src/ ./server/src/
COPY console-export/local-api.js console-export/native-ort-bridge.js ../console-export/
COPY --from=client-build /app/console-build/client/dist/ ../console-export/dist/
RUN mkdir -p ../console-export/data

CMD ["bun", "server-local.ts"]

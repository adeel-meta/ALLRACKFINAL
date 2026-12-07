FROM oven/bun:1

WORKDIR /app/console-build
COPY console-build/package.json console-build/bun.lock ./
COPY console-build/local-packages/ ./local-packages/
RUN bun install --frozen-lockfile --production
COPY console-build/server-local.ts .
COPY console-build/server/src/ ./server/src/
COPY console-export/local-api.js console-export/native-ort-bridge.js ../console-export/
COPY console-export/dist/ ../console-export/dist/

CMD ["bun", "server-local.ts"]

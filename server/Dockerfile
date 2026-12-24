FROM oven/bun:1.2 AS deps
WORKDIR /app
COPY server/package.json server/bun.lock ./
COPY server/prisma ./prisma
COPY server/prisma.config.ts ./
RUN bun install --frozen-lockfile && bunx prisma generate

FROM oven/bun:1.2 AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY server/ .
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/src/generated ./src/generated
RUN chmod +x /app/entrypoint.sh && chown -R bun:bun /app
EXPOSE 4000
USER bun
CMD ["/app/entrypoint.sh"]

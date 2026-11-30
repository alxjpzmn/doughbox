FROM node:22-alpine AS frontend
WORKDIR /app
RUN npm install -g pnpm@10
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY web/package.json ./web/
COPY design-system/package.json ./design-system/
RUN pnpm --filter @doughbox/web... install --frozen-lockfile
COPY web ./web
COPY design-system/src ./design-system/src
RUN pnpm web build:docker

FROM rust:1.97-bookworm AS backend
WORKDIR /app
COPY core /app
COPY --from=frontend /app/web/dist /app/dist
RUN cd /app && cargo build --release


FROM gcr.io/distroless/cc
WORKDIR /app
COPY --from=backend /app/target/release/doughbox /app
COPY --from=frontend /app/web/dist /app/dist

EXPOSE 8084

CMD ["./doughbox", "api", "--silent"]

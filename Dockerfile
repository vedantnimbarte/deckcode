# Two stages: build the SPA, then build the Go binary. The image carries dist/ alongside the
# binary rather than embedding it, so a server-only change does not require an npm build.
FROM node:20-alpine AS web
WORKDIR /src
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM golang:1.26-alpine AS api
WORKDIR /src/server
COPY server/go.mod server/go.sum ./
RUN go mod download
COPY server/ ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o /out/deckcode ./cmd/deckcode

FROM alpine:3.20
RUN adduser -D -u 10001 deckcode
WORKDIR /app
COPY --from=api /out/deckcode /usr/local/bin/deckcode
COPY --from=web /src/dist /app/dist
RUN mkdir -p /app/assets && chown -R deckcode /app
USER deckcode
EXPOSE 8080
ENV DIST_DIR=/app/dist ASSETS_DIR=/app/assets
ENTRYPOINT ["deckcode"]

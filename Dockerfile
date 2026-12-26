# Онлайн-версия PassGen: сборка Blazor WebAssembly и раздача статики через Caddy.
# Контекст сборки - корень репозитория (проект ссылается на ../PasswordGenerator.cs).

ARG APP_SOURCE=build
FROM mcr.microsoft.com/dotnet/sdk:11.0 AS build
WORKDIR /src

# Сначала только проект и общий код - слой с restore кэшируется
COPY PasswordGenerator.cs ./
COPY PassGen.Web/PassGen.Web.csproj PassGen.Web/
RUN dotnet restore PassGen.Web/PassGen.Web.csproj

COPY PassGen.Web/ PassGen.Web/
RUN dotnet publish PassGen.Web/PassGen.Web.csproj -c Release -o /app --no-restore


FROM scratch AS ci
COPY .ci-publish/ /app/

FROM ${APP_SOURCE} AS selected

# Rebuild Caddy with current Go and fixed transitive modules until upstream catches up.
FROM golang:1.27-alpine AS server
WORKDIR /build
RUN go mod init ci.local/caddy && \
    go get github.com/caddyserver/caddy/v2/cmd/caddy@latest golang.org/x/net@latest github.com/klauspost/compress@latest && \
    CGO_ENABLED=0 go build -trimpath -o /caddy github.com/caddyserver/caddy/v2/cmd/caddy

FROM caddy:2-alpine
RUN apk upgrade --no-cache
COPY --from=server /caddy /usr/bin/caddy
COPY docker/Caddyfile /etc/caddy/Caddyfile
COPY --from=selected /app/wwwroot /srv

# Caddy внутри контейнера слушает только HTTP на 8080 (HTTPS - на внешнем прокси)
USER 10001:10001
EXPOSE 8080
HEALTHCHECK --interval=60s --timeout=3s --start-period=5s --retries=3 \
    CMD wget -q --spider http://127.0.0.1:8080/ || exit 1

# 1. De schermen.
FROM node:22-alpine AS frontend
WORKDIR /app
COPY frontend/picturecheck-web/package.json frontend/picturecheck-web/package-lock.json ./
RUN npm ci
COPY frontend/picturecheck-web/ ./
# De versie van de schermen, zodat de server weet wat er op een toestel draait.
ARG APP_VERSION=dev
RUN sed -i "s|name=\"app-version\" content=\"dev\"|name=\"app-version\" content=\"$APP_VERSION\"|" src/index.html
RUN npm run build

# 2. De server.
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS backend
WORKDIR /src
COPY backend/ ./
RUN dotnet publish src/PictureCheck.Api -c Release -o /publish

# 3. Wat er draait. Als root: de bestaande gegevens in /data zijn van root.
FROM mcr.microsoft.com/dotnet/aspnet:10.0
ARG APP_VERSION=dev
USER root
WORKDIR /app
COPY --from=backend /publish ./
COPY --from=frontend /app/dist/picturecheck-web/browser ./wwwroot
ENV APP_VERSION=${APP_VERSION}
ENV PORT=8080
ENV DATA_DIR=/data
ENV DOTNET_EnableDiagnostics=0
EXPOSE 8080
ENTRYPOINT ["dotnet", "PictureCheck.Api.dll"]

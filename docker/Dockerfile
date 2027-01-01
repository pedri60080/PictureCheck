# Geen RUN en geen npm-pakketten: de server gebruikt alleen wat in Node zit.
FROM node:22-alpine
ARG APP_VERSION=dev
WORKDIR /picturecheck
COPY package.json ./
COPY public/ public/
COPY src/ src/
COPY server/ server/
ENV APP_VERSION=${APP_VERSION}
ENV NODE_ENV=production
ENV PORT=8080
ENV DATA_DIR=/data
EXPOSE 8080
CMD ["node", "--disable-warning=ExperimentalWarning", "server/index.js"]

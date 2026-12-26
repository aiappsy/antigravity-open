FROM node:22-slim

RUN apt-get update && apt-get install -y --no-install-recommends git gh ca-certificates && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
COPY client/package.json ./client/package.json

RUN npm ci

COPY server ./server
COPY client ./client

RUN npm run build

ENV NODE_ENV=production
ENV PORT=8080
ENV OPEN_GRAVITY_CLOUD=1

EXPOSE 8080

CMD ["node", "server/index.js"]

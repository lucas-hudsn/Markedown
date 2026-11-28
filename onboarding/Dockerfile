FROM node:22-bookworm-slim AS base
WORKDIR /app

# Chromium enables live website brand measurement inside Docker.
RUN apt-get update \
  && apt-get install -y --no-install-recommends chromium ca-certificates \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
ENV CHROME_PATH=/usr/bin/chromium
ENV CHROME_NO_SANDBOX=1
EXPOSE 3100

CMD ["npx", "next", "start", "-H", "0.0.0.0", "-p", "3100"]

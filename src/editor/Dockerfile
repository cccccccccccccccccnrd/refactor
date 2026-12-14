# refactor in a container: Node, Chromium (renders the PDFs) and the CUPS client (sends them to the printer).
# Used on the stand-in host (lilnet); the print box itself runs NixOS (see src/host).
FROM node:22-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium cups-client fonts-dejavu-core ca-certificates \
 && rm -rf /var/lib/apt/lists/*
# German time for the date on the back of the cover (the print is rendered in this container)
ENV CHROME_PATH=/usr/bin/chromium NODE_ENV=production PORT=8040 DATA_DIR=/data TZ=Europe/Berlin
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
VOLUME /data
EXPOSE 8040
CMD ["node", "server/index.js"]

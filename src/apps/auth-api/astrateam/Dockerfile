FROM node:24-trixie
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && mkdir /state && chown node:node /state
COPY server/ server/
COPY LICENSE NOTICE migrations.json api.mjs smtp-relay.mjs ./
USER node
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=4s --start-period=30s CMD ["node","-e","require('node:fs').accessSync('/tmp/ready');fetch('http://127.0.0.1:8080/health/live').then(r=>process.exit(r.ok?0:1))"]
CMD ["node", "api.mjs"]

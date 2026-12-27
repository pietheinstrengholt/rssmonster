FROM node:22-bookworm-slim

ENV NODE_ENV=production

WORKDIR /app/inference

COPY package*.json ./
# The CPU runtime is bundled with onnxruntime-node.
RUN ONNXRUNTIME_NODE_INSTALL=skip npm ci --omit=dev

COPY src ./src

RUN chmod -R a+rX src package.json \
    && mkdir -p /app/models \
    && chown node:node /app/models

USER node

EXPOSE 3001

CMD ["node", "src/index.js"]

ARG VARIANT=22-bookworm
FROM mcr.microsoft.com/devcontainers/javascript-node:5-${VARIANT}

USER root

RUN mkdir -p \
        /workspace/client/node_modules \
        /workspace/server/node_modules \
        /workspace/inference/node_modules \
        /workspace/inference/.cache/models \
        /home/node/.npm \
    && chown -R node:node /workspace /home/node/.npm

USER node

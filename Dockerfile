ARG PS_DEPENDENCY_IMAGE=dependencies
FROM node:26.13.0-alpine3.24@sha256:8996bb5821d62a8fd9bb27c1cb07462f3fdce6e47d640c6a881ead0b064ce216 AS dependencies
WORKDIR /code
# Git is used only to resolve the immutable helper commit from the existing lockfile.
RUN apk add --no-cache git
COPY package.json package-lock.json ./
RUN git config --global url.https://github.com/.insteadOf ssh://git@github.com/ \
    && npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
    && rm -f /root/.gitconfig

FROM ${PS_DEPENDENCY_IMAGE} AS locked-dependencies

FROM node:26.13.0-alpine3.24@sha256:8996bb5821d62a8fd9bb27c1cb07462f3fdce6e47d640c6a881ead0b064ce216 AS runtime
WORKDIR /code
COPY --from=locked-dependencies /code/node_modules ./node_modules
COPY package.json package-lock.json index.js ./
COPY dataManagementHelper ./dataManagementHelper
COPY processingEngineHelper ./processingEngineHelper
COPY indicatorProcessHelper ./indicatorProcessHelper
COPY executionContext ./executionContext
ENV NODE_OPTIONS=--max_old_space_size=2048
CMD ["node", "index.js"]

FROM runtime AS verification
COPY test ./test
RUN node --test test/*.test.js

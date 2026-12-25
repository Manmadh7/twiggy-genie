FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run check && npm run build && npm prune --omit=dev

FROM node:24-bookworm-slim
WORKDIR /app
COPY --from=build /app /app
RUN mkdir -p /app/var && chown node:node /app/var
ENV HOST=0.0.0.0 PORT=3000
USER node
VOLUME ["/app/var"]
EXPOSE 3000
CMD ["npm","start"]

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
COPY assistant-sdk/package.json ./assistant-sdk/
COPY assistant/package.json ./assistant/
COPY chat/package.json ./chat/
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY assistant-sdk ./assistant-sdk
COPY assistant ./assistant
COPY chat ./chat
COPY mock-llm ./mock-llm
COPY build.ts start.ts ./
ARG ASSISTANT_URL
RUN npm run build

FROM build AS chat-deps
RUN npm ci --workspace chatbot --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:22-alpine AS runtime
WORKDIR /app
ENV HOST=0.0.0.0
COPY package.json ./

FROM runtime AS mock-llm
COPY --from=build /app/dist/mock-llm ./dist/mock-llm
USER node
EXPOSE 3002
CMD ["node", "dist/mock-llm/server.js"]

FROM runtime AS sdk
COPY --from=build /app/assistant-sdk/dist ./node_modules/@assistant/sdk/dist
COPY assistant-sdk/package.json ./node_modules/@assistant/sdk/

FROM sdk AS assistant
COPY --from=build /app/node_modules/three ./node_modules/three
COPY --from=build /app/dist/assistant ./dist/assistant
COPY assistant/public/*.html assistant/public/*.css ./assistant/public/
USER node
EXPOSE 3001
CMD ["node", "dist/assistant/server.js"]

FROM runtime AS chat
COPY --from=chat-deps /app/node_modules ./node_modules
COPY --from=build /app/dist/chat ./dist/chat
COPY chat/public/*.css ./chat/public/
RUN mkdir data && chown node:node data
USER node
EXPOSE 3000
CMD ["node", "dist/chat/server.js"]

FROM node:22-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
# The waiting-room page is served by the service itself.
COPY public ./public

ENV NODE_ENV=production
EXPOSE 3002

CMD ["npm", "start"]
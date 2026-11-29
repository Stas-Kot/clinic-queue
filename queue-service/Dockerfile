FROM node:22-alpine

WORKDIR /app

# Install dependencies first: this layer is cached until package files change.
# Dev dependencies are installed too, because the service runs through tsx.
COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
COPY public ./public

ENV NODE_ENV=production
EXPOSE 3001

CMD ["npm", "start"]
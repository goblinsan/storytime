FROM node:24-alpine
# A browser of our own, to render the print view to PDF (server/pdf.js),
# with fonts for the words: Alpine's Chromium, found at its usual path.
RUN apk add --no-cache chromium nss freetype harfbuzz ca-certificates ttf-freefont font-noto font-noto-emoji
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
# The client's base path: /storytime/ for the preview deployment, / for the
# public site at its own hostname (see vite.config.ts).
ARG CONTESORA_BASE=/storytime/
ENV CONTESORA_BASE=$CONTESORA_BASE
RUN npm run build
# Set after the install and the build: production strips devDependencies.
ENV NODE_ENV=production
EXPOSE 3001
CMD ["node", "server/index.js"]

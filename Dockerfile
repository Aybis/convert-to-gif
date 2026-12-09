FROM mcr.microsoft.com/playwright:v1.49.0-noble

RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev

COPY server.js ./
COPY src ./src
COPY public ./public

ENV PORT=3000
ENV MAX_CONCURRENT_JOBS=2
EXPOSE 3000

CMD ["npm", "start"]

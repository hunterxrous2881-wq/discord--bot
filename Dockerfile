FROM node:22-alpine

# ffmpeg for audio processing + build tools for native opus module
RUN apk add --no-cache ffmpeg python3 make g++

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev

COPY . .

CMD ["node", "index.js"]

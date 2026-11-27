FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY order.js ./
CMD ["node", "order.js", "/frames"]

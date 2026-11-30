FROM node:20-alpine
WORKDIR /app
# No dependencies to install: the server uses only Node built-ins.
COPY package.json ./
COPY lib ./lib
COPY public ./public
COPY server.js ./
ENV PORT=3000 DATA_DIR=/app/data
EXPOSE 3000
CMD ["node", "server.js"]

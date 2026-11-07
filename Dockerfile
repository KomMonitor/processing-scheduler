# pinned to a Node.js release patched against CVE-2026-111497 (Brotli decoder OOB write)
FROM node:26.13.0-alpine3.24
RUN mkdir -p /code/tmp
COPY . /code
WORKDIR /code
RUN npm install --production

#increase heap size to 2 GB
ENV NODE_OPTIONS=--max_old_space_size=2048

#EXPOSE 8086
CMD ["npm", "start"]

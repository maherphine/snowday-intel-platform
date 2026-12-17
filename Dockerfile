FROM node:24-alpine
WORKDIR /app
COPY docs/ ./docs/
COPY scripts/demo.mjs ./scripts/demo.mjs
USER node
ENV HOST=0.0.0.0 PORT=8080
EXPOSE 8080
CMD ["node", "scripts/demo.mjs"]

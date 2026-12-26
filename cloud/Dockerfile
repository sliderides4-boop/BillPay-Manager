FROM node:24-bookworm-slim
WORKDIR /app
COPY cloud/*.mjs cloud/
COPY src/books.ts src/
USER node
ENV BILLPAY_DB=/data/billpay.sqlite
CMD ["node","cloud/service.mjs"]

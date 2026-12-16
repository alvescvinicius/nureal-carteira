# Site (Angular) servido pelo nginx, que também repassa /api para o backend
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
# Caminho do site: / (endereço próprio) ou, por exemplo, /carteira/
ARG BASE_HREF=/
RUN npx ng build --configuration production --base-href "$BASE_HREF"

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist/frontend/browser /usr/share/nginx/html
EXPOSE 80

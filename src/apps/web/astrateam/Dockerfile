FROM nginx:1.31-alpine
COPY nginx.conf /etc/nginx/nginx.conf
COPY web/ /web/
USER 101:101
EXPOSE 8080
ENTRYPOINT ["nginx","-g","daemon off;"]

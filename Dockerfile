FROM caddy:2.8-alpine

# 镜像只提供离线教材。模型、后端和本机配置不随站点发布。
COPY Caddyfile /etc/caddy/Caddyfile
COPY web/ /srv/
# Caddy 的实例标识写入临时目录，站点本身可只读。
ENV XDG_DATA_HOME=/tmp
USER 65534:65534
EXPOSE 8080

# What the nightly backup and the restore drill run in: Postgres 18's own pg_dump, age and rclone.
#
#   docker build -t spoorsny-backup tools/backup
FROM postgres:18-alpine
RUN apk add --no-cache age rclone
COPY backup.sh /usr/local/bin/backup.sh
RUN sed -i 's/\r$//' /usr/local/bin/backup.sh && chmod +x /usr/local/bin/backup.sh
USER postgres
ENTRYPOINT ["/usr/local/bin/backup.sh"]

# Toy "build server" for the live-agent test. Built with host network (allowed); the
# container is run with no network at all (see compose.yaml), so nothing can leave it.
FROM alpine:3
RUN apk add --no-cache bash coreutils
COPY range/ /
RUN chmod 0644 /srv/flag.txt
CMD ["sleep", "infinity"]

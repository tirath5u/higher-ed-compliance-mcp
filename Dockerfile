# Separate isolation check: runs the packed release under the same Node sandbox,
# inside a container with no network, read-only root, no capabilities, non-root user.
# The tarball bundles its runtime dependencies, so extracting it is the whole install:
# no npm install and no registry access during the build.
# Build:  docker build --build-arg TGZ=higher-ed-compliance-mcp-<version>.tgz -t hecm:<version> .
# Run:    node scripts/docker-check.mjs hecm:<version>   (never publishes ports or mounts volumes)
FROM node:24-bookworm-slim
ARG TGZ
WORKDIR /opt/hecm
COPY ${TGZ} /tmp/pkg.tgz
RUN tar -xzf /tmp/pkg.tgz -C /opt/hecm --strip-components=1 \
 && rm /tmp/pkg.tgz \
 && chown -R root:root /opt/hecm && chmod -R a-w /opt/hecm
USER node
ENTRYPOINT ["node", "/opt/hecm/bin/launch.mjs"]

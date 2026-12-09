# Hosted (Streamable HTTP) image for Fly.io. Built from a published release tarball, which
# bundles its runtime dependencies: no npm install and no registry access during the build.
# The package is read-only and root-owned; the server runs as the unprivileged node user
# under the Node permission model (read access to the package only, no writes, no child
# processes, no workers) with the in-code egress guard on.
#   docker build -f deploy/fly/Dockerfile --build-arg TGZ=higher-ed-compliance-mcp-<version>.tgz <dir with the tarball>
FROM node:24-bookworm-slim
ARG TGZ
WORKDIR /opt/hecm
COPY ${TGZ} /tmp/pkg.tgz
RUN tar -xzf /tmp/pkg.tgz -C /opt/hecm --strip-components=1 \
 && rm /tmp/pkg.tgz \
 && chown -R root:root /opt/hecm && chmod -R a-w /opt/hecm
USER node
ENV PORT=8080 HECM_CLIENT_IP_HEADER=fly-client-ip HECM_RATE_PER_MINUTE=60
EXPOSE 8080
ENTRYPOINT ["node", "/opt/hecm/bin/launch-http.mjs"]

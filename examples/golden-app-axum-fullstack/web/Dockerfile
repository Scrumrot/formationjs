# What serves the app, as an image: `docker build --tag web .`, in this folder.
#
# The second of the project's two images. The first is the service's, from
# the Dockerfile one folder up, and nothing of it is in this one: the two
# are built apart, started apart and meet over HTTP (`API_URL`).
#
# Two stages, so that what ships is the built app and the program that serves
# it, and nothing that was only needed to make them: no compiler, no test
# runner, no source, and no packages at all.
#
# This file is the project's own. Nothing regenerates it.

# The image both stages start from, and so the Node line both run on: Docker
# Hub's own, unless a build says otherwise. It is named twice over. The tag
# says which image was meant, and is a name whoever owns it points somewhere
# else with every release. The digest after the `@` is the image: the same
# one on every machine that builds this, until this line changes. Docker goes
# by the digest and never checks the tag beside it, so the two change
# together, or the tag says something that is no longer so.
#
# A newer image is therefore not picked up by building again, and one that
# mends something has to be asked for:
#
#   docker buildx imagetools inspect node:26-slim
#
# The `Digest:` it prints first is what the tag names today, for every
# platform at once, and is what goes after the `@`. Moving to another line of
# Node is the same question asked of that line's tag, with the tag and the
# digest changed here together, and `engines` in package.json and
# `node-version` in ../.github/workflows/ci.yml changed to agree. There is no
# argument for the version by itself, on purpose: beside a digest it could
# change what a build appears to say and nothing of what it builds.
#
# A place that may not pull from Docker Hub, or that builds only on images it
# has approved (a hardened one, from the registry its programme keeps), names
# its own, and by its digest there as well:
#
#   docker build --build-arg NODE_IMAGE=registry.example.com/node:26-slim@sha256:... .
#
# or changes the line below, which is this project's to change.
#
# Whatever is named has to be what the stages below take it for: Node and npm,
# a shell, and a user `node` whose number is 1000. A hardened image is often
# not, and then `USER` near the end of this file changes with it.
ARG NODE_IMAGE=node:26-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389

# ---- Every dependency, to build with ------------------------------------------
FROM ${NODE_IMAGE} AS build
WORKDIR /app

# The manifests first and on their own: this layer, the slow one, is then
# rebuilt only when a dependency changes, not on every edit to the source.
# With a lock file the install is exactly what the lock says (`npm ci`).
# Without one it still builds, from whatever the ranges resolve to today, so
# commit package-lock.json.
#
# And .npmrc, if the package has one: it says where packages come from when
# that is not the public registry. An address belongs in it and a token does
# not. One written there stays in this stage's layers, on the machine that
# built it, for whoever can read them.
COPY package.json package-lock.json* .npmrc* ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi

COPY . .
RUN npm run build

# ---- What runs ----------------------------------------------------------------
FROM ${NODE_IMAGE}
ENV NODE_ENV=production
WORKDIR /app

# The program that serves the app (dist/web-server.js) and the app it serves
# (dist/web/), which it reads by a path relative to where it is started. No
# node_modules: everything the app is made of is in dist/web/ once it is
# built, and what serves it imports Node's own modules and nothing else. A
# package you make it import has to be installed here as well, in a stage of
# its own (`npm ci --omit=dev`) copied in before this line, with the package
# moved to `dependencies` so that the install finds it.
COPY --from=build /app/dist ./dist
# For `"type": "module"`, which is what says the program is one.
COPY package.json ./

# Not root: the image's own unprivileged user, `node`. By its number and not
# its name, because a cluster told to refuse containers that run as root
# (`runAsNonRoot`) cannot tell that a user given by name is not root, and
# refuses the container instead. It writes nothing, so nothing here is its.
USER 1000

EXPOSE 8080

# Asked the way a load balancer would ask. Node itself makes the request, so
# the image needs no curl. Its own health, which says nothing of the
# service's: an app that says the service is not answering is more use than
# no app.
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 8080) + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

# The exec form, so that this is the process that gets SIGTERM and can finish
# what it has passed to the service before it exits.
CMD ["node", "dist/web-server.js"]

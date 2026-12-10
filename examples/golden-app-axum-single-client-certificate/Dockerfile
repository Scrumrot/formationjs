# The image this project ships as: one, which holds the program, its
# migrations and the built web app, and is the whole project once it runs.
# Three stages, so that it holds nothing either half was built with: no
# compiler, no source, no registry cache, no Node and no packages.
#
#   docker build -t my-app .
#   docker run --rm -p 127.0.0.1:3000:3000 -e DATABASE_URL=postgres://... my-app
#
# The app is then at http://localhost:3000 and the API under /api. Run with
# no DATABASE_URL it keeps its records in memory, which is enough to see it
# answer and loses everything when the container stops.
#
# This file is the project's own. Nothing regenerates it.

# The three images this starts from: Docker Hub's own, unless a build says
# otherwise. The first is the Rust the service is built with, and sqlx needs
# 1.94 or newer. The second is the Node line the app is built on, and nothing
# of Node is in the image that runs. Each is named twice over. The tag says
# which image was meant, and is a name whoever owns it points somewhere else
# with every release. The digest after the `@` is the image: the same one on
# every machine that builds this, until its line changes. Docker goes by the
# digest and never checks the tag beside it, so the two change together, or
# the tag says something that is no longer so.
#
# A newer image is therefore not picked up by building again, and one that
# mends something has to be asked for:
#
#   docker buildx imagetools inspect debian:stable-slim
#
# The `Digest:` it prints first is what the tag names today, for every
# platform at once, and is what goes after the `@`. Moving to another tag is
# the same question asked of that tag, with the tag and the digest changed
# here together, and for another line of Node `engines` in web/package.json
# and `node-version` in .github/workflows/ci.yml changed to agree. There is
# no argument for a version by itself, on purpose: beside a digest it could
# change what a build appears to say and nothing of what it builds.
#
# A place that may not pull from Docker Hub, or that builds only on images it
# has approved (hardened ones, from the registry its programme keeps), names
# its own, and by their digests there as well:
#
#   docker build \
#     --build-arg RUST_IMAGE=registry.example.com/rust:1-slim@sha256:... \
#     --build-arg NODE_IMAGE=registry.example.com/node:26-slim@sha256:... \
#     --build-arg RUNTIME_IMAGE=registry.example.com/debian:stable-slim@sha256:... .
#
# or changes the lines below, which are this project's to change.
#
# What runs has to have the C library the program was built against, so
# those two go together: both Debian here. And it has to have `useradd`, or
# a user of its own, in which case the `RUN useradd` below goes and `USER`
# names that one's number. The image the app is built on has to have Node,
# npm and a shell, and is left behind with everything else it holds.
ARG RUST_IMAGE=rust:1-slim@sha256:391b75c3f92c9be38199a8c5b93a4e05394f1b33e288aac99f327706f918a578
ARG NODE_IMAGE=node:26-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389
ARG RUNTIME_IMAGE=debian:stable-slim@sha256:a64d9dbf633e2a2503afac76be521dc25d9b5765150b30d31a3914d4ae969cab

# ---- The web app, built ---------------------------------------------------------
FROM ${NODE_IMAGE} AS web
WORKDIR /app/web

# The manifests first and on their own: this layer, the slow one, is then
# rebuilt only when a dependency changes, not on every edit to the source.
# With a lock file the install is exactly what the lock says (`npm ci`).
# Without one it still builds, from whatever the ranges resolve to today, so
# commit web/package-lock.json.
#
# And .npmrc, if the package has one: it says where packages come from when
# that is not the public registry. An address belongs in it and a token does
# not. One written there stays in this stage's layers, on the machine that
# built it, for whoever can read them.
COPY web/package.json web/package-lock.json* web/.npmrc* ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi

# Nothing from outside web/: the app is built from its own folder, and so a
# change to the service does not build it again.
COPY web/ ./
# Leaves the app in dist/web, each file that is text with a compressed copy
# beside it (web/scripts/zip.mjs), which is what the program sends a browser
# that reads gzip.
RUN npm run build

# ---- The program, built ---------------------------------------------------------
FROM ${RUST_IMAGE} AS build
WORKDIR /app
# What the crate is compiled from, by name, and not the whole folder: with
# web/ beside it, `COPY . .` would compile the service again on every change
# to a page. A crate that comes to be built from more (a `build.rs`, a folder
# a macro reads) lists it here.
COPY Cargo.toml Cargo.lock* ./
# Where cargo is told that crates come from somewhere other than crates.io
# (a `[source]` in this file), which a build has to be told too. A project
# that has taken the folder away takes this line with it.
COPY .cargo ./.cargo
COPY src ./src
# With the lock file when there is one, so the image is built from the
# versions the project was tested with.
RUN if [ -f Cargo.lock ]; then cargo build --release --locked; else cargo build --release; fi

# ---- What runs ------------------------------------------------------------------
FROM ${RUNTIME_IMAGE}
WORKDIR /app
COPY --from=build /app/target/release/golden-app-axum-single-client-certificate /usr/local/bin/golden-app-axum-single-client-certificate
# Read at run time, from the directory the server is started in: the server
# sets up an empty database from these, and `golden-app-axum-single-client-certificate migrate` applies them.
COPY migrations ./migrations
# The built app, and where the program is told it is. Told, the program is
# the whole site: the app at the root and its API under /api (`src/web.rs`).
# It reads the folder once, when it starts, and does not start over one with
# no app in it. Started with WEB_ROOT set to nothing (`-e WEB_ROOT=`), this
# same image is the API alone, at the root.
COPY --from=web /app/web/dist/web ./web
ENV WEB_ROOT=/app/web
# Not as root. The base image has no user for the purpose, so one is made,
# and named here by its number: a cluster told to refuse containers that run
# as root (`runAsNonRoot`) cannot tell that a user given by name is not root,
# and refuses the container instead. It writes nothing, and what it reads
# here is anybody's to read.
RUN useradd --system --no-create-home --uid 10001 app
USER 10001
EXPOSE 3000
# The program asks itself: the image holds nothing else to ask it with.
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD ["golden-app-axum-single-client-certificate", "health"]
# The program itself and not a shell around it, so that the signal a
# container is stopped with reaches it and requests in flight are answered.
CMD ["golden-app-axum-single-client-certificate"]

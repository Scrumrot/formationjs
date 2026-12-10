# The image this service ships as. Two stages, so that what runs holds the
# program and its migrations and nothing it was built with: no compiler, no
# source, no registry cache.
#
#   docker build -t my-api .
#   docker run --rm -p 127.0.0.1:3000:3000 -e DATABASE_URL=postgres://... my-api
#
# Run with no DATABASE_URL it keeps its records in memory, which is enough to
# see it answer and loses everything when the container stops.

# The two images this starts from: Docker Hub's own, unless a build says
# otherwise. The first is the Rust the service is built with, and sqlx needs
# 1.94 or newer. Each is named twice over. The tag says which image was
# meant, and is a name whoever owns it points somewhere else with every
# release. The digest after the `@` is the image: the same one on every
# machine that builds this, until its line changes. Docker goes by the digest
# and never checks the tag beside it, so the two change together, or the tag
# says something that is no longer so.
#
# A newer image is therefore not picked up by building again, and one that
# mends something has to be asked for:
#
#   docker buildx imagetools inspect debian:stable-slim
#
# The `Digest:` it prints first is what the tag names today, for every
# platform at once, and is what goes after the `@`. Moving to another tag is
# the same question asked of that tag, with the tag and the digest changed
# here together. There is no argument for a version by itself, on purpose:
# beside a digest it could change what a build appears to say and nothing of
# what it builds.
#
# A place that may not pull from Docker Hub, or that builds only on images it
# has approved (hardened ones, from the registry its programme keeps), names
# its own, and by their digests there as well:
#
#   docker build \
#     --build-arg RUST_IMAGE=registry.example.com/rust:1-slim@sha256:... \
#     --build-arg RUNTIME_IMAGE=registry.example.com/debian:stable-slim@sha256:... .
#
# or changes the lines below, which are this project's to change.
#
# What runs has to have the C library the program was built against, so the
# two go together: both Debian here. And it has to have `useradd`, or a user
# of its own, in which case the `RUN useradd` below goes and `USER` names
# that one's number.
ARG RUST_IMAGE=rust:1-slim@sha256:391b75c3f92c9be38199a8c5b93a4e05394f1b33e288aac99f327706f918a578
ARG RUNTIME_IMAGE=debian:stable-slim@sha256:a64d9dbf633e2a2503afac76be521dc25d9b5765150b30d31a3914d4ae969cab

FROM ${RUST_IMAGE} AS build
WORKDIR /app
COPY . .
# With the lock file when there is one, so the image is built from the
# versions the project was tested with.
RUN if [ -f Cargo.lock ]; then cargo build --release --locked; else cargo build --release; fi

FROM ${RUNTIME_IMAGE}
WORKDIR /app
COPY --from=build /app/target/release/golden-app-axum-fullstack-client-certificate /usr/local/bin/golden-app-axum-fullstack-client-certificate
# Read at run time, from the directory the server is started in: the server
# sets up an empty database from these, and `golden-app-axum-fullstack-client-certificate migrate` applies them.
COPY migrations ./migrations
# Not as root. The base image has no user for the purpose, so one is made,
# and named here by its number: a cluster told to refuse containers that run
# as root (`runAsNonRoot`) cannot tell that a user given by name is not root,
# and refuses the container instead.
RUN useradd --system --no-create-home --uid 10001 app
USER 10001
EXPOSE 3000
# The program asks itself: the image holds nothing else to ask it with.
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD ["golden-app-axum-fullstack-client-certificate", "health"]
# The program itself and not a shell around it, so that the signal a
# container is stopped with reaches it and requests in flight are answered.
CMD ["golden-app-axum-fullstack-client-certificate"]

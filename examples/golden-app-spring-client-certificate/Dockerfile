# The image this service ships as. Two stages, so that what runs holds the
# service's jar and a Java to run it with, and nothing it was built with: no
# compiler, no Gradle, no source.
#
#   docker build -t my-api .
#   docker run --rm -p 127.0.0.1:8080:8080 -e DATABASE_URL=postgres://... my-api
#
# Run with no DATABASE_URL it keeps its records in memory, which is enough to
# see it answer and loses everything when the container stops. The same image
# brings the database up to date, and ends, when it is given one argument:
#
#   docker run --rm -e DATABASE_URL=postgres://... my-api --spring.profiles.active=migrate

# The two images this starts from: Amazon Corretto 17, Docker Hub's own,
# unless a build says otherwise. The first has the compiler and the second has
# none, nor anything Java needs to draw on a screen (`headless`). Each is named
# twice over. The tag says which image was meant, and is a name whoever owns it
# points somewhere else with every release. The digest after the `@` is the
# image: the same one on every machine that builds this, until its line
# changes. Docker goes by the digest and never checks the tag beside it, so the
# two change together, or the tag says something that is no longer so.
#
# A newer image is therefore not picked up by building again, and one that
# mends something has to be asked for. Java's own fixes come four times a year:
#
#   docker buildx imagetools inspect amazoncorretto:17-al2023-headless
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
#     --build-arg BUILD_IMAGE=registry.example.com/corretto:17-jdk@sha256:... \
#     --build-arg RUNTIME_IMAGE=registry.example.com/corretto:17@sha256:... .
#
# or changes the lines below, which are this project's to change.
#
# Both have to be the release `javaRelease` in gradle.properties names, or a
# newer one. Nothing the service does needs a shell, so an image without one
# will do for the second. The health check at the end is made with `curl`, and
# goes where there is none.
ARG BUILD_IMAGE=amazoncorretto:17-al2023-jdk@sha256:4400e7d9153fb70c2f369b4afa427e81b67a93fe224d55da3839565de003d599
ARG RUNTIME_IMAGE=amazoncorretto:17-al2023-headless@sha256:fa0e7aa657619204ab214438f5cafaf960ad2c7f6f076c9cb03fb0626d1db638

FROM ${BUILD_IMAGE} AS build
WORKDIR /app
# Gradle first, by itself: what is fetched here is fetched again only when the
# project moves to another Gradle. This is the project's own Gradle Wrapper,
# which checks what it got against the SHA-256 it holds. Its jar is started
# here directly. The script that usually does (`gradlew`) needs `xargs`, which
# this image does not have, and nothing is installed for the sake of it.
COPY gradle ./gradle
RUN java -jar gradle/wrapper/gradle-wrapper.jar --no-daemon --version
# Then the jar, from the versions in the lock files. The tests are not run
# here: they want a database, and CI runs them before it builds this.
COPY . .
RUN java -jar gradle/wrapper/gradle-wrapper.jar --no-daemon --console=plain bootJar

FROM ${RUNTIME_IMAGE}
WORKDIR /app
# The migrations are in the jar.
COPY --from=build /app/build/libs/golden-app-spring-client-certificate-*.jar ./service.jar
# Not as root, and not in root's group. The user is a number and has no name:
# the image has nothing to make one with (`useradd`), and nothing here asks for
# it. A cluster told to refuse containers that run as root (`runAsNonRoot`)
# has to have a number in any case, since it cannot tell that a user given by
# name is not root.
USER 10001:10001
EXPOSE 8080
# The image's own `curl`, with no shell around it. So the address is written
# out: a container that is told another port (SERVER_PORT), or a path to put
# before every address (`server.servlet.context-path`), changes it here and in
# the probes of deploy/kubernetes/base/api.yaml as well. And never by way of a
# proxy: Docker hands the one it is told of to every container, and `curl`
# would ask it for 127.0.0.1 and call a service that is up unhealthy.
# Whether the database answers is another question (/health/ready), and no
# reason to call the container unhealthy. Kubernetes does not read this line.
HEALTHCHECK --interval=10s --timeout=3s --start-period=30s --retries=3 \
  CMD ["curl", "--fail", "--silent", "--noproxy", "*", "--output", "/dev/null", "http://127.0.0.1:8080/health"]
# Java itself and not a shell around it, so that the signal a container is
# stopped with reaches it and requests in flight are answered. An argument
# given to the container is one for the service.
#
# Its heap may take half of the memory the container may use. Left to itself
# Java takes a quarter, and a container given 768 megabytes would fail for want
# of memory with more than half of them unused. Much above half leaves too
# little for what is not the heap (the classes, the compiled code, a stack for
# each thread), and the container is then killed from outside with nothing
# said. In a container with no limit it is half of the machine's.
#
# A service that has run out of heap ends, and is started again. Java's own way
# is to fail whichever thread asked and go on, and what goes on may answer its
# health check and nothing else.
#
# It writes to one folder, /tmp, where Tomcat makes its own as it starts: on a
# file system that is read-only, give it that one (`--read-only --tmpfs /tmp`).
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=50", "-XX:+ExitOnOutOfMemoryError", "-jar", "service.jar"]

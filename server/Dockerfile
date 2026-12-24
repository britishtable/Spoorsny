# The Spoorsny server as one image: built with the JDK, run on the JRE.
#
#   docker build -t spoorsny-server server
#
# The build expects routes-index.json beside this file (the app's build/data/routes-index.json,
# or the copy the site publishes at /data/routes-index.json): the server fills its route table
# from it at start, so reviews and reports can be checked against real routes.
# It expects landmark-index.json there too (app/build/data/landmark-index.json, or the site's
# /data/landmark-index.json): the landmarks a hiker can tick, loaded the same way.
FROM eclipse-temurin:21-jdk AS build
WORKDIR /src
COPY mvnw pom.xml ./
COPY .mvn .mvn
# A Windows checkout gives the wrapper CRLF line ends, which the shell here cannot run.
RUN sed -i 's/\r$//' mvnw && chmod +x mvnw && ./mvnw -B -q dependency:go-offline
COPY src src
# The tests need Docker for their database and run in CI (server.yml), not here.
RUN ./mvnw -B -q package -DskipTests && cp target/server-*.jar /app.jar

FROM eclipse-temurin:21-jre
RUN useradd --system --no-create-home spoorsny
WORKDIR /app
COPY --from=build /app.jar app.jar
COPY routes-index.json routes-index.json
COPY landmark-index.json landmark-index.json
# A small machine: most of its memory to the heap, and the collector that needs least.
ENV KAAPSPOOR_ROUTES_INDEX=/app/routes-index.json \
    KAAPSPOOR_LANDMARK_INDEX=/app/landmark-index.json \
    JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=65 -XX:+UseSerialGC -Xss512k"
USER spoorsny
EXPOSE 8080
ENTRYPOINT ["java", "-jar", "app.jar"]

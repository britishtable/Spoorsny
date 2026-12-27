# Spoorsny for Android

The website, bundled into an app by Capacitor. Run the commands from `app/`.

Needs Android Studio, for its JDK 21 and the Android SDK (platform 36), and the fonts, route data and
map tiles in `app/static/`. `npm run android` stops and says so when something is missing.

## Maps are not inside the app

The app carries routes and write-ups but no maps, which keeps it near 11 MB. With signal it reads each
region's map from `https://tiles.spoorsny.app`. A hiker downloads the regions they want under
Settings, Downloaded maps; those are kept in the app's own storage and work with no signal. The
app's addresses come from `src/lib/map/tile-regions.json`, the committed list of every map file. The
site publishes the same list, and a downloaded region whose version differs from the site's is offered
an update. Without a download, the app shows the map versions it was built with. Of the maps, the build
needs only the two country ones in `app/static/tiles/`, which go inside the app. Maps must be published
(`npm run tiles:publish`) before an app that lists them is released.

## The signing key

Spoorsny has one signing key, in two files outside the repo:

- `~/.kaapspoor/kaapspoor-test.jks`, the key
- `~/.kaapspoor/keystore.properties`, where the key is and its password

Every build, debug or release, is signed with this key. On a second computer, copy both files across.

**Back both files up now**, somewhere other than this computer, such as a password manager. Android only
updates an app with a build signed by the same key. If either file is lost, the only way to install a new
build is to uninstall the app, which deletes the hikes logged on the phone. That is also why the build
stops when the key is missing, rather than making another.

The build also refuses any other key. `android/signing-cert.sha256` records the SHA-256 of the right key's
public certificate, which is not a secret. Build with `npm run android`: the build refuses Android Studio's
Generate Signed App Bundle or APK, which signs with whatever key it is given.

Builds from Google Play are signed by a second key, which Google made and keeps: its fingerprint is in
`android/play-signing-cert.sha256`. Ours is the upload key there. A phone cannot move between the two
without uninstalling.

`npm run android:key` made the key, and refuses to make another while one is recorded. Only if the key is
lost for good and no phone has the app: `npm run android:key -- --replace-recorded-key`, then put the
fingerprint it prints in `signing-cert.sha256`, and back up the new pair. It never overwrites either file.

To restore: put both files back in `~/.kaapspoor/`. If the home folder has moved, correct `storeFile` in
`keystore.properties` (a full path, with forward slashes). To keep the properties somewhere else, set
`KAAPSPOOR_KEYSTORE_PROPERTIES` to the file's full path.

## Install over USB

1. On the phone: Settings, About phone, tap Build number seven times. Then in Developer options, turn on
   USB debugging.
2. Plug it in, unlock it, and allow this computer.
3. `npm run android`, or `npm run android -- --debug` for a build Chrome can inspect at
   `chrome://inspect`.

It builds the app and installs it over the one already there, keeping its hikes. With no phone, or
several, it prints where the APK is instead. If the install fails, don't uninstall the app to get round it.

## From KaapSpoor to Spoorsny

The app was called KaapSpoor, with the id `za.kaapspoor.app`; it is now Spoorsny, `za.spoorsny.app`.
Android treats a new id as a new app, so the first Spoorsny build installs beside KaapSpoor, not over it,
and starts with nothing logged. KaapSpoor keeps its hikes and its recorded track until it is uninstalled.
To carry the journal across, use Settings, Export my data in KaapSpoor, then Settings, Import in Spoorsny.
A recorded track can only be exported, as a GPX file; Spoorsny cannot load one back. The signing key, its
folder `~/.kaapspoor/` and `KAAPSPOOR_KEYSTORE_PROPERTIES` keep their names.

## Send the APK by hand

`npm run android` with no phone connected, then send
`android/app/build/outputs/apk/release/app-release.apk`. Opening it on the phone asks once to allow
installing from that app.

## Version numbers

The version code is the number of commits, so each build installs over the last one.

**On an emulator only**, `./gradlew :app:assembleDebug -PversionCodeOverride=<n>` from `android/`, with
`JAVA_HOME` set to a JDK 21, builds another number, to try an update without a commit. Never install one
on a phone: a high number blocks every later normal build, and the only way out, uninstalling, deletes
the hikes.

## Readable crash reports

Crash reports from the app's web code are minified unless Sentry has the build's source maps. A
build run with `SENTRY_AUTH_TOKEN` set (a Sentry token with release and source-map rights for
`student-trove/spoorsny`) makes them, uploads them to Sentry's EU region under the release the app
reports, `za.spoorsny.app@0.1.<n>+<n>`, and deletes them, so none goes into the APK. Without the token
nothing is uploaded, which is the normal local build. Upload from the build you install or send: a
build numbered with `-PversionCodeOverride` reports another release, and its maps will not match.

## The track recorder is the app's own

Recording does not go through a Capacitor community plugin. `app/src/main/java/za/spoorsny/app/track/`
holds a foreground service that asks Android for positions, judges every one of each batch
(`TrackFilter`, the same rule as `acceptFix` in `src/lib/track/track.ts`, tested on the same
cases in `src/lib/track/accept-cases.json`) and appends each new point to
`files/track/points.csv` itself. The page reads the stored points by number
(`src/lib/native/track-source.ts`) whenever it is awake, so nothing depends on the WebView
running with the screen off, and a recording carries on after Android kills the process.

- With the app in view positions arrive as they are made; out of view, in batches up to 20 s late.
- `files/track/log.txt` (and `log.prev.txt` for the recording before) says what the service saw:
  start, resume, stop, each batch and its age, GPS availability, and the phone's power state.
  Settings has "Share recording log". On a debug build:
  `adb shell run-as za.spoorsny.app cat files/track/log.txt`.
- Java unit tests: `./gradlew :app:testDebugUnitTest` from this folder.
- Only "while using the app" location is asked for: the service's notification is what lets it
  run with the screen off. There is no wake lock and no battery-optimisation exemption request;
  the sheet before recording sends the hiker to the phone's settings instead.

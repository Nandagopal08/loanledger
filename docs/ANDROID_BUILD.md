# Android build guide

App name **LoanLedger**, package **com.loanledger.app**, Expo SDK 58 /
React Native 0.88. App icon, adaptive icon (with monochrome layer) and splash
screen are in [mobile/assets](../mobile/assets) and configured in
[mobile/app.json](../mobile/app.json).

## Configuration

Values are baked in at build time ([mobile/app.config.ts](../mobile/app.config.ts)):

| Variable | Purpose |
| --- | --- |
| `EXPO_PUBLIC_API_URL` | API base URL ending in `/api/v1`. Emulator → host: `http://10.0.2.2:4000/api/v1`. Production: `https://…` |
| `ALLOW_CLEARTEXT_HTTP` | `true` only for test builds talking to an `http://` server. Production must use HTTPS |
| `EAS_PROJECT_ID` | from `npx eas-cli init`; needed for remote push notifications |

Put them in `mobile/.env` for local commands, or in `eas.json` / EAS
environment variables for cloud builds.

## 1. Development

```bash
cd mobile
npm install
npx expo start              # Expo Go: quick UI work (no remote push on Android)
npx expo run:android        # development build on a running emulator / USB device
```

Start an emulator from Android Studio's Device Manager, or with
`$ANDROID_HOME/emulator/emulator -avd <name>`. The backend must be running
(`cd backend && npm run dev`).

Cloud development build: `npx eas-cli build --profile development --platform android`.

## 2. Local release builds (no Expo account needed)

Requirements: Android SDK (`ANDROID_HOME`), JDK 17 or 21 (`JAVA_HOME`), and
network access for Gradle on the first build.

```bash
cd mobile
export ANDROID_HOME=$HOME/Library/Android/sdk          # macOS default
export JAVA_HOME=$(/usr/libexec/java_home -v 21)
export EXPO_PUBLIC_API_URL=https://api.yourdomain.in/api/v1

npx expo prebuild --platform android --clean            # generates android/ (git-ignored; never edit by hand)
cd android
./gradlew assembleRelease     # APK -> android/app/build/outputs/apk/release/app-release.apk
./gradlew bundleRelease       # AAB -> android/app/build/outputs/bundle/release/app-release.aab
```

Install the APK on a connected device or emulator:

```bash
adb install -r android/app/build/outputs/apk/release/app-release.apk
```

**Signing.** A freshly prebuilt project signs `release` with the Android
**debug keystore**. That is fine for testing an APK, but **Google Play rejects
it**. For store builds, either use EAS (recommended: it creates and stores the
upload keystore for you), or create your own:

```bash
keytool -genkeypair -v -storetype PKCS12 -keystore loanledger-upload.jks \
  -alias loanledger -keyalg RSA -keysize 2048 -validity 10000
```

Then configure `signingConfigs.release` in `android/app/build.gradle` through a
config plugin or EAS credentials. Never commit the keystore or its passwords
(`*.jks` and `*.keystore` are git-ignored).

## 3. EAS cloud builds (recommended for Play Store)

```bash
cd mobile
npx eas-cli login
npx eas-cli init                       # creates the project; set EAS_PROJECT_ID to the printed id
npx eas-cli build -p android --profile preview          # installable APK (internal testing)
npx eas-cli build -p android --profile production       # signed AAB for Google Play
npx eas-cli build -p android --profile production-apk   # signed release APK
npx eas-cli submit -p android --profile production      # upload the AAB to Play Console
```

Profiles are in [mobile/eas.json](../mobile/eas.json). Set `EXPO_PUBLIC_API_URL`
for each profile with `npx eas-cli env:create` or in `eas.json` → `env`.
Increase `android.versionCode` in `app.json` for every Play Store upload.

## Push notifications

1. `npx eas-cli init` and set `EAS_PROJECT_ID`.
2. Upload FCM credentials: `npx eas-cli credentials` → Android → Google Service Account / FCM V1 key (from Firebase console).
3. Install a development or production build (Expo Go on Android cannot receive remote push).
4. In the app: Settings → "Push notifications on this device". The token is registered with the API. The API records `SENT` when Expo accepts a message and `DELIVERED` only after Expo's receipt confirms it.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| "Cannot reach the server" on the login screen | Check that `EXPO_PUBLIC_API_URL` is shown at the bottom of the login card. Emulator: `10.0.2.2`. Phone: your PC's LAN IP + `ALLOW_CLEARTEXT_HTTP=true` build, or HTTPS |
| Gradle wrapper download times out | Retry; behind slow networks raise `networkTimeout` in `android/gradle/wrapper/gradle-wrapper.properties` |
| `SDK location not found` | `export ANDROID_HOME=…` or create `android/local.properties` with `sdk.dir=…` |
| Push "No EAS projectId configured" | Set `EAS_PROJECT_ID` and rebuild |

## Downloadable APK

The most recently built APK is copied to `dist/LoanLedger.apk`, and the backend serves it:

- `GET /download`: a simple page with an install link (open it in a phone browser)
- `GET /download/android`: the APK itself (`application/vnd.android.package-archive`)

Set `APK_PATH` to serve a different file. After every `./gradlew assembleRelease`, copy the new build:

```bash
cp mobile/android/app/build/outputs/apk/release/app-release.apk dist/LoanLedger.apk
```

> The APK points at the API URL that was baked in at build time (`EXPO_PUBLIC_API_URL`).
> The current build uses `http://10.0.2.2:4000/api/v1`, which only works on the Android emulator.
> For a real phone, rebuild with your LAN IP (e.g. `http://192.168.1.20:4000/api/v1` plus `ALLOW_CLEARTEXT_HTTP=true`) or an HTTPS URL.
> The current build is signed with the debug keystore, so use it for testing only. Configure a release keystore or EAS credentials before you distribute it.

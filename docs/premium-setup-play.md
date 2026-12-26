# Setting up Premium in Google Play and RevenueCat

What you do by hand so that the Android app can sell Premium, in the order it has to happen. Until step 11
the app shows nothing about Premium to anyone, even once it has its key, and the server answers "Premium
can't be bought here yet."

Menu names are from Google's and RevenueCat's help pages, read on 26 December 2026 (listed at the end). If a
button has moved, go by the name of the thing.

**Names that must be typed exactly.** The app and server look for these:

| What | Value |
|---|---|
| Android package | `za.spoorsny.app` |
| Google Play subscription, product ID | `premium` |
| Base plans | `monthly`, `yearly`, `yearly-tester` |
| RevenueCat products | `premium:monthly`, `premium:yearly`, `premium:yearly-tester` |
| RevenueCat entitlement | `premium` |
| RevenueCat offering | `default`, and it must be the default one |
| Webhook address | `https://api.spoorsny.app/api/v1/billing/revenuecat` |

**Keep out of the repository and out of chats:** the `sk_` key, the webhook secret, and the Google JSON key
file.

**Waiting time.** Google's checks on a payments profile can take days, and Google's permissions for
RevenueCat up to 36 hours. Steps 1, 2 and 6 are worth starting first.

## 1. Check what Google will show about you, then set up payments

Setting up payments can put the address on your payments profile on the public store page.

1. Play Console, **Manage account**, **Account details**, "Developer profile". It lists what may be shown
   publicly.
2. Make sure the address and developer phone number there are ones you are happy for anyone to see. If not,
   stop and change them first.
3. Then set up the payments (merchant) profile for Student Trove, with its bank account and tax details.

## 2. Create the app in Play Console

1. **Create app**. Name: Spoorsny. Package name: `za.spoorsny.app` (permanent). Language, "App", "Free", and
   a contact email.
2. Accept the declarations and the Play App Signing terms.

**The signing key: decide this before anyone installs from Google Play.** Phones that have Spoorsny now have
it signed with your own key. If Google makes a new key, the Google Play version cannot install over those,
and uninstalling deletes the hikes on the phone. So tell Google to use yours:

1. In your app, **Protected with Play**, **Play Store distribution**, **Go to Play app signing**.
2. Choose to change the key, and to use your own key. Google shows the steps for exporting it from
   `kaapspoor-test.jks` (in the `.kaapspoor` folder of your home folder).
3. Compare the SHA-256 fingerprint shown there with `app/android/signing-cert.sha256`. They must be the
   same. If they are not, the links that open the app from spoorsny.app also stop working.

## 3. Upload a build to the internal track

Play Console lets you make a subscription only after it has a build that contains Google's billing library.
This version has it. Build from `main` once this work is merged.

In PowerShell, from the `app` folder:

```powershell
npm ci
npm run build:native
npx cap sync android
$env:JAVA_HOME = 'C:\Program Files\Android\Android Studio\jbr'
cd android
./gradlew :app:bundleRelease
./gradlew --stop
```

The file is `app/android/app/build/outputs/bundle/release/app-release.aab`. (`npm run android` makes an APK,
which is not what Google Play takes.)

1. **Test and release**, **Testing**, **Internal testing**. On the **Testers** tab, create an email list with
   your Google account and one or two others.
2. Create a release, upload the `.aab`, and roll it out to internal testing.
3. Copy the testers' link and open it on the phone, signed in as a tester. **Products don't load for an
   account that hasn't opened this link.** It can take some hours to start working the first time.

The version number is the number of commits, and Google Play refuses a number it has had. The second build,
in step 10, needs at least one more commit on `main` than this one.

## 4. Create the subscription

**Monetize with Play**, **Products**, **Subscriptions**, **Create subscription**. Product ID `premium`, name
"Spoorsny Premium". The product ID can never be changed or used again, so check it before saving.

Add three base plans. For each: **Auto-renewing**, available in the countries you will sell in, grace period
and account hold left at their defaults, **Resubscribe** allowed.

| Base plan ID | Billing period | Price in South Africa |
|---|---|---|
| `monthly` | Monthly | R49 |
| `yearly` | Yearly | R399 |
| `yearly-tester` | Yearly | R299 |

**Activate** each one. In the subscription settings, leave pausing off.

Then add a free week to each of the three. **Add offer**, choose the base plan, and set:

- Offer ID: `free-week`
- Eligibility: **New customer acquisition**, never had this subscription
- One phase: **Free trial**, 7 days
- **Save**, then **Activate**

## 5. Licence testers

Licence testers pay with Google's test cards and are never charged. **Anyone else who buys on the internal
track pays real money.**

**Manage account**, **Play apps settings**, **Monetization settings**, **License testing**. Select the email
list from step 3 and save.

Use a phone with a screen PIN and only the one tester's Google account signed in. Test subscriptions run
fast: a free week lasts 3 minutes, a month 5 minutes, a year 30 minutes, and they stop after six renewals.
What to try is under step 11.
Spoorsny's reminder email and notice, two days before a free week ends, will therefore come almost at once.

## 6. Let RevenueCat read your Google Play sales

RevenueCat needs a Google "service account". Its own page has a script that does the Google Cloud part, and
recommends it:
https://www.revenuecat.com/docs/service-credentials/creating-play-service-credentials

1. In [Google Cloud](https://console.cloud.google.com), choose or create a project for Spoorsny and copy its
   project ID.
2. Open the [Cloud Shell Editor](https://console.cloud.google.com/cloudshelleditor), make a file called
   `credentials.sh`, paste in RevenueCat's script, put your project ID in its `PROJECT_ID` line, and run
   `bash credentials.sh`. It makes `revenuecat-key.json`.
3. Download `revenuecat-key.json`, then delete it from Cloud Shell.
4. Open the file and copy the `client_email` address. In Play Console, **Users and permissions**, invite that
   address, with these permissions:
   - View app information and download bulk reports (read-only)
   - View financial data, orders, and cancellation survey responses
   - Manage orders and subscriptions
   - Manage store presence

To do it by hand instead of with the script: turn on the Google Play Android Developer API, the Google Play
Developer Reporting API and Pub/Sub; create a service account called `revenuecat-service-account` with the
roles Pub/Sub Editor and Monitoring Viewer; and create a JSON key for it.

## 7. Add the Android app to RevenueCat

In the existing RevenueCat project **Spoorsny**:

1. **Apps**, add a Google Play app. Package `za.spoorsny.app`. Upload `revenuecat-key.json` as its service
   account credentials, save, then delete the file from your computer.
2. If RevenueCat says the credentials are invalid, wait: it can take 36 hours. Changing the description of a
   product in Play Console and saving it often speeds this up.
3. **Project settings**, **General**, transferring purchases: **Keep with original App User ID**. This is
   what stops one subscription being passed from one Spoorsny account to another. It applies to every app in
   the project.

Then Google's instant notifications, so that a cancellation or failed payment reaches us in minutes:

4. In the Google Play app's settings in RevenueCat, press **Connect to Google** and copy the topic ID. Leave
   "Track new purchases from server-to-server notifications" **off**.
5. In Play Console, **Monetize with Play**, **Monetization setup**: paste it as the topic name, choose
   **Subscriptions, voided purchases, and all one-time products**, and save.
6. Press **Send test notification**. RevenueCat's page for the app should show a recent "Last received".

If step 4 or 6 fails with a message about a "permitted customer", or Google won't accept its own
notifications account, your Google Cloud organisation has "Domain Restricted Sharing" on. RevenueCat's page
on Google server notifications explains how to lift it for this project.

## 8. Create the products, entitlement and offering in RevenueCat

1. **Product catalog**, **Products**: import the three from Google Play, or add them by hand as
   `premium:monthly`, `premium:yearly` and `premium:yearly-tester`.
2. **Entitlements**, **+ New entitlement**: `premium`. Attach all three products.
3. **Offerings**, **+ New**: `default`, with three packages:

   | Package | Product |
   |---|---|
   | Monthly | `premium:monthly` |
   | Annual | `premium:yearly` |
   | Custom, called `yearly-tester` | `premium:yearly-tester` |

   Make sure it is marked as the default offering. The app shows only what is in it. The tester price is in
   it for everyone, and the app shows it only to closed testers. The server decides who they are.

## 9. Give the server its two values

1. Make a long random secret for the webhook, for example with a password manager: 40 or more letters and
   digits, no spaces. Keep a copy.
2. Check the RevenueCat account's plan first. RevenueCat's page says: "Webhooks are available on our Pro
   plan. If you are on one of our legacy plans without access to webhooks, migrate to our new Pro plan to get
   access." An older account may have to be moved over; read what that costs before you do.
3. RevenueCat, **Integrations**, **Webhooks**, **Add new configuration**:
   - URL: `https://api.spoorsny.app/api/v1/billing/revenuecat`
   - Authorization header: the secret, exactly, with nothing before it
   - Production **and** sandbox purchases, all events
4. RevenueCat, **API keys**, **+ New secret API key**. If it asks for a version, choose V1. It starts with
   `sk_`.
5. Set both on the server. This restarts it:

```sh
fly secrets set -a spoorsny-api KAAPSPOOR_PREMIUM_REVENUECAT_API_KEY="<the sk_ key>" KAAPSPOOR_PREMIUM_REVENUECAT_WEBHOOK_SECRET="<the webhook secret>"
```

6. Send a test event from the webhook's page in RevenueCat. It should be answered with 200. 401 means the two
   secrets differ; 404 means one of the values is missing on the server.

## 10. Give the app its value and upload it again

1. RevenueCat, **API keys**: copy the **public** key of the Google Play app. It starts with `goog_`. It is
   not a secret.
2. Create the file `app/.env.production.local`, which git ignores, with this one line:

```
VITE_REVENUECAT_ANDROID_KEY=goog_...
```

3. Build and upload to the internal track again, as in step 3. The build stops if the key is the wrong kind.

Every later build made on this computer will have the key. To make one that can't sell, remove the line.

## 11. Let the testers buy

```sh
fly secrets set -a spoorsny-api KAAPSPOOR_PREMIUM_MODE=TESTERS
```

Closed testers and admins may now buy, once they are signed in. Nobody else sees Premium mentioned, signed in
or not, unless they have been given it. **Do not set it to `ON` yet.** The app
does not have Premium's extras (more regions, more photos, the badge) until plans 4 and 5, so there would be
nothing to sell.

A test purchase gives Premium only to an admin's account or one that used a tester's code. For anyone else
the server ignores it.

**Before you give anyone a tester's code**, try all of this on the phone with a licence tester's Google
account:

1. Settings, **Spoorsny Premium**, start a free week. The page says it is on within seconds.
2. Cancel it in Google Play, and see the page say when it ends.
3. Sign in to the same Spoorsny account on another phone: Premium is there.
4. Sign in to a different Spoorsny account on the first phone and press **Restore purchases**: it says the
   subscription belongs to another account.
5. Delete a test account that has a subscription: Google Play shows it cancelled, and the email arrives.

Then these, which could not be settled from the documentation or by our own tests. Each needs a real test
purchase. If one doesn't do what it says here, don't let testers in until it is fixed.

6. **Cancelling after a renewal.** Subscribe monthly, wait until it has renewed at least once (5 minutes; the
   order number in RevenueCat then ends in `..0` or higher), and delete the Spoorsny account. Google Play must
   show the subscription cancelled, and the email must say so.
7. **A refunded yearly plan, then a new monthly one.** Refund a yearly test purchase in Play Console and end it,
   then subscribe monthly from the same Spoorsny account. The page must show the monthly plan with Premium on.
   RevenueCat keeps one entry for all our plans, the one with the latest end date, so the refunded year could
   hide the new month.
8. **Just after monthly to yearly.** Press **Switch to yearly**. The page must show the yearly plan with Premium
   still on, Google Play must show one subscription and not two, and the charge must come when the month ends.
9. **A deleted account's subscription in a new account.** Delete an account whose subscription has time left,
   make a new one on the same phone, give it a tester's code, and press **Restore purchases**. The time left
   must come with it.
10. **A payment that fails.** In Google Play, change the subscription's payment method to the test card that
    always declines, and wait for the renewal. The page must first say that Premium stays on (5 minutes), then
    that it is off because of the payment (10 minutes more). Fix the card, and it must come back. RevenueCat
    doesn't say outright that a subscription is on hold, so the server works it out.
11. **A refund that leaves the subscription running.** In Play Console, refund a subscription without revoking
    it, then delete the Spoorsny account. Google Play must show the subscription cancelled. The server takes
    any refunded subscription as finished and doesn't cancel it, so if Google Play still shows a next payment,
    cancel it there, and the server must be changed before testers come in.
12. **Google's checks on the build.** After uploading in steps 3 and 10, read every warning and error Play
    Console shows for the release, and the pre-launch report if there is one.

At launch, also set `KAAPSPOOR_PREMIUM_TESTER_OFFER_UNTIL` to 30 days later, for example
`2027-06-01T00:00:00Z`. After that a closed tester who never took the R299 price is no longer offered it.
Those who took it keep it.

**To switch selling off again:** `fly secrets set -a spoorsny-api KAAPSPOOR_PREMIUM_MODE=OFF`. That also turns
Premium off for everyone who has it, so once people have paid, use it only in an emergency.

## Where these steps come from

- Google: [create an app](https://support.google.com/googleplay/android-developer/answer/9859152),
  [app signing](https://support.google.com/googleplay/android-developer/answer/9842756),
  [internal test](https://support.google.com/googleplay/android-developer/answer/9845334),
  [subscriptions](https://support.google.com/googleplay/android-developer/answer/140504),
  [licence testing](https://support.google.com/googleplay/android-developer/answer/6062777),
  [test timings](https://developer.android.com/google/play/billing/test)
- RevenueCat: [service credentials](https://www.revenuecat.com/docs/service-credentials/creating-play-service-credentials),
  [Google server notifications](https://www.revenuecat.com/docs/platform-resources/server-notifications/google-server-notifications),
  [restore behaviour](https://www.revenuecat.com/docs/projects/restore-behavior),
  [products](https://www.revenuecat.com/docs/offerings/products-overview),
  [webhooks](https://www.revenuecat.com/docs/integrations/webhooks),
  [API keys](https://www.revenuecat.com/docs/projects/authentication),
  [Google Play testing](https://www.revenuecat.com/docs/test-and-launch/sandbox/google-play-store)

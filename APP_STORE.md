# App Store Connect: what to enter by hand

`store.config.json` holds the listing (name, subtitle, description, keywords, URLs, categories).
Push it with `eas metadata:push` once the first build has been uploaded. Everything below
can't be pushed from there and is entered in App Store Connect.

## 1. App Privacy (App → App Privacy)

Based on the privacy policy (reherza.com/privacy) and what the app sends.

| Data type | Collected because | Linked to the user | Used for tracking |
|---|---|---|---|
| Contact Info → Name | Account | Yes | No |
| Contact Info → Email Address | Account and sign-in | Yes | No |
| Contact Info → Phone Number | Asked at sign-up | Yes | No |
| Identifiers → User ID | Account | Yes | No |
| User Content → Audio Data | Your recorded lines, uploaded for feedback and replay | Yes | No |
| User Content → Photos or Videos | Self-tapes saved to the account | Yes | No |
| User Content → Other User Content | Scripts you import; Feedback form answers (purpose: also Analytics) | Yes | No |
| Usage Data → Product Interaction | Rehearsal history (lines run, duration, scores) | Yes | No |
| Purchases → Purchase History | Plans and credits bought in the app | Yes | No |
| Diagnostics → Other Diagnostic Data | Server logs: app version, OS, timestamps (policy §7) | Yes | No |

Purpose for every row: **App Functionality**. Tracking: **No** (no ads, no third-party analytics).
Not collected by the app: location, contacts, health, browsing history.
OpenAI and ElevenLabs process data on Reherza's behalf; they're covered by the rows above.

## 2. Age rating (App Information → Age Rating)

Rated from the 12 Library scene summaries (`GET /demo-scenes`). Users' own scripts are private,
so they don't count toward the rating. Expected result: about 13+.

- **No / None** to everything except the rows below. That includes parental controls, age
  assurance, user-generated content (scripts are private), web access (the only web view shows
  the legal pages), social media, chat, location, ads, medical, sexual content, and gambling.
- **Infrequent:** Horror/Fear (The Wire, Detonator), Alcohol/Tobacco/Drugs (Closing Time, set in
  a bar), Dating and Relationships (The Setup, Two Stops Early), Realistic Violence and Guns or
  Other Weapons (Detonator, The Wire, The Briefing).
- **Profanity:** None, unless a Library scene has swearing. Then answer Infrequent.

## 3. App Review information (version page → App Review Information)

- **Sign-in required:** yes. Username `demo@reherza.com`, password: _fill in_.
  Make sure this account has enough credits for voices and feedback during review.
- **Contact:** first name, last name, phone, and email (support@reherza.com): _fill in_.
- **Notes** (paste):

```
Reherza is a rehearsal tool for actors. Please sign in with the demo account
(email and password; social sign-in is not enabled in this build).

To try the core flow:
1. Dashboard: open a scene, or open Library and pick a ready-made scene.
2. Choose your character ("I am playing…"), then tap Start Rehearsal and Start Scene.
   The app reads the other characters aloud. Say your highlighted lines; it moves on
   when you finish speaking. Headphones help but aren't required.
3. When the scene ends, Results shows feedback on your delivery.
4. Back on the scene, Self Tape records an audition with the front camera and a
   teleprompter.

Permissions: the microphone is used only while a scene runs (speech recognition
on the device, and recording your own lines for feedback). The camera is used only
in Self Tape.

Plans and extra credits are in-app purchases: Settings > Subscription. Restore
purchases and the terms are on the same screen. Account deletion: Settings tab → Delete account.
```

## 4. TestFlight (TestFlight → Test Information)

Internal testing needs none of this; adding testers to an internal group is enough.
It's required once you add external testers.

- **Beta App Description:** Reherza is an AI scene partner for actors. It reads every role but yours
  aloud, follows you line by line, scores your delivery, and records your self-tape.
- **Feedback Email:** support@reherza.com
- **Marketing URL:** https://reherza.com · **Privacy Policy URL:** https://reherza.com/privacy
- **Beta App Review:** same demo account and notes as section 3.
- **What to Test** (per build): one or two lines on what changed.

## 5. Before submitting to the App Store (not needed for TestFlight)

- **Screenshots:** iPhone 6.9" (1320 × 2868, portrait), 3 to 10 of them. iPad isn't needed
  (`supportsTablet: false`).
- **Pricing and Availability:** Free, plus the countries you want.
- **In-app purchases:** sign the Paid Apps agreement (Business), create the products, put the
  subscriptions in one subscription group, and attach them all to the version you submit. If the
  backend lists no Apple products, the app shows none, so check `/billing/apple/products` in
  production first. Add a Terms of Use link to the description (Apple requires it for subscriptions).
- **Privacy policy:** it says Apple Sign-In isn't offered. Update it when you enable social sign-in.

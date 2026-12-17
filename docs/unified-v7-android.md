# Conta Android V7 — development branch

The approved Android shell continues using the same application ID, licensed local store, local users, role checks and backup paths. Do not install a debug APK over a customer installation. Use a disposable emulator and fictional shop for validation.

## Login and enrollment

- A fresh install starts with the ordinary login design. Online credentials go to the fixed HTTPS origin configured at build time in `ALKARNA_V7_ORIGIN`. An unset origin disables the new service. Existing local credentials stay on the phone.
- Username `0000` and an empty password open offline activation. The signed text and file paths pass through the existing DeviceLicense validator. They cannot grant a session by themselves. Older approved installations retain their local login and can start enrollment from account settings.
- The private installation credential is protected by Android Keystore. The server must approve the device. A one-use cloud ticket opens the server POS in its own restricted WebView, without the local app bridge. No offline fallback exists for cloud transactions.
- A mirror account needs a valid local license. A new installation can receive a compatible signed offline license from the approving operator. Enrollment asks the local owner to confirm sharing the shop's history. Each saved change and its projected event share an IndexedDB transaction. Events are scoped to the enrolled shop and local database identity. The active app retries after reconnection or every 30 seconds. Only acknowledged event IDs leave the queue.
- The report feed contains projected business data, including line quantities, tenders, margins when known and before/after values. Local credentials and raw backups are excluded. It is a reporting feed, not a restore path. An unacknowledged or oversized event stays pending. The original backup feature remains separate.

## Verification

With the approved Android build dependencies available, run from the repository root.

```sh
python3 scripts/prepare-approved-android.py
gradle -p approved-android :app:compileDebugJavaWithJavac --no-daemon
node scripts/unified-v7.browser.cjs
```

The browser test expects Playwright and Chromium. Set `CHROME_EXE` to a local Chrome executable if needed. It uses a loopback server and a fake NativeHost with synthetic data. It checks activation routing, approval states, owner enrollment, wholesale and carton prices, split payment and debt, stock, profit, invoice edits, cancellation and delivery of change events.

Before any customer distribution, verify fresh and upgraded installations on an emulator, invalid and expired license rejection, device revocation, lost network and retry, the configured staging service, and signed license delivery. No live origin, signing key, store release or customer account is provisioned by this change.

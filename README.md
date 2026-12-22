# Live Translate

A Chrome extension that translates web pages as you scroll, including the text inside images and comics.

[![CI](https://github.com/oOBoomberOo/live-translate/actions/workflows/ci.yml/badge.svg)](https://github.com/oOBoomberOo/live-translate/actions/workflows/ci.yml)

<img src="docs/comic-after.png" width="380" alt="A comic page whose speech bubbles have been translated from vertical Japanese to English">

- **Text inside images.** Reads images with Google Cloud Vision and puts the translation in the speech bubble. On artwork, only the letters are removed and the picture behind them is rebuilt. Drag a box's edge to resize it.
- **Ready before you scroll to it.** Images are translated a few screens ahead, and pages you have seen come from a local cache.
- **Pages stay intact.** Text is swapped in place, layout is not touched, and turning translation off puts everything back.
- **Works on modern sites.** Follows content added while you browse, shadow DOM, and comic readers that swap images.
- **You stay in control of cost.** Uses your own Google API key, shows this month's usage, and can stop at a limit.

## Install

Needs Chrome 125 or later, or another Chromium browser of that age.

1. Download **live-translate.zip** from the [latest release](https://github.com/oOBoomberOo/live-translate/releases/latest) and extract it to a folder you will keep.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the extracted folder.
4. The settings page opens. Paste your [Google API key](#get-a-google-api-key) and click **Save and test**.

### Update

**Automatically, on Windows.** Download [update.ps1](https://github.com/oOBoomberOo/live-translate/releases/latest/download/update.ps1), open PowerShell in the folder you saved it to, and run it with the folder you chose in step 3:

```powershell
powershell -ExecutionPolicy Bypass -File .\update.ps1 -Install -Folder "C:\path\to\live-translate"
```

It adds a scheduled task that checks for a new release when you sign in and every six hours, and replaces the files in that folder. The extension then restarts itself once no tab is being translated, or when Chrome next starts. Run it with `-Uninstall` to stop. If you leave out `-Folder`, it installs the extension in `%LOCALAPPDATA%\Live Translate\extension`.

**By hand.** The popup says when a new version is out. Replace the folder's contents with it and click the reload icon on `chrome://extensions`.

## Use

Open a page, click the Live Translate icon, choose the languages and turn on the switch. The switch applies to the current tab. To translate every tab, turn on **Translate every tab automatically** in Settings.

Small thumbnails are skipped until you enlarge them.

| Setting | What it does |
|---------|--------------|
| Translate every tab automatically | Starts new tabs with translation on |
| Translate text inside images | Turns image reading on or off |
| Read ahead | Translates images before you reach them. Images you never scroll to still count toward your Google usage |
| Stop reading images after | Monthly limit on images sent to Google |
| Never translate these sites | Sites, with their subdomains, to leave alone |

See [PRIVACY.md](PRIVACY.md) for what is sent where.

## Get a Google API key

This extension needs a **Google API key** — a password-like string that lets the extension call Google’s translation and image-reading services. You do not need to be a developer. Follow the steps below carefully.

### Before you start

- You need a normal Google account (Gmail is fine).
- Google’s translation and image services are **paid** after a free monthly allowance. You must add a payment method (credit/debit card) before the key will work. Google usually shows free credits for new accounts; light personal use often stays within the free tier, but you should still set a budget alert (step 7) so you are not surprised by a bill.

### Step-by-step

1. **Open Google Cloud**  
   In your browser, go to [https://console.cloud.google.com/](https://console.cloud.google.com/) and sign in with your Google account.

2. **Create a project**  
   A “project” is just a folder Google uses to group settings.  
   - At the top of the page, open the project picker (it may say **Select a project**).  
   - Click **New Project**.  
   - Give it any name you like (for example, `Live Translate`).  
   - Click **Create**, then make sure that project is selected in the picker.

3. **Turn on billing for the project**  
   Google requires a billing account even if you stay within free usage.  
   - Open the menu (☰) → **Billing**.  
   - Link a billing account, or create one and add a payment method when asked.  
   - Confirm the billing account is linked to the project you just created.

4. **Enable Cloud Translation API**  
   This is the service that translates webpage text.  
   - Go to [https://console.cloud.google.com/apis/library/translate.googleapis.com](https://console.cloud.google.com/apis/library/translate.googleapis.com)  
   - Confirm your project is selected at the top.  
   - Click **Enable**.

5. **Enable Cloud Vision API**  
   This is the service that reads text inside images.  
   - Go to [https://console.cloud.google.com/apis/library/vision.googleapis.com](https://console.cloud.google.com/apis/library/vision.googleapis.com)  
   - Confirm your project is selected at the top.  
   - Click **Enable**.

6. **Create an API key**  
   - Go to [https://console.cloud.google.com/apis/credentials](https://console.cloud.google.com/apis/credentials)  
   - Click **+ Create credentials** → **API key**.  
   - Google will show a long string starting with something like `AIza...`. That is your key.  
   - Click **Copy**, then **Close**.

7. **(Recommended) Limit spending**  
   So a runaway bill is unlikely:  
   - Open the menu (☰) → **Billing** → **Budgets & alerts**.  
   - Create a budget (for example, a few dollars per month) and turn on email alerts.

8. **(Recommended) Restrict the key**  
   On the Credentials page, click your new API key to edit it:  
   - Under **API restrictions**, choose **Restrict key**.  
   - Allow only **Cloud Translation API** and **Cloud Vision API**.  
   - Save.  
   This stops the key from being used for other Google services if it leaks.

9. **Paste the key into the extension**  
   - In Chrome, click the Live Translate extension icon → **Settings**.  
   - Paste the key under **Google API key**.  
   - Click **Save and test**. It checks text and images separately and says what is missing.

You only need **one** key. The same key is used for both translation and image OCR.

### If something goes wrong

| Problem | What to try |
|---------|-------------|
| “API not enabled” or permission errors | Repeat steps 4 and 5, and confirm the correct project is selected. |
| Billing / payment errors | Finish step 3; new keys often fail until billing is linked. |
| Translation works but images do not | Confirm Cloud Vision API is enabled (step 5) and that **Image translation** is turned on in Settings. |
| You lost the key | Create a new API key in Credentials (step 6) and update Settings; you can delete the old key afterward. |

Treat the API key like a password. Do not share it publicly or commit it to GitHub.

## Speed

`npm run benchmark` opens a comic reader with eight 1400 × 2000 pages and measures the time from a page being visible to its translation being visible, scrolling on every 2.5 seconds.

| Seconds until the translation shows | 1.0 | 2.1 |
|---|---|---|
| First page, right after opening the site | 4.2 | 2.4 |
| Following pages | 0.9 to 6.8 | 0 (already there) |
| First page on a second visit | 0.5 | under 0.1 |

Google and the network are simulated so that runs can be compared: 600 ms for reading an image, 120 ms for translation, 50 Mbps down and 20 Mbps up. Real waits depend on your connection and on Google. The text here sits in speech bubbles. Rebuilding artwork behind other text takes extra time: about 0.4 seconds for a page with six large captions, less for typical ones.

## Develop

Needs Node 22.12 or later.

```bash
npm ci
npm run dev        # rebuilds on change; load the dist folder in Chrome
npm test           # unit tests
npm run test:e2e   # browser tests against dist/, with a local stand-in for Google
npm run package    # builds release/live-translate.zip
```

The browser tests need no API key. Run `npx playwright install chromium` once, or set `CHROME_PATH` to a Chromium or Chrome for Testing binary. `npm run test:visual` checks live sites with your own key from `.env` (see `.env.example`).

```
src/
├── background/   service worker: Google APIs, cache, image download, usage
├── content/      runs in pages: finding content, replacing text, overlays
├── popup/        toolbar popup
├── options/      settings page
└── shared/       settings, messages, image preparation, OCR grouping
```

### Release

Every pull request is tested by GitHub Actions. To release, raise `version` in `package.json` (`npm version minor --no-git-tag-version`), add a matching section to `CHANGELOG.md`, and merge to `main`. The workflow tests it, tags it and publishes the zip.

## License

[MIT](LICENSE)

# Privacy

Live Translate has no server, account, analytics or tracking. Its developer receives nothing.

**What is sent, and to whom.** On tabs where translation is on, page text and images near the screen are sent to Google Cloud Translation and Google Cloud Vision, using your own API key. Google's terms for your Cloud project apply. Images are downloaded again from the site that hosts them, without your cookies. Images from the page's own site are read through the page instead.

**Checking for updates.** Unless it was installed from a browser store, the extension asks GitHub twice a day for the number of the latest release. Nothing about you or the pages you read is included.

**What is stored on your computer.** Your API key, a count of this month's usage, and recent translations with the text they came from, so that revisiting a page costs nothing. Translations unused for 30 days are ignored, the oldest are removed as space fills up, and Settings has a button to clear them all. Nothing from incognito windows is saved to disk.

**What Chrome may sync.** Your preferences (languages, switches, blocklist) sync between your browsers if you use Chrome sync. The API key does not.

**Why it asks for access to all sites.** It has to read and change the pages you translate, and to download their images, which often live on other hosts. It stays idle on tabs where translation is off.

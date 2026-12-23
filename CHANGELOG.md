# Changelog

## 2.1.1

- Fixed Korean text being missed in images. Images were always sent to Google with a note to expect Chinese, Japanese and English.
- Korean and Japanese are recognised and translated even when another language is selected under From.
- Korean speech bubbles that sit side by side are no longer joined into one.

Images are read once more after this update, because saved results may lack Korean text.

## 2.1.0

- Text drawn on artwork no longer gets a blurred box. Only the letters and their outline are removed, and the gradient, screentone or drawing behind them is rebuilt. The translation has a thin outline, as comics do.
- Speech bubble outlines that touch the lettering are kept.
- On Windows, an optional updater installs new versions automatically. See Update in the README.
- The popup says when a new version is available.

Images are read once more after this update, because saved results have no rebuilt artwork.

## 2.0.0

### Faster

- Images are translated a few screens ahead, so the text is normally in place before you scroll to it. This can be turned off in Settings.
- Work starts while an image is still downloading, and images on screen always go first.
- Uploads are much smaller: compact images are sent as they are, large ones as a resized JPEG instead of a full-size PNG.
- Pages you have seen before are answered from a cache that is checked before anything is downloaded.

### Better comics

- Translations of vertical Japanese and Chinese use the whole speech bubble instead of being squeezed into the narrow column of the original.
- Speech bubbles keep their own background colour, and short last columns stay with their sentence.
- Readers that swap the picture in place now get new text for each page.

### More reliable

- Images are no longer wrapped or moved, so page layouts and web apps are left intact.
- Overlays line up on cropped and letterboxed images.
- Sentences containing links are translated completely, and turning translation off restores the page exactly.
- Busy or slow Google services are retried, and problems with the API key are explained in the popup.
- The cache no longer grows until image translation stops working.

### Safer

- The API key is no longer synced or readable by web page scripts, and is sent as a header rather than in the address.
- Settings can test the key, show this month's usage, and stop at a monthly image limit.
- Fewer permissions, and nothing from incognito windows is saved.

Requires Chrome 125 or later.

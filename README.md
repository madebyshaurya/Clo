# clo — Virtual Try‑On Chrome Extension

AI‑powered virtual clothing try‑on using Google Gemini 2.5. Load the extension, add clothing images, capture your photo, and see results instantly.

## Quick Start

- Clone: `git clone <this-repo-url>` then open the folder
- Open Chrome: go to `chrome://extensions/`
- Enable Developer mode (top‑right)
- Click “Load unpacked” and select this folder
- Open “Details” → “Extension options” to set up camera + API key

## Configure The API Key (No secrets in Git)

- Open the extension’s Options page → paste your Gemini API key → Save.
- The key is stored locally in Chrome’s storage on your device and is never committed or uploaded by this extension.

Note: The extension only sends your key to Google’s Gemini API when you initiate a try‑on request; it is not stored in any cloud by this project.

## Grant Camera Permission

- Open the extension’s Options page
- Click “Grant Camera Permission” and test the camera

## Use The Extension

- Click the extension icon to open the popup
- Add clothing images: right‑click any image on the web → “Add to clo” or upload in the popup
- Capture or upload your photo
- Click “Try On” to generate a result
- Save or compare results

## Project Structure

```
clo/
├── manifest.json
├── .gitignore
├── icons/
│   └── logo.png
├── pages/
│   ├── popup.html
│   ├── options.html
│   └── offscreen.html
├── src/
│   ├── background.js       # Service worker; API calls; routing
│   ├── popup.js            # Popup UI logic
│   ├── options.js          # Options UI: camera + API key
│   ├── offscreen.js        # Camera capture in offscreen document
│   └── (scripts only)
└── styles/
    ├── popup.css
    └── sidepanel.css
```

## Important Security Notes

- No hardcoded API keys in the repo. The previous inline key was removed.
- `src/secrets.js` is git‑ignored by default. Do not commit real keys.
- Keys set via Options are stored locally in Chrome storage.

## Developing / Tweaking

- Edits to `pages/` and `styles/` reflect immediately when you refresh the extension.
- Background changes require reloading the extension from `chrome://extensions/`.
- The service worker fetches Gemini endpoints:
  - `gemini-2.5-flash-image-preview` (image generation)
  - `gemini-2.5-flash-lite` (cheap metadata extraction)

## Troubleshooting

- Missing API key: the popup prompts you to open Options and save it.
- Camera blocked: open Options → grant permission; ensure no other app is using the camera.
- Cross‑site images: the extension fetches images with appropriate host permissions; ensure the URL is accessible.

## License

Proprietary or personal use. Update this section if you plan to publish with a specific license.

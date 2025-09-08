# clo — Virtual Try‑On Chrome Extension

AI‑powered virtual clothing try‑on using Google Gemini 2.5. Load the extension, add clothing images, capture your photo, and see results instantly.

## Demo

[![Demo Video](https://img.youtube.com/vi/sNmnOqACy7Y/0.jpg)](https://youtu.be/sNmnOqACy7Y)

## Local Development Setup

1. **Clone the repository**
   ```bash
   git clone <this-repo-url>
   cd clo
   ```

2. **Load in Chrome**
   - Open `chrome://extensions/`
   - Enable "Developer mode" (top‑right toggle)
   - Click "Load unpacked" → select this project folder

3. **Configure API Key**
   - Get a Gemini API key from Google AI Studio
   - Click extension icon → "Extension options"
   - Paste your API key → Save
   - *Keys are stored locally in Chrome storage, never committed*

4. **Grant Camera Permission**
   - In Options page → "Grant Camera Permission" → Test camera

## Usage

- Click extension icon to open popup
- Add clothing: right‑click web images → "Add to clo" or upload directly
- Capture/upload your photo → Click "Try On"
- Save or compare results

## Development

**File Changes:**
- HTML/CSS: Refresh extension popup immediately
- JavaScript: Reload extension at `chrome://extensions/`

**Project Structure:**
```
clo/
├── manifest.json          # Extension config
├── pages/                 # HTML pages
├── src/                   # JavaScript logic
├── styles/                # CSS files
└── icons/                 # Extension icons
```

**Security:**
- API keys stored locally only (never committed)
- `src/secrets.js` is git‑ignored

## Troubleshooting

- **Missing API key**: Popup prompts to set it in Options
- **Camera blocked**: Grant permission in Options page
- **Images not loading**: Check URL accessibility and permissions


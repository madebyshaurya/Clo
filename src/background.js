// Service Worker for clo Chrome Extension
const OFFSCREEN_DOCUMENT_PATH = 'pages/offscreen.html';
// Gemini endpoints
const GEMINI_API_URL = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image-preview:generateContent';
// Cheaper multimodal model for quick metadata extraction
const GEMINI_CHEAP_MODEL_URL = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent';

// Optional local .env support (developer convenience). If a `.env` file exists
// at the extension root with a line `GEMINI_API_KEY=...`, we will use it as a
// fallback when the user hasn't saved a key in Options.
let __envLoaded = false;
let __envKey = null;
async function ensureEnvLoaded() {
  if (__envLoaded) return;
  try {
    const url = chrome.runtime.getURL('.env');
    const head = await fetch(url, { method: 'HEAD' });
    if (head.ok) {
      const res = await fetch(url);
      if (res.ok) {
        const text = await res.text();
        for (const raw of text.split(/\r?\n/)) {
          const line = raw.trim();
          if (!line || line.startsWith('#')) continue;
          const eq = line.indexOf('=');
          if (eq === -1) continue;
          const key = line.slice(0, eq).trim();
          const value = line.slice(eq + 1).trim().replace(/^['\"]|['\"]$/g, '');
          if (key === 'GEMINI_API_KEY') {
            __envKey = value;
            break;
          }
        }
      }
    }
  } catch (_) {
    // Ignore missing .env
  } finally {
    __envLoaded = true;
  }
}

// Attempt to lazily load a local secrets file (git-ignored) only if it exists.
let __secretsLoaded = false;
async function ensureSecretsLoaded() {
  if (__secretsLoaded) return;
  try {
    const url = chrome.runtime.getURL('src/secrets.js');
    const res = await fetch(url, { method: 'HEAD' });
    if (res.ok) {
      importScripts('src/secrets.js');
    }
  } catch (_) {
    // ignore if missing
  } finally {
    __secretsLoaded = true;
  }
}


async function getGeminiApiKey() {
  await ensureEnvLoaded();
  await ensureSecretsLoaded();
  try {
    const { geminiApiKey } = await chrome.storage.local.get(['geminiApiKey']);
    if (geminiApiKey && typeof geminiApiKey === 'string' && geminiApiKey.trim()) {
      return geminiApiKey.trim();
    }
  } catch (_) { /* ignore */ }
  if (__envKey && typeof __envKey === 'string' && __envKey.trim()) {
    return __envKey.trim();
  }
  // Optional fallback if a global key was injected by another script
  if (typeof self !== 'undefined' && typeof self.GEMINI_API_KEY === 'string' && self.GEMINI_API_KEY.trim()) {
    return self.GEMINI_API_KEY.trim();
  }
  throw new Error('Missing Gemini API key. Open Options and save your key.');
}

// Create offscreen document for camera access
async function createOffscreenDocument() {
  const existingContexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_DOCUMENT_PATH)]
  });
  
  if (existingContexts.length === 0) {
    try {
      await chrome.offscreen.createDocument({
        url: chrome.runtime.getURL(OFFSCREEN_DOCUMENT_PATH),
        reasons: ['USER_MEDIA', 'BLOBS'],
        justification: 'Camera access for virtual clothing try-on'
      });
      console.log('Offscreen document created successfully');
    } catch (error) {
      console.error('Failed to create offscreen document:', error);
      throw error;
    }
  }
}

// Check if camera permission is available
async function checkCameraPermissionStatus() {
  try {
    // Check stored permission status
    const result = await chrome.storage.local.get(['cameraPermissionGranted']);
    return result.cameraPermissionGranted || false;
  } catch (error) {
    console.log('Could not check stored permission:', error);
    return false;
  }
}

// Convert file to base64
function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// Convert ArrayBuffer or Blob to base64 without stack overflow
async function blobOrBufferToBase64(input) {
  const buffer = input instanceof ArrayBuffer ? input : await input.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000; // 32KB chunks to avoid call stack overflow
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, chunk);
  }
  return btoa(binary);
}

// AI-Enhanced Virtual Try-On using Gemini 2.5 Flash Image (Nano Banana)
// Attempts to generate a new image with the clothing on the person.
// Falls back to the local overlay demo if generation fails.
async function performVirtualTryOn(
  userImageBase64,
  clothingInput,
  clothingType = 'clothing item',
  userMimeType = 'image/jpeg',
  clothingMimeType = 'image/jpeg'
) {
  console.log('Performing AI virtual try-on (Nano Banana) for:', clothingType);
  const clothingBytes = Array.isArray(clothingInput)
    ? clothingInput.reduce((sum, c) => sum + ((c?.data || c?.base64 || c || '').length || 0), 0)
    : (clothingInput?.length || 0);
  console.log('Gemini payload:', {
    userImageBytes: userImageBase64?.length || 0,
    clothingBytes,
    userMimeType,
    clothingMimeType
  });

  // Helper to parse image from Gemini response
  function extractImageFromCandidates(data) {
    try {
      const candidates = data?.candidates || [];
      for (const c of candidates) {
        const parts = c?.content?.parts || [];
        for (const p of parts) {
          // Handle camelCase or snake_case
          const inline = p.inlineData || p.inline_data;
          if (inline && inline.data) {
            return { data: inline.data, mimeType: inline.mimeType || inline.mime_type || 'image/png' };
          }
        }
      }
    } catch (e) {
      console.warn('Failed to extract image from candidates:', e);
    }
    return null;
  }

  try {
    // Normalize clothing list (supports single or multiple items)
    const clothingList = Array.isArray(clothingInput)
      ? clothingInput.map((c) => ({ mimeType: c.mimeType || c.mime_type || 'image/jpeg', data: c.data || c.base64 || c, meta: c.meta }))
      : [{ mimeType: clothingMimeType || 'image/jpeg', data: clothingInput }];

    const multi = clothingList.length > 1;
    // Build meta-guidance if available
    const metaLines = clothingList
      .map((c, i) => {
        const m = c.meta || {};
        const parts = [];
        if (m.itemType) parts.push(`type: ${m.itemType}`);
        if (m.placement) parts.push(`placement: ${m.placement}`);
        if (m.colorPrimary) parts.push(`color: ${m.colorPrimary}`);
        if (m.style) parts.push(`style: ${m.style}`);
        if (m.layeringPriority != null) parts.push(`layering: ${m.layeringPriority}`);
        return parts.length ? `- item ${i + 1}: ${parts.join(', ')}` : null;
      })
      .filter(Boolean)
      .join('\n');

    const instruction = multi
      ? `You are a professional virtual stylist. Compose ONE photorealistic image of the person (first image) wearing ALL following items simultaneously. Place and layer items realistically (hat on head, tops on torso, pants on legs, shoes on feet). Match perspective, scale, lighting, and shadows. Avoid occluding the face. If guidance is provided, follow it. Items details (if any):\n${metaLines}`
      : `Combine these two images to realistically place the ${clothingType} onto the person. Align to the person's pose and body, respect perspective, and match lighting. Output a single photorealistic image of the person wearing the item. Do not add text or watermarks.`;

    // Build parts: text + user + all clothing
    const parts = [
      { text: instruction },
      { inlineData: { mimeType: userMimeType || 'image/jpeg', data: userImageBase64 } },
      ...clothingList.map((c) => ({ inlineData: { mimeType: c.mimeType || 'image/jpeg', data: c.data } }))
    ];

    const generationBody = { contents: [{ role: 'user', parts }] };

    const apiKey = await getGeminiApiKey();
    const genResp = await fetch(`${GEMINI_API_URL}?key=${apiKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(generationBody)
    });

    if (genResp.ok) {
      const data = await genResp.json();
      const imagePart = extractImageFromCandidates(data);
      if (imagePart) {
        console.log('Gemini generated image received');
        return {
          success: true,
          resultImage: imagePart.data,
          mimeType: imagePart.mimeType || 'image/png',
          isDemo: false,
          aiEnhanced: true
        };
      } else {
        console.warn('Gemini response did not include an image; falling back to overlay');
      }
    } else {
      console.warn('Gemini generation failed:', genResp.status, await genResp.text().catch(() => ''));
    }
  } catch (err) {
    console.warn('Gemini call error, will fall back to overlay:', err);
  }

  // Fallback: Create AI-guided composite in offscreen document (local overlay)
  try {
    await createOffscreenDocument();
    return new Promise((resolve) => {
      const messageId = Date.now().toString();

      const handleMessage = (message) => {
        if (message.action === 'aiTryOnComplete' && message.messageId === messageId) {
          chrome.runtime.onMessage.removeListener(handleMessage);
          resolve({
            success: true,
            resultImage: message.resultImage,
            mimeType: 'image/jpeg',
            isDemo: true,
            aiEnhanced: false
          });
        }
      };
      chrome.runtime.onMessage.addListener(handleMessage);

      chrome.runtime.sendMessage({
        action: 'createAITryOn',
        messageId,
        userImageBase64,
        clothingList: Array.isArray(clothingInput)
          ? clothingInput.map((c) => ({ mimeType: c.mimeType || 'image/jpeg', data: c.data || c.base64, meta: c.meta }))
          : [{ mimeType: clothingMimeType || 'image/jpeg', data: clothingInput }],
        clothingType: Array.isArray(clothingInput) && clothingInput.length > 1 ? 'multiple items' : clothingType,
        aiGuidance: null,
        aiEnhanced: false,
        userMimeType: userMimeType || 'image/jpeg',
        clothingMimeType: clothingMimeType || 'image/jpeg'
      });
    });
  } catch (fallbackErr) {
    console.error('Fallback overlay failed:', fallbackErr);
    return { success: false, error: 'Virtual try-on failed: ' + fallbackErr.message };
  }
}



// Message handler
chrome.runtime.onMessage.addListener(async (message) => {
  console.log('Background received message:', message.action);
  
  switch (message.action) {
    case 'generateClothingMeta':
      try {
        const meta = await generateClothingMetadata(message.imageBase64, message.mimeType || 'image/jpeg');
        chrome.runtime.sendMessage({ action: 'clothingMetaReady', id: message.id, meta }).catch(() => {});
      } catch (e) {
        console.warn('Meta generation failed:', e);
        chrome.runtime.sendMessage({ action: 'clothingMetaReady', id: message.id, meta: null }).catch(() => {});
      }
      break;
    // Site preferences removed - using context menu instead
    case 'addClothingFromUrl':
      try {
        // With host_permissions, extension fetch can access cross-origin image bodies.
        const res = await fetch(message.url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        const mimeType = blob.type || 'image/jpeg';
        const base64 = await blobOrBufferToBase64(blob);
        // Persist as pending so UI can ingest after it loads
        try {
          const store = await chrome.storage.local.get(['pendingClothingItems']);
          const pending = Array.isArray(store.pendingClothingItems) ? store.pendingClothingItems : [];
          pending.push({ base64, mimeType, from: 'amazon', ts: Date.now() });
          await chrome.storage.local.set({ pendingClothingItems: pending });
        } catch (e) {
          console.warn('Failed to store pending clothing items:', e);
        }
        // Also broadcast immediately in case UI is already open
        chrome.runtime.sendMessage({ action: 'addClothingItem', imageBase64: base64, mimeType, from: 'amazon' }).catch(() => {});
        // Attempt to open popup to show item just added
        try {
          await chrome.action.openPopup();
        } catch (e) {
          console.warn('Could not open popup after add:', e);
        }
      } catch (err) {
        console.error('Failed to fetch product image:', err);
      }
      break;
    case 'capturePhoto':
      try {
        // Check if we likely have camera permission
        const hasPermission = await checkCameraPermissionStatus();
        
        if (!hasPermission) {
          console.log('Camera permission not granted, suggesting setup');
          chrome.runtime.sendMessage({
            action: 'cameraError',
            error: 'Camera permission not granted. Please setup camera access first.'
          }).catch(() => {});
          return;
        }

        await createOffscreenDocument();
        
        // Forward message to offscreen document
        const tabs = await chrome.tabs.query({active: true, currentWindow: true});
        chrome.runtime.sendMessage({
          action: 'startCamera',
          tabId: tabs[0]?.id
        }).catch(() => {});
        
      } catch (error) {
        console.error('Error in camera capture process:', error);
        chrome.runtime.sendMessage({
          action: 'cameraError',
          error: 'Failed to access camera: ' + error.message
        }).catch(() => {});
      }
      break;
      
    case 'processTryOn':
      try {
        console.log('Processing virtual try-on...');
        const result = await performVirtualTryOn(
          message.userImage,
          message.clothingImages?.length ? message.clothingImages : message.clothingImage,
          message.clothingType || (message.clothingImages?.length > 1 ? 'multiple items' : 'clothing item'),
          message.userMimeType || 'image/jpeg',
          message.clothingMimeType || 'image/jpeg'
        );
        
        chrome.runtime.sendMessage({
          action: 'tryOnComplete',
          result: result
        }).catch(() => {});
      } catch (error) {
        console.error('Try-on processing error:', error);
        chrome.runtime.sendMessage({
          action: 'tryOnComplete',
          result: {
            success: false,
            error: error.message
          }
        }).catch(() => {});
      }
      break;
      
    default:
      console.log('Unknown action:', message.action);
  }
});

// Handle offscreen document messages
chrome.runtime.onConnect.addListener((port) => {
  if (port.name === 'offscreen') {
    port.onMessage.addListener((message) => {
      // Forward messages from offscreen to popup
      chrome.runtime.sendMessage(message).catch(() => {
        // Handle case where popup might be closed
        console.log('Popup not available to receive message');
      });
    });
    
    port.onDisconnect.addListener(() => {
      console.log('Offscreen document disconnected');
    });
  }
});

console.log('clo background script loaded');

// No side panel; popup is defined in manifest and opens on action click.

// Cheap metadata extraction using a multimodal model
async function generateClothingMetadata(base64, mimeType = 'image/jpeg') {
  function defaultMeta() {
    return {
      itemType: 'top',
      placement: 'upper-body',
      colorPrimary: 'unknown',
      style: 'casual',
      material: 'fabric',
      pattern: 'solid',
      layeringPriority: 1
    };
  }

  async function callModel(url, apiKey) {
    const body = {
      contents: [
        {
          parts: [
            {
              text: `You are a clothing tagging assistant. Analyze the image and respond ONLY as JSON with keys: {"itemType": one of [hat,cap,hoodie,shirt,jacket,dress,skirt,pants,shorts,shoes,sweater,top], "placement": one of [head,upper-body,full-body,lower-body,feet,hands], "colorPrimary": primary color word, "style": short style label (casual, formal, sportswear, streetwear), "material": main material, "pattern": simple pattern name (solid, stripes, plaid, floral, logo, graphic), "layeringPriority": integer 0-3 where higher means worn on top}. No extra commentary.`
            },
            { inlineData: { mimeType, data: base64 } }
          ]
        }
      ],
      generationConfig: { responseMimeType: 'application/json' }
    };
    const resp = await fetch(`${url}?key=${apiKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    try {
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
      const meta = JSON.parse(text);
      if (meta && typeof meta === 'object') return meta;
    } catch (_) {
      // ignore parse errors
    }
    return null;
  }

  try {
    const apiKey = await getGeminiApiKey();
    // 1) Try cheap model first
    let meta = await callModel(GEMINI_CHEAP_MODEL_URL, apiKey);
    // 2) Fallback to image preview model
    if (!meta) meta = await callModel(GEMINI_API_URL, apiKey);
    // 3) Final fallback to defaults so UI never shows an error state
    if (!meta) meta = defaultMeta();

    // Normalize
    if (meta.itemType) meta.itemType = String(meta.itemType).toLowerCase();
    if (meta.placement) meta.placement = String(meta.placement).toLowerCase();
    if (meta.layeringPriority == null) meta.layeringPriority = 1;

    return meta;
  } catch (_) {
    // Guarantee a non-null value to avoid UI error overlays
    return defaultMeta();
  }
}

// Content script injection is no longer needed since we use context menus

chrome.runtime.onInstalled.addListener(async () => {
  // Create context menu item for images
  chrome.contextMenus.create({
    id: "add-to-clo",
    title: "Add to clo",
    contexts: ["image"],
    documentUrlPatterns: ["<all_urls>"]
  });

  console.log('Context menu created');
});

// Handle context menu clicks
chrome.contextMenus.onClicked.addListener(async (info) => {
  if (info.menuItemId === "add-to-clo" && info.srcUrl) {
    console.log('Adding image to clo from context menu:', info.srcUrl);
    
    try {
      // Fetch and process the image
      const res = await fetch(info.srcUrl);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const mimeType = blob.type || 'image/jpeg';
      const base64 = await blobOrBufferToBase64(blob);
      
      // Store as pending clothing item
      const store = await chrome.storage.local.get(['pendingClothingItems']);
      const pending = Array.isArray(store.pendingClothingItems) ? store.pendingClothingItems : [];
      pending.push({ base64, mimeType, from: 'context-menu', ts: Date.now() });
      await chrome.storage.local.set({ pendingClothingItems: pending });
      
      // Broadcast to popup if open
      chrome.runtime.sendMessage({ 
        action: 'addClothingItem', 
        imageBase64: base64, 
        mimeType, 
        from: 'context-menu' 
      }).catch(() => {});
      
      // Try to open the popup automatically
      try {
        await chrome.action.openPopup();
      } catch (e) {
        console.log('Could not open popup automatically:', e.message);
      }
      
    } catch (err) {
      console.error('Failed to add image from context menu:', err);
    }
  }
});

// Popup-only mode: no side panel code needed

// Tab listener no longer needed since we don't inject content scripts

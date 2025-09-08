// clo Chrome Extension Popup Script
class CloExtension {
  constructor() {
    this.userImageData = null;
    this.userMimeType = 'image/jpeg';
    this.clothingImageData = null;
    this.clothingMimeType = 'image/jpeg';
    this.clothingType = 'clothing item';
    // Multi-item support
    this.userImages = [];
    this.clothingImages = [];
    this.selectedUserIndex = -1;
    this.selectedClothingIndex = -1;
    this.selectedClothingSet = new Set();
    this.isProcessing = false;
    this.cameraPermissionGranted = false;
    this.currentStream = null;
    
    this.initializeEventListeners();
    this.setupMessageListener();
    this.checkPermissionStatus();
    this.loadPersistedGalleries().then(() => this.ingestPendingClothingFromStorage());
  }

  async checkApiKeyStatus() {
    try {
      const { geminiApiKey } = await chrome.storage.local.get(['geminiApiKey']);
      if (!geminiApiKey) {
        const photoSection = document.getElementById('photoSection');
        if (!photoSection) return;
        const instructionDiv = document.createElement('div');
        instructionDiv.className = 'permission-instruction';
        instructionDiv.innerHTML = `
          <div style="background: #e7f1ff; border: 2px solid #cfe2ff; border-radius: 8px; padding: 16px; margin-top: 12px; color: #084298;">
            <strong>🔑 Gemini API Key Needed</strong><br>
            Open Settings to add your own API key. Your key is stored locally on this device in Chrome storage — nothing is saved in the cloud.
            <div style="margin-top:8px;">
              <button id="openOptionsFromPopup" class="btn btn-secondary">Open Settings</button>
            </div>
          </div>
        `;
        photoSection.appendChild(instructionDiv);
        const btn = instructionDiv.querySelector('#openOptionsFromPopup');
        if (btn) btn.addEventListener('click', () => chrome.runtime.openOptionsPage());
      }
    } catch (_) { /* ignore */ }
  }

  // Batch try-on sequentially over selected clothing
  async performBatchTryOn() {
    if (!this.userImageData || this.selectedClothingSet.size === 0 || this.isProcessing) return;
    this.isProcessing = true;
    this.showProcessing();
    const grid = document.getElementById('resultGrid');
    const single = document.getElementById('resultContainer');
    if (grid) grid.style.display = 'grid';
    if (single) single.style.display = 'none';
    if (grid) grid.innerHTML = '';
    const total = this.selectedClothingSet.size;
    const items = Array.from(this.selectedClothingSet).map(i => ({ idx: i, item: this.clothingImages[i] })).filter(x => x.item);
    try {
      for (let n = 0; n < items.length; n++) {
        const { idx, item } = items[n];
        const label = `Item ${n + 1}/${total}`;
        const result = await this.runSingleTryOn(this.userImageData, item.base64, this.detectClothingType(`item-${idx}`) || 'clothing item', this.userMimeType, item.mimeType);
        if (result.success && result.resultImage) {
          this.appendResultCard(result.resultImage, result.mimeType || 'image/jpeg', label);
        } else {
          this.appendResultCard(null, null, `${label} failed`);
        }
      }
    } finally {
      this.isProcessing = false;
      this.hideProcessing();
      document.getElementById('resultSection').style.display = 'block';
    }
  }

  runSingleTryOn(userB64, clothB64, clothingType, userMime, clothMime) {
    return new Promise((resolve) => {
      const handler = (message) => {
        if (message.action === 'tryOnComplete') {
          chrome.runtime.onMessage.removeListener(handler);
          resolve(message.result);
        }
      };
      chrome.runtime.onMessage.addListener(handler);
      chrome.runtime.sendMessage({
        action: 'processTryOn',
        userImage: userB64,
        userMimeType: userMime || 'image/jpeg',
        clothingImage: clothB64,
        clothingMimeType: clothMime || 'image/jpeg',
        clothingType: clothingType || 'clothing item'
      });
    });
  }

  appendResultCard(imageData, mimeType, caption) {
    const grid = document.getElementById('resultGrid');
    if (!grid) return;
    const card = document.createElement('div');
    card.className = 'result-card';
    const img = document.createElement('img');
    if (imageData) img.src = `data:${mimeType};base64,${imageData}`; else img.alt = 'Failed';
    const cap = document.createElement('div');
    cap.className = 'caption';
    cap.textContent = caption || '';
    card.appendChild(img);
    card.appendChild(cap);
    grid.appendChild(card);
  }

  initializeEventListeners() {
    // Settings gear
    const gear = document.getElementById('openSettingsGear');
    if (gear) gear.addEventListener('click', () => chrome.runtime.openOptionsPage());

    // Camera controls
    const captureBtnEl = document.getElementById('captureBtn');
    if (captureBtnEl) captureBtnEl.addEventListener('click', () => { this.startLiveCamera(); });

    const tpb = document.getElementById('takePictureBtn');
    if (tpb) tpb.addEventListener('click', () => { this.takePictureFromLiveCamera(); });

    const scb = document.getElementById('stopCameraBtn');
    if (scb) scb.addEventListener('click', () => { this.stopLiveCamera(); });

    const rb = document.getElementById('retakeBtn');
    if (rb) rb.addEventListener('click', () => { this.retakePhoto(); });

    const upb = document.getElementById('usePhotoBtn');
    if (upb) upb.addEventListener('click', () => { this.useCurrentPhoto(); });

    // Optional user uploads (side panel)
    const userUploadBtn = document.getElementById('userUploadBtn');
    if (userUploadBtn) {
      userUploadBtn.addEventListener('click', () => {
        const u = document.getElementById('userUpload');
        if (u) u.click();
      });
      const userUpload = document.getElementById('userUpload');
      if (userUpload) {
        userUpload.addEventListener('change', (e) => {
          const files = Array.from(e.target.files || []);
          files.forEach((file) => this.readFileAsBase64(file, (b64, src) => this.addUserImage(b64, file.type || 'image/jpeg', src)));
        });
      }
    }

    // Confirm clothing selection
    const useClothingBtn = document.getElementById('useClothingBtn');
    if (useClothingBtn) {
      useClothingBtn.addEventListener('click', () => {
        if (this.selectedClothingIndex >= 0 && this.clothingImages[this.selectedClothingIndex]) {
          const sel = this.clothingImages[this.selectedClothingIndex];
          this.clothingImageData = sel.base64;
          this.clothingMimeType = sel.mimeType;
          this.checkReadyForTryOn();
          this.persistGalleries();
          // Small visual acknowledgment
          useClothingBtn.textContent = 'Selected ✓';
          setTimeout(() => (useClothingBtn.textContent = 'Use This Clothing'), 1200);
        }
      });
    }

    // Clothing upload
    const ub = document.getElementById('uploadBtn');
    if (ub) ub.addEventListener('click', () => { document.getElementById('clothingUpload')?.click(); });

    const rub = document.getElementById('reuploadBtn');
    if (rub) rub.addEventListener('click', () => { document.getElementById('clothingUpload')?.click(); });

    const cu = document.getElementById('clothingUpload');
    if (cu) cu.addEventListener('change', (e) => { this.handleClothingUpload(e); });

    // Bulk selection controls for clothing
    const selControls = document.getElementById('clothingSelectControls');
    if (selControls) selControls.style.display = 'block';
    const selectAllBtn = document.getElementById('selectAllClothingBtn');
    const clearBtn = document.getElementById('clearSelectedClothingBtn');
    const trySelectedBtn = document.getElementById('trySelectedBtn');
    if (selectAllBtn) selectAllBtn.addEventListener('click', () => {
      this.selectedClothingSet = new Set(this.clothingImages.map((_, i) => i));
      this.renderClothingGallery();
      this.updateSelectedUI();
      this.persistGalleries();
    });
    if (clearBtn) clearBtn.addEventListener('click', () => {
      this.selectedClothingSet.clear();
      this.renderClothingGallery();
      this.updateSelectedUI();
      this.persistGalleries();
    });
    // We no longer show/use a separate "Try Selected" button
    if (trySelectedBtn) trySelectedBtn.style.display = 'none';

    // Try on process
    const tob = document.getElementById('tryOnBtn');
    if (tob) tob.addEventListener('click', () => { this.performTryOn(); });

    // Result actions
    const sb = document.getElementById('saveBtn');
    if (sb) sb.addEventListener('click', () => { this.saveResult(); });

    const ntb = document.getElementById('newTryOnBtn');
    if (ntb) ntb.addEventListener('click', () => { this.resetForNewTryOn(); });

    const rtb = document.getElementById('retryBtn');
    if (rtb) rtb.addEventListener('click', () => { this.hideError(); this.checkReadyForTryOn(); });

    // Compare toggle
    const compareBtn = document.getElementById('compareBtn');
    if (compareBtn) compareBtn.addEventListener('click', () => this.toggleCompare());

    // Catalog toggle
    const toggleCatalogBtn = document.getElementById('toggleCatalogBtn');
    if (toggleCatalogBtn) toggleCatalogBtn.addEventListener('click', () => this.toggleCatalog());

    // Pin functionality removed - now uses persistent side panel

    // Manage Sites modal
    const manageSitesBtn = document.getElementById('manageSitesBtn');
    const closeSitesBtn = document.getElementById('closeSitesBtn');
    if (manageSitesBtn) manageSitesBtn.addEventListener('click', () => this.openSitesModal());
    if (closeSitesBtn) closeSitesBtn.addEventListener('click', () => this.closeSitesModal());
  }

  setupMessageListener() {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      console.log('Popup received message:', message.action);
      this.handleMessage(message);
    });
  }

  async ingestPendingClothingFromStorage() {
    try {
      const { pendingClothingItems } = await chrome.storage.local.get(['pendingClothingItems']);
      if (Array.isArray(pendingClothingItems) && pendingClothingItems.length) {
        for (const item of pendingClothingItems) {
          if (item?.base64) this.addClothingImage(item.base64, item.mimeType || 'image/jpeg');
        }
        await chrome.storage.local.set({ pendingClothingItems: [] });
        await this.persistGalleries();
        console.log('Imported pending clothing items');
      }
    } catch (e) {
      console.warn('Failed to ingest pending clothing items:', e);
    }
  }

  async loadPersistedGalleries() {
    try {
      const { cloUserImages, cloClothingImages, cloSelected } = await chrome.storage.local.get(['cloUserImages','cloClothingImages','cloSelected']);
      if (Array.isArray(cloUserImages)) this.userImages = cloUserImages;
      if (Array.isArray(cloClothingImages)) this.clothingImages = cloClothingImages;
      if (cloSelected) {
        this.selectedUserIndex = cloSelected.user ?? -1;
        this.selectedClothingIndex = cloSelected.clothing ?? -1;
        if (Array.isArray(cloSelected.multi)) this.selectedClothingSet = new Set(cloSelected.multi);
      }
      // Render loaded items
      this.renderUserGallery();
      this.renderClothingGallery();
      // Restore selected previews
      if (this.selectedUserIndex >= 0 && this.userImages[this.selectedUserIndex]) {
        const u = this.userImages[this.selectedUserIndex];
        const img = document.getElementById('userPhoto');
        if (img) img.src = u.src;
        const up = document.getElementById('userPhotoPreview');
        if (up) up.style.display = 'block';
        this.userImageData = u.base64; this.userMimeType = u.mimeType;
      }
      if (this.selectedClothingIndex >= 0 && this.clothingImages[this.selectedClothingIndex]) {
        const c = this.clothingImages[this.selectedClothingIndex];
        const img = document.getElementById('clothingPhoto');
        if (img) img.src = c.src;
        const cp = document.getElementById('clothingPreview');
        if (cp) cp.style.display = 'block';
        this.clothingImageData = c.base64; this.clothingMimeType = c.mimeType;
      }
      this.checkReadyForTryOn();
      this.updateSelectedUI();
    } catch (e) {
      console.warn('Failed to load persisted galleries:', e);
    }
  }

  async persistGalleries() {
    try {
      await chrome.storage.local.set({
        cloUserImages: this.userImages,
        cloClothingImages: this.clothingImages,
        cloSelected: { user: this.selectedUserIndex, clothing: this.selectedClothingIndex, multi: Array.from(this.selectedClothingSet) }
      });
    } catch (e) {
      console.warn('Failed to persist galleries:', e);
    }
  }

  async checkPermissionStatus() {
    try {
      // Check stored permission status
      const result = await chrome.storage.local.get(['cameraPermissionGranted']);
      this.cameraPermissionGranted = result.cameraPermissionGranted || false;
      
      // Try to check actual permission status
      const permission = await navigator.permissions.query({ name: 'camera' });
      this.cameraPermissionGranted = (permission.state === 'granted');
      
      if (!this.cameraPermissionGranted && permission.state === 'denied') {
        this.showPermissionSetupNeeded();
      }
      
    } catch (error) {
      console.log('Could not check camera permission:', error);
      // Try fallback permission check via getUserMedia
      this.checkPermissionViaGetUserMedia();
    }
  }

  

  

  async checkPermissionViaGetUserMedia() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ 
        video: true, 
        audio: false 
      });
      
      // If we got here, permission is granted
      stream.getTracks().forEach(track => track.stop());
      this.cameraPermissionGranted = true;
      await chrome.storage.local.set({ cameraPermissionGranted: true });
      
    } catch (error) {
      if (error.name === 'NotAllowedError') {
        this.cameraPermissionGranted = false;
        this.showPermissionSetupNeeded();
      }
    }
  }

  showPermissionSetupNeeded() {
    const captureBtn = document.getElementById('captureBtn');
    captureBtn.textContent = 'Setup Camera Permission';
    captureBtn.style.background = 'linear-gradient(135deg, #ff6b6b 0%, #ee5a24 100%)';
    
    // Add click handler to open options page
    captureBtn.onclick = () => {
      chrome.runtime.openOptionsPage();
    };

    // Show instruction message
    const photoSection = document.getElementById('photoSection');
    const instructionDiv = document.createElement('div');
    instructionDiv.className = 'permission-instruction';
    instructionDiv.innerHTML = `
      <div style="background: #fff3cd; border: 2px solid #ffeaa7; border-radius: 8px; padding: 16px; margin-top: 12px; color: #856404;">
        <strong>📷 Camera Setup Required</strong><br>
        Click the button above to grant camera permission, then return here to take photos.
      </div>
    `;
    photoSection.appendChild(instructionDiv);
  }

  handleMessage(message) {
    switch (message.action) {
      case 'photoCapture':
        this.handlePhotoCaptured(message.imageData, message.width, message.height);
        break;

      case 'tryOnComplete':
        this.handleTryOnComplete(message.result);
        break;

      case 'error':
        this.showError(message.error);
        break;

      case 'cameraError':
        this.handleCameraError(message.error);
        break;

      case 'addClothingItem':
        this.addClothingImage(message.imageBase64, message.mimeType || 'image/jpeg');
        break;

      default:
        console.log('Unknown message action:', message.action);
    }
  }
  
  // ===== Multi-item support helpers =====
  updateSelectedUI() {
    const count = this.selectedClothingSet.size;
    const countEl = document.getElementById('selectedCount');
    if (countEl) countEl.textContent = `${count} selected`;

    // Update the main Try On button label with the selection summary
    const tryOnBtn = document.getElementById('tryOnBtn');
    const labelEl = tryOnBtn ? tryOnBtn.querySelector('.btn-text') : null;
    if (labelEl) {
      if (count > 0) {
        const names = Array.from(this.selectedClothingSet)
          .map(i => this.clothingImages[i])
          .filter(Boolean)
          .map(c => (c.meta && c.meta.itemType) ? c.meta.itemType : 'item');
        const preview = names.slice(0, 3).join(', ');
        const more = names.length > 3 ? ` +${names.length - 3}` : '';
        labelEl.textContent = `Try On (${preview}${more})`;
      } else if (this.selectedClothingIndex >= 0 && this.clothingImages[this.selectedClothingIndex]) {
        const c = this.clothingImages[this.selectedClothingIndex];
        const n = (c.meta && c.meta.itemType) ? c.meta.itemType : '';
        labelEl.textContent = n ? `Try On (${n})` : 'Try On';
      } else {
        labelEl.textContent = 'Try On';
      }
    }
  }
  readFileAsBase64(file, cb) {
    const reader = new FileReader();
    reader.onload = (e) => {
      const src = e.target.result;
      const b64 = src.split(',')[1];
      cb(b64, src);
    };
    reader.onerror = () => this.showError('Failed to read the uploaded file.');
    reader.readAsDataURL(file);
  }

  addUserImage(base64, mimeType, src) {
    this.userImages.push({ base64, mimeType, src: src || `data:${mimeType};base64,${base64}` });
    this.selectedUserIndex = this.userImages.length - 1;
    this.userImageData = base64;
    this.userMimeType = mimeType;
    const preview = document.getElementById('userPhoto');
    if (preview) preview.src = this.userImages[this.selectedUserIndex].src;
    const up = document.getElementById('userPhotoPreview');
    if (up) up.style.display = 'block';
    this.renderUserGallery();
    this.checkReadyForTryOn();
    this.persistGalleries();
  }

  addClothingImage(base64, mimeType, src) {
    this.clothingImages.push({ base64, mimeType, src: src || `data:${mimeType};base64,${base64}`, metaStatus: 'pending' });
    this.selectedClothingIndex = this.clothingImages.length - 1;
    this.clothingImageData = base64;
    this.clothingMimeType = mimeType;
    const preview = document.getElementById('clothingPhoto');
    if (preview) preview.src = this.clothingImages[this.selectedClothingIndex].src;
    const cp = document.getElementById('clothingPreview');
    if (cp) cp.style.display = 'block';
    this.renderClothingGallery();
    this.checkReadyForTryOn();
    this.persistGalleries();
    this.updateSelectedUI();

    // Fire-and-forget metadata generation using cheap Gemini model
    const id = Date.now().toString() + Math.random().toString(36).slice(2);
    const index = this.selectedClothingIndex;
    chrome.runtime.sendMessage({ action: 'generateClothingMeta', id, imageBase64: base64, mimeType }).catch(() => {});
    const onMeta = (message) => {
      if (message.action === 'clothingMetaReady' && message.id === id) {
        chrome.runtime.onMessage.removeListener(onMeta);
        if (message.meta && this.clothingImages[index]) {
          this.clothingImages[index].meta = message.meta;
          this.clothingImages[index].metaStatus = 'ready';
          this.persistGalleries();
          this.renderClothingGallery();
        }
        if (!message.meta && this.clothingImages[index]) {
          this.clothingImages[index].metaStatus = 'error';
          this.renderClothingGallery();
        }
      }
    };
    chrome.runtime.onMessage.addListener(onMeta);
  }

  renderUserGallery() {
    const gallery = document.getElementById('userGallery');
    if (!gallery) return;
    gallery.innerHTML = '';
    this.userImages.forEach((u, i) => {
      const div = document.createElement('div');
      div.className = 'thumb' + (i === this.selectedUserIndex ? ' selected' : '');
      const img = document.createElement('img');
      img.src = u.src;
      div.appendChild(img);
      const remove = document.createElement('button');
      remove.className = 'remove';
      remove.textContent = '×';
      remove.title = 'Remove';
      remove.addEventListener('click', (ev) => {
        ev.stopPropagation();
        // Remove item
        this.userImages.splice(i, 1);
        // Fix selection index after removal
        if (this.selectedUserIndex === i) {
          this.selectedUserIndex = this.userImages.length ? 0 : -1;
        } else if (this.selectedUserIndex > i) {
          this.selectedUserIndex -= 1;
        }
        // Update preview + data
        const previewImg = document.getElementById('userPhoto');
        const previewWrap = document.getElementById('userPhotoPreview');
        if (this.selectedUserIndex >= 0 && this.userImages[this.selectedUserIndex]) {
          const sel = this.userImages[this.selectedUserIndex];
          this.userImageData = sel.base64;
          this.userMimeType = sel.mimeType;
          if (previewImg) previewImg.src = sel.src;
          if (previewWrap) previewWrap.style.display = 'block';
        } else {
          this.userImageData = null;
          if (previewWrap) previewWrap.style.display = 'none';
        }
        this.renderUserGallery();
        this.checkReadyForTryOn();
        this.persistGalleries();
      });
      div.appendChild(remove);
      div.addEventListener('click', () => {
        this.selectedUserIndex = i;
        this.userImageData = u.base64;
        this.userMimeType = u.mimeType;
        const preview = document.getElementById('userPhoto');
        if (preview) preview.src = u.src;
        const up = document.getElementById('userPhotoPreview');
        if (up) up.style.display = 'block';
        this.renderUserGallery();
        this.checkReadyForTryOn();
        this.persistGalleries();
      });
      gallery.appendChild(div);
    });
  }

  renderClothingGallery() {
    const gallery = document.getElementById('clothingGallery');
    if (!gallery) return;
    gallery.innerHTML = '';
    this.clothingImages.forEach((c, i) => {
      const div = document.createElement('div');
      const multiClass = this.selectedClothingSet.has(i) ? ' multi-selected' : '';
      div.className = 'thumb' + (i === this.selectedClothingIndex ? ' selected' : '') + multiClass;
      const img = document.createElement('img');
      img.src = c.src;
      div.appendChild(img);
      // Small type tag if metadata exists
      if (c.meta && c.meta.itemType) {
        const tag = document.createElement('div');
        tag.className = 'tag';
        tag.textContent = c.meta.itemType;
        div.appendChild(tag);
      }
      // Pending metadata overlay
      if (c.metaStatus === 'pending') {
        const overlay = document.createElement('div');
        overlay.className = 'meta-loading';
        overlay.innerHTML = '<span>Tagging</span><span class="meta-dot"></span><span class="meta-dot"></span><span class="meta-dot"></span>';
        div.appendChild(overlay);
      } else if (c.metaStatus === 'error') {
        const overlay = document.createElement('div');
        overlay.className = 'meta-loading';
        overlay.textContent = 'Tagging failed';
        div.appendChild(overlay);
      }
      const remove = document.createElement('button');
      remove.className = 'remove';
      remove.textContent = '×';
      remove.title = 'Remove';
      remove.addEventListener('click', (ev) => {
        ev.stopPropagation();
        // Remove item
        this.clothingImages.splice(i, 1);
        // Fix selection index after removal
        if (this.selectedClothingIndex === i) {
          this.selectedClothingIndex = this.clothingImages.length ? 0 : -1;
        } else if (this.selectedClothingIndex > i) {
          this.selectedClothingIndex -= 1;
        }
        // Rebuild multi selected indices (and drop removed)
        const newSet = new Set();
        this.selectedClothingSet.forEach(idx => { if (idx !== i) newSet.add(idx > i ? idx - 1 : idx); });
        this.selectedClothingSet = new Set(newSet);
        // Update preview + data
        const previewImg = document.getElementById('clothingPhoto');
        const previewWrap = document.getElementById('clothingPreview');
        if (this.selectedClothingIndex >= 0 && this.clothingImages[this.selectedClothingIndex]) {
          const sel = this.clothingImages[this.selectedClothingIndex];
          this.clothingImageData = sel.base64;
          this.clothingMimeType = sel.mimeType;
          if (previewImg) previewImg.src = sel.src;
          if (previewWrap) previewWrap.style.display = 'block';
        } else {
          this.clothingImageData = null;
          if (previewWrap) previewWrap.style.display = 'none';
        }
        this.renderClothingGallery();
        this.updateSelectedUI();
        this.checkReadyForTryOn();
        this.persistGalleries();
      });
      div.appendChild(remove);
      const check = document.createElement('div');
      check.className = 'check';
      check.textContent = this.selectedClothingSet.has(i) ? '✓' : '+';
      check.title = 'Select for batch try-on';
      check.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (this.selectedClothingSet.has(i)) this.selectedClothingSet.delete(i); else this.selectedClothingSet.add(i);
        this.renderClothingGallery();
        this.updateSelectedUI();
        this.persistGalleries();
      });
      div.appendChild(check);
      div.addEventListener('click', () => {
        this.selectedClothingIndex = i;
        this.clothingImageData = c.base64;
        this.clothingMimeType = c.mimeType;
        const preview = document.getElementById('clothingPhoto');
        if (preview) preview.src = c.src;
        const cp = document.getElementById('clothingPreview');
        if (cp) cp.style.display = 'block';
        this.renderClothingGallery();
        this.checkReadyForTryOn();
        this.persistGalleries();
        this.updateSelectedUI();
      });
      gallery.appendChild(div);
    });
  }
  
  handleCameraError(error) {
    this.setLoadingState('captureBtn', false);
    
    if (error.includes('Permission denied') || error.includes('Permission dismissed') || error.includes('NotAllowedError')) {
      this.showDetailedPermissionError();
    } else if (error.includes('permission not granted')) {
      this.showPermissionSetupNeeded();
    } else {
      this.showError('Camera error: ' + error);
    }
  }

  showDetailedPermissionError() {
    const errorSection = document.getElementById('errorSection');
    const errorContent = document.querySelector('.error-content');
    
    errorContent.innerHTML = `
      <span class="error-icon">📷</span>
      <h3>Camera Permission Required</h3>
      <div class="error-message">
        <p><strong>Camera access was blocked.</strong> To enable it:</p>
        <div style="text-align: left; margin: 16px 0;">
          <h4>🔧 Quick Fix:</h4>
          <ol style="margin: 8px 0 16px 20px; line-height: 1.6;">
            <li>Look for the camera icon 🎥 in your address bar</li>
            <li>Click it and select <strong>"Always allow"</strong></li>
            <li>Click "Capture Photo" again</li>
          </ol>
          
          <h4>⚙️ Alternative Method:</h4>
          <ol style="margin: 8px 0 16px 20px; line-height: 1.6;">
            <li>Click the <strong>"Setup Camera Permission"</strong> button below</li>
            <li>This will open the camera setup page</li>
            <li>Follow the instructions there</li>
            <li>Return here and try again</li>
          </ol>
        </div>
      </div>
      <button id="openSetupBtn" class="retry-btn">Setup Camera Permission</button>
    `;
    
    document.getElementById('openSetupBtn').addEventListener('click', () => {
      chrome.runtime.openOptionsPage();
    });
    
    errorSection.style.display = 'block';
  }

  async startLiveCamera() {
    try {
      this.setLoadingState('captureBtn', true);
      console.log('Starting live camera...');
      
      // Check camera permission first
      if (!this.cameraPermissionGranted) {
        const hasPermission = await this.tryDirectCameraAccess();
        if (!hasPermission) {
          this.showPermissionSetupNeeded();
          this.setLoadingState('captureBtn', false);
          return;
        }
      }

      // Start live camera feed
      await this.initializeLiveCamera();
      
    } catch (error) {
      console.error('Live camera error:', error);
      this.handleCameraError('Failed to start camera: ' + error.message);
    }
  }

  async initializeLiveCamera() {
    try {
      // Get camera stream
      this.currentStream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 640 },
          height: { ideal: 480 },
          facingMode: "user"
        },
        audio: false
      });

      // Show live video feed
      const liveVideo = document.getElementById('liveVideo');
      liveVideo.srcObject = this.currentStream;
      
      // Update UI
      document.getElementById('captureBtn').style.display = 'none';
      document.getElementById('cameraFeed').style.display = 'block';
      this.hideError();

      console.log('Live camera started successfully');
      
    } catch (error) {
      console.error('Failed to initialize live camera:', error);
      this.handleCameraError('Camera initialization failed: ' + error.message);
      this.setLoadingState('captureBtn', false);
    }
  }

  takePictureFromLiveCamera() {
    try {
      if (!this.currentStream) {
        this.showError('No camera stream available');
        return;
      }

      const liveVideo = document.getElementById('liveVideo');
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');

      // Set canvas size to video dimensions
      canvas.width = liveVideo.videoWidth;
      canvas.height = liveVideo.videoHeight;

      // Draw current video frame to canvas
      ctx.drawImage(liveVideo, 0, 0, canvas.width, canvas.height);

      // Convert to base64
      const imageData = canvas.toDataURL('image/jpeg', 0.9);
      const base64Data = imageData.split(',')[1];

      // Store the image data
      this.addUserImage(base64Data, 'image/jpeg', imageData);
      
      // Update UI
      document.getElementById('cameraFeed').style.display = 'none';
      const up = document.getElementById('userPhotoPreview');
      if (up) up.style.display = 'block';

      console.log('Photo captured from live camera');

    } catch (error) {
      console.error('Failed to take picture:', error);
      this.showError('Failed to capture photo: ' + error.message);
    }
  }

  stopLiveCamera() {
    if (this.currentStream) {
      this.currentStream.getTracks().forEach(track => track.stop());
      this.currentStream = null;
    }

    // Reset UI
    document.getElementById('cameraFeed').style.display = 'none';
    document.getElementById('captureBtn').style.display = 'block';
    document.getElementById('captureBtn').disabled = false;
    
    const captureBtn = document.getElementById('captureBtn');
    captureBtn.querySelector('.btn-text').textContent = 'Start Camera';
    this.setLoadingState('captureBtn', false);

    console.log('Live camera stopped');
  }

  retakePhoto() {
    // Hide photo preview and show camera again
    document.getElementById('userPhotoPreview').style.display = 'none';
    this.userImageData = null;
    
    // Restart live camera
    this.startLiveCamera();
  }

  useCurrentPhoto() {
    if (!this.userImageData) {
      this.showError('No photo data available');
      return;
    }

    // Hide photo preview and show final UI
    document.getElementById('userPhotoPreview').style.display = 'none';
    document.getElementById('captureBtn').style.display = 'block';
    document.getElementById('captureBtn').disabled = false;
    
    const captureBtn = document.getElementById('captureBtn');
    captureBtn.querySelector('.btn-text').textContent = 'Photo Ready ✓';
    captureBtn.style.background = 'linear-gradient(135deg, #28a745 0%, #20c997 100%)';

    // Check if ready for try-on
    this.checkReadyForTryOn();
    
    console.log('Photo confirmed and ready for use');
  }

  async tryDirectCameraAccess() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: false
      });
      
      stream.getTracks().forEach(track => track.stop());
      this.cameraPermissionGranted = true;
      await chrome.storage.local.set({ cameraPermissionGranted: true });
      return true;
      
    } catch (error) {
      console.log('Direct camera access failed:', error);
      return false;
    }
  }

  async tryDirectCameraCapture() {
    try {
      console.log('Trying direct camera capture in popup...');
      
      // Get camera stream
      this.currentStream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1280, max: 1920 },
          height: { ideal: 720, max: 1080 },
          facingMode: "user"
        },
        audio: false
      });
      
      // Create video element
      const video = document.createElement('video');
      video.srcObject = this.currentStream;
      video.autoplay = true;
      video.muted = true;
      video.style.display = 'none';
      document.body.appendChild(video);
      
      // Wait for video to be ready
      await new Promise((resolve) => {
        video.addEventListener('loadedmetadata', resolve);
      });
      
      // Give camera a moment to adjust
      await new Promise(resolve => setTimeout(resolve, 1000));
      
      // Create canvas and capture frame
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      
      // Draw current video frame
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      
      // Convert to base64
      const imageData = canvas.toDataURL('image/jpeg', 0.9);
      const base64Data = imageData.split(',')[1];
      
      // Clean up
      this.currentStream.getTracks().forEach(track => track.stop());
      this.currentStream = null;
      document.body.removeChild(video);
      
      // Handle the captured photo
      this.handlePhotoCaptured(base64Data, canvas.width, canvas.height);
      
      console.log('Direct camera capture successful!');
      
    } catch (error) {
      console.error('Direct camera capture failed:', error);
      this.handleCameraError('Direct capture failed: ' + error.message);
    }
  }

  handlePhotoCaptured(imageData, width, height) {
    this.addUserImage(imageData, 'image/jpeg');
    const cb = document.getElementById('captureBtn');
    if (cb) cb.style.display = 'none';
    this.setLoadingState('captureBtn', false);
    this.checkReadyForTryOn();
    console.log('Photo captured and added');
  }

  resetUserPhoto() {
    this.userImageData = null;
    
    // Stop any active camera stream
    this.stopLiveCamera();
    
    // Reset UI elements
    document.getElementById('userPhotoPreview').style.display = 'none';
    document.getElementById('cameraFeed').style.display = 'none';
    document.getElementById('captureBtn').style.display = 'block';
    document.getElementById('tryOnBtn').style.display = 'none';
    
    // Reset button appearance
    const captureBtn = document.getElementById('captureBtn');
    captureBtn.querySelector('.btn-text').textContent = 'Start Camera';
    captureBtn.style.background = 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)';
    captureBtn.disabled = false;
  }

  handleClothingUpload(event) {
    const files = Array.from(event.target.files || []);
    if (files.length === 0) return;
    for (const file of files) {
      if (!file.type.startsWith('image/')) {
        this.showError('Please upload a valid image file.');
        continue;
      }
      if (file.size > 10 * 1024 * 1024) {
        this.showError('Image file is too large. Please choose a file under 10MB.');
        continue;
      }
      const reader = new FileReader();
      reader.onload = (e) => {
        const base64 = e.target.result.split(',')[1];
        const mimeType = file.type || 'image/jpeg';
        this.addClothingImage(base64, mimeType, e.target.result);
        this.clothingType = this.detectClothingType(file.name) || 'clothing item';
        console.log('Clothing added:', this.clothingType);
      };
      reader.onerror = () => this.showError('Failed to read the uploaded file.');
      reader.readAsDataURL(file);
    }
  }

  detectClothingType(filename) {
    const name = filename.toLowerCase();
    
    if (name.includes('shirt') || name.includes('tshirt') || name.includes('t-shirt')) {
      return 'shirt';
    }
    if (name.includes('dress')) {
      return 'dress';
    }
    if (name.includes('jacket') || name.includes('coat')) {
      return 'jacket';
    }
    if (name.includes('pants') || name.includes('jeans') || name.includes('trousers')) {
      return 'pants';
    }
    if (name.includes('sweater') || name.includes('pullover')) {
      return 'sweater';
    }
    if (name.includes('skirt')) {
      return 'skirt';
    }
    if (name.includes('top') || name.includes('blouse')) {
      return 'top';
    }
    
    return 'clothing item';
  }

  checkReadyForTryOn() {
    const tryOnBtn = document.getElementById('tryOnBtn');
    const selCount = this.selectedClothingSet ? this.selectedClothingSet.size : 0;

    // Show Try On if user has a photo and either a focused item or selected items
    if (this.userImageData && (this.clothingImageData || selCount > 0) && !this.isProcessing) {
      tryOnBtn.style.display = 'block';
    } else {
      tryOnBtn.style.display = 'none';
    }

    // Also update its label here for safety
    const labelEl = tryOnBtn ? tryOnBtn.querySelector('.btn-text') : null;
    if (labelEl) {
      if (selCount > 0) {
        const names = Array.from(this.selectedClothingSet)
          .map(i => this.clothingImages[i])
          .filter(Boolean)
          .map(c => (c.meta && c.meta.itemType) ? c.meta.itemType : 'item');
        const preview = names.slice(0, 3).join(', ');
        const more = names.length > 3 ? ` +${names.length - 3}` : '';
        labelEl.textContent = `Try On (${preview}${more})`;
      } else if (this.selectedClothingIndex >= 0 && this.clothingImages[this.selectedClothingIndex]) {
        const c = this.clothingImages[this.selectedClothingIndex];
        const n = (c.meta && c.meta.itemType) ? c.meta.itemType : '';
        labelEl.textContent = n ? `Try On (${n})` : 'Try On';
      } else {
        labelEl.textContent = 'Try On';
      }
    }
  }

  async performTryOn() {
    if (!this.userImageData || this.isProcessing) return;

    // If multiple items are selected, run the combined flow
    const sel = Array.from(this.selectedClothingSet || []);
    if (sel.length >= 2) {
      await this.performCombinedTryOn();
      return;
    }

    // If exactly one item is selected via plus, use it for single try-on
    if (sel.length === 1) {
      const i = sel[0];
      if (this.clothingImages[i]) {
        this.selectedClothingIndex = i;
        this.clothingImageData = this.clothingImages[i].base64;
        this.clothingMimeType = this.clothingImages[i].mimeType;
        this.clothingType = (this.clothingImages[i].meta && this.clothingImages[i].meta.itemType) || this.clothingType || 'clothing item';
      }
    }

    if (!this.clothingImageData) return; // nothing selected yet

    this.isProcessing = true;
    this.showProcessing();

    try {
      console.log('Starting virtual try-on process...');

      const meta = (this.selectedClothingIndex >= 0 && this.clothingImages[this.selectedClothingIndex]) ? this.clothingImages[this.selectedClothingIndex].meta : undefined;
      chrome.runtime.sendMessage({
        action: 'processTryOn',
        userImage: this.userImageData,
        userMimeType: this.userMimeType || 'image/jpeg',
        clothingImage: this.clothingImageData,
        clothingImages: meta ? [{ data: this.clothingImageData, mimeType: this.clothingMimeType || 'image/jpeg', meta }] : undefined,
        clothingMimeType: this.clothingMimeType || 'image/jpeg',
        clothingType: this.clothingType
      });

    } catch (error) {
      console.error('Try-on error:', error);
      this.handleTryOnComplete({ success: false, error: error.message });
    }
  }

  // Combine all selected clothing items into one AI request
  async performCombinedTryOn() {
    if (!this.userImageData || this.isProcessing) return;
    const indices = Array.from(this.selectedClothingSet || []);
    if (indices.length < 2) return; // needs at least two to combine

    this.isProcessing = true;
    this.showProcessing();
    const grid = document.getElementById('resultGrid');
    const single = document.getElementById('resultContainer');
    if (grid) grid.style.display = 'none';
    if (single) single.style.display = 'block';
    try {
      const clothingImages = indices.map((i) => ({ data: this.clothingImages[i].base64, mimeType: this.clothingImages[i].mimeType, meta: this.clothingImages[i].meta }));
      chrome.runtime.sendMessage({
        action: 'processTryOn',
        userImage: this.userImageData,
        userMimeType: this.userMimeType || 'image/jpeg',
        clothingImages,
        clothingType: 'multiple items'
      });
    } catch (error) {
      console.error('Combined try-on error:', error);
      this.handleTryOnComplete({ success: false, error: error.message });
    }
  }

  handleTryOnComplete(result) {
    this.isProcessing = false;
    this.hideProcessing();
    
    if (result.success && result.resultImage) {
      this.showResult(result.resultImage, result.mimeType || 'image/jpeg', result.isDemo);
    } else {
      const errorMsg = result.error || 'Virtual try-on failed. Please try again.';
      this.showError(errorMsg);
      this.checkReadyForTryOn(); // Re-enable try-on button
    }
  }

  showProcessing() {
    document.getElementById('processingSection').style.display = 'block';
    document.getElementById('tryOnBtn').style.display = 'none';
    this.hideError();
  }

  hideProcessing() {
    document.getElementById('processingSection').style.display = 'none';
  }

  showResult(imageData, mimeType, isDemo = false) {
    const resultImage = document.getElementById('resultImage');
    resultImage.src = `data:${mimeType};base64,${imageData}`;
    resultImage.onload = () => {
      const container = document.getElementById('resultContainer') || document.querySelector('.result-image-container');
      if (!container) return;
      const w = container.clientWidth;
      const ratio = resultImage.naturalHeight / resultImage.naturalWidth || 1;
      container.style.height = Math.round(w * ratio) + 'px';
    };
    
    document.getElementById('resultSection').style.display = 'block';
    const grid = document.getElementById('resultGrid');
    if (grid) grid.style.display = 'none';
    const single = document.getElementById('resultContainer');
    if (single) single.style.display = 'block';

    // Prepare compare slider with current user image
    const compareWrapper = document.getElementById('compareWrapper');
    const baBefore = document.getElementById('baBefore');
    const baAfter = document.getElementById('baAfter');
    const baAfterWrap = document.getElementById('baAfterWrap');
    const baSlider = document.getElementById('baSlider');
    const baContainer = document.getElementById('baContainer');
    if (baBefore && baAfter && baAfterWrap && baSlider && baContainer) {
      baBefore.src = `data:${this.userMimeType || 'image/jpeg'};base64,${this.userImageData}`;
      baAfter.src = `data:${mimeType};base64,${imageData}`;
      baAfterWrap.style.width = '50%';
      baSlider.value = 50;
      baSlider.oninput = (e) => {
        baAfterWrap.style.width = `${e.target.value}%`;
      };
      // Resize compare area to match result aspect ratio
      const adjustCompare = () => {
        const w = baContainer.clientWidth;
        const nw = baAfter.naturalWidth || resultImage.naturalWidth;
        const nh = baAfter.naturalHeight || resultImage.naturalHeight;
        if (nw && nh) {
          const ratio = nh / nw;
          baContainer.style.height = Math.round(w * ratio) + 'px';
        }
      };
      if (baAfter.complete) adjustCompare(); else baAfter.onload = adjustCompare;
      // Show compare by default
      compareWrapper.style.display = 'block';
      if (single) single.style.display = 'none';
    }
    
    // Hide other sections
    document.getElementById('photoSection').style.display = 'none';
    document.getElementById('clothingSection').style.display = 'none';
    
    // Show demo notice if this is a demo result
    if (isDemo) {
      this.showDemoNotice();
    }
    
    console.log('Virtual try-on result displayed', isDemo ? '(demo)' : '');
  }

  toggleCompare() {
    const el = document.getElementById('compareWrapper');
    const single = document.getElementById('resultContainer');
    if (!el) return;
    const show = (el.style.display === 'none' || !el.style.display);
    el.style.display = show ? 'block' : 'none';
    if (single) single.style.display = show ? 'none' : 'block';
  }

  toggleCatalog() {
    const content = document.getElementById('catalogContent');
    const btn = document.getElementById('toggleCatalogBtn');
    if (!content || !btn) return;
    const show = (content.style.display === 'none' || !content.style.display);
    content.style.display = show ? 'block' : 'none';
    btn.textContent = show ? 'Hide Catalog' : 'Show Catalog';
    if (show) this.renderCatalog();
  }

  renderCatalog() {
    const ug = document.getElementById('catalogUserGallery');
    const cg = document.getElementById('catalogClothingGallery');
    if (ug) {
      ug.innerHTML = '';
      this.userImages.forEach((u, i) => {
        const d = document.createElement('div');
        d.className = 'thumb';
        const img = document.createElement('img');
        img.src = u.src;
        d.appendChild(img);
        ug.appendChild(d);
      });
    }
    if (cg) {
      cg.innerHTML = '';
      this.clothingImages.forEach((c, i) => {
        const d = document.createElement('div');
        d.className = 'thumb';
        const img = document.createElement('img');
        img.src = c.src;
        d.appendChild(img);
        if (c.meta && c.meta.itemType) {
          const tag = document.createElement('div');
          tag.className = 'tag';
          tag.textContent = c.meta.itemType;
          d.appendChild(tag);
        }
        cg.appendChild(d);
      });
    }
  }

  // -------------- Sites management --------------
  async openSitesModal() {
    const modal = document.getElementById('sitesModal');
    if (!modal) return;
    modal.style.display = 'flex';
    const store = await chrome.storage.local.get(['siteMode','siteAllow','siteBlock']);
    const mode = store.siteMode || 'allowlist';
    const allow = Array.isArray(store.siteAllow) ? store.siteAllow : [];
    const block = Array.isArray(store.siteBlock) ? store.siteBlock : [];
    // Mode radios
    const radios = document.querySelectorAll('input[name="siteMode"]');
    radios.forEach(r => r.checked = (r.value === mode));
    // Render chips
    this.renderSitesList('allowList', allow, 'allow');
    this.renderSitesList('blockList', block, 'block');
    // Wire add buttons
    document.getElementById('allowAddBtn').onclick = () => this.addSiteFromInput('allowInput','allowList','allow');
    document.getElementById('blockAddBtn').onclick = () => this.addSiteFromInput('blockInput','blockList','block');
    document.getElementById('saveSitesBtn').onclick = () => this.saveSitesModal();
  }

  closeSitesModal() {
    const modal = document.getElementById('sitesModal');
    if (modal) modal.style.display = 'none';
  }

  renderSitesList(containerId, domains, type) {
    const c = document.getElementById(containerId);
    if (!c) return;
    c.innerHTML = '';
    domains.forEach((d, idx) => {
      const chip = document.createElement('div');
      chip.className = 'chip';
      chip.textContent = d;
      const btn = document.createElement('button');
      btn.className = 'remove';
      btn.textContent = '×';
      btn.onclick = async (e) => {
        e.stopPropagation();
        const store = await chrome.storage.local.get(['siteAllow','siteBlock']);
        const key = type === 'allow' ? 'siteAllow' : 'siteBlock';
        const list = (store[key] || []).filter((x) => x !== d);
        await chrome.storage.local.set({ [key]: list });
        this.renderSitesList(containerId, list, type);
      };
      chip.appendChild(btn);
      c.appendChild(chip);
    });
  }

  normalizeDomain(val) {
    try { const u = new URL(val.includes('://') ? val : `https://${val}`); return u.hostname.replace(/^www\./,''); } catch { return val.trim().replace(/^www\./,''); }
  }

  async addSiteFromInput(inputId, listContainer, type) {
    const inp = document.getElementById(inputId);
    if (!inp || !inp.value) return;
    const domain = this.normalizeDomain(inp.value);
    const key = type === 'allow' ? 'siteAllow' : 'siteBlock';
    const store = await chrome.storage.local.get([key]);
    const list = Array.isArray(store[key]) ? store[key] : [];
    if (!list.includes(domain)) list.push(domain);
    await chrome.storage.local.set({ [key]: list });
    this.renderSitesList(listContainer, list, type);
    inp.value = '';
  }

  async saveSitesModal() {
    const mode = [...document.querySelectorAll('input[name="siteMode"]')].find(r => r.checked)?.value || 'allowlist';
    const store = await chrome.storage.local.get(['siteAllow','siteBlock']);
    await chrome.storage.local.set({ siteMode: mode, siteAllow: store.siteAllow || [], siteBlock: store.siteBlock || [] });
    this.closeSitesModal();
  }

  showDemoNotice() {
    const resultSection = document.getElementById('resultSection');
    
    // Check if demo notice already exists
    if (document.getElementById('demoNotice')) return;
    
    const demoNotice = document.createElement('div');
    demoNotice.id = 'demoNotice';
    demoNotice.innerHTML = `
      <div style="background: #fff3cd; border: 2px solid #ffeaa7; border-radius: 12px; padding: 16px; margin: 16px 0; color: #856404; text-align: center;">
        <strong>🎭 Demo Preview</strong><br>
        <p style="margin: 8px 0; font-size: 14px;">This is a demonstration overlay. For realistic virtual try-on results, integrate with specialized AI models like:</p>
        <ul style="text-align: left; font-size: 12px; margin: 8px 0;">
          <li><strong>FASHN API</strong> - Professional virtual try-on ($0.10/image)</li>
          <li><strong>Replicate IDM-VTON</strong> - Open source solution</li>
          <li><strong>Runway ML</strong> - Creative AI platform</li>
        </ul>
      </div>
    `;
    
    // Insert before result actions
    const resultActions = document.querySelector('.result-actions');
    resultSection.insertBefore(demoNotice, resultActions);
  }

  async saveResult() {
    try {
      const resultImage = document.getElementById('resultImage');
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      
      const img = new Image();
      img.onload = () => {
        canvas.width = img.width;
        canvas.height = img.height;
        ctx.drawImage(img, 0, 0);
        
        canvas.toBlob((blob) => {
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `clo-virtual-tryion-${Date.now()}.jpg`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
        }, 'image/jpeg', 0.9);
      };
      
      img.src = resultImage.src;
      
    } catch (error) {
      console.error('Save error:', error);
      this.showError('Failed to save image.');
    }
  }

  resetForNewTryOn() {
    // Reset all data
    this.userImageData = null;
    this.clothingImageData = null;
    this.clothingType = 'clothing item';
    this.isProcessing = false;
    
    // Stop any active camera
    this.stopLiveCamera();
    
    // Reset UI
    document.getElementById('resultSection').style.display = 'none';
    document.getElementById('photoSection').style.display = 'block';
    document.getElementById('clothingSection').style.display = 'block';
    
    this.resetUserPhoto();
    document.getElementById('clothingPreview').style.display = 'none';
    const cu = document.getElementById('clothingUpload');
    if (cu) cu.value = '';
    const cg = document.getElementById('clothingGallery');
    if (cg) cg.innerHTML = '';
    const ug = document.getElementById('userGallery');
    if (ug) ug.innerHTML = '';
    
    this.hideError();
    
    console.log('Reset for new try-on');
  }

  showError(message) {
    document.getElementById('errorMessage').textContent = message;
    document.getElementById('errorSection').style.display = 'block';
    this.hideProcessing();
    console.error('Error:', message);
  }

  hideError() {
    document.getElementById('errorSection').style.display = 'none';
  }

  setLoadingState(buttonId, isLoading) {
    const button = document.getElementById(buttonId);
    if (isLoading) {
      button.classList.add('loading');
      button.disabled = true;
    } else {
      button.classList.remove('loading');
      button.disabled = false;
    }
  }
}

// Initialize the extension when the DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
  console.log('clo popup loaded');
  window.cloExtension = new CloExtension();
});

// Cleanup when popup is closed
window.addEventListener('beforeunload', () => {
  if (window.cloExtension && window.cloExtension.currentStream) {
    window.cloExtension.currentStream.getTracks().forEach(track => track.stop());
  }
});

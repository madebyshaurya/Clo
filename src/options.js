// Options page for camera permission setup
class CameraSetup {
  constructor() {
    this.permissionStatus = 'prompt';
    this.currentStream = null;
    
    this.initializeElements();
    this.setupEventListeners();
    this.checkPermissionStatus();
  }

  initializeElements() {
    this.statusEl = document.getElementById('permissionStatus');
    this.requestBtn = document.getElementById('requestPermissionBtn');
    this.testBtn = document.getElementById('testCameraBtn');
    this.videoPreview = document.getElementById('videoPreview');
    this.testResult = document.getElementById('testResult');
    this.successMessage = document.getElementById('successMessage');
  }

  setupEventListeners() {
    this.requestBtn.addEventListener('click', () => {
      this.requestCameraPermission();
    });

    this.testBtn.addEventListener('click', () => {
      this.testCamera();
    });

    // Handle page unload
    window.addEventListener('beforeunload', () => {
      this.stopCamera();
    });
  }

  async checkPermissionStatus() {
    try {
      // Check permission using the Permissions API
      const permission = await navigator.permissions.query({ name: 'camera' });
      this.updatePermissionStatus(permission.state);
      
      // Listen for permission changes
      permission.addEventListener('change', () => {
        this.updatePermissionStatus(permission.state);
      });
      
    } catch (error) {
      console.log('Permissions API not supported, checking via getUserMedia');
      // Fallback: Try to access camera to check permission
      this.checkViaGetUserMedia();
    }
  }

  async checkViaGetUserMedia() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ 
        video: true, 
        audio: false 
      });
      
      // If we got here, permission is granted
      stream.getTracks().forEach(track => track.stop());
      this.updatePermissionStatus('granted');
      
    } catch (error) {
      if (error.name === 'NotAllowedError') {
        this.updatePermissionStatus('denied');
      } else {
        this.updatePermissionStatus('prompt');
      }
    }
  }

  updatePermissionStatus(status) {
    this.permissionStatus = status;
    
    // Remove all status classes
    this.statusEl.classList.remove('permission-granted', 'permission-denied', 'permission-prompt');
    
    switch (status) {
      case 'granted':
        this.statusEl.classList.add('permission-granted');
        this.statusEl.innerHTML = '<span>✅</span><span>Camera permission granted! You can now use clo.</span>';
        this.requestBtn.textContent = 'Permission Granted';
        this.requestBtn.disabled = true;
        this.testBtn.disabled = false;
        this.showSuccessMessage();
        break;
        
      case 'denied':
        this.statusEl.classList.add('permission-denied');
        this.statusEl.innerHTML = '<span>❌</span><span>Camera permission denied. Please enable in browser settings.</span>';
        this.requestBtn.textContent = 'Permission Denied - Check Browser Settings';
        this.requestBtn.disabled = true;
        this.testBtn.disabled = true;
        this.showManualInstructions();
        break;
        
      case 'prompt':
      default:
        this.statusEl.classList.add('permission-prompt');
        this.statusEl.innerHTML = '<span>⏳</span><span>Camera permission required. Click the button below to grant access.</span>';
        this.requestBtn.textContent = 'Grant Camera Permission';
        this.requestBtn.disabled = false;
        this.testBtn.disabled = true;
        break;
    }
  }

  async requestCameraPermission() {
    this.requestBtn.disabled = true;
    this.requestBtn.textContent = 'Requesting Permission...';
    
    try {
      console.log('Requesting camera permission...');
      
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          facingMode: "user"
        },
        audio: false
      });
      
      console.log('Camera permission granted!');
      
      // Stop the stream immediately - we just needed permission
      stream.getTracks().forEach(track => track.stop());
      
      // Update status
      this.updatePermissionStatus('granted');
      
      // Store permission status in extension storage
      await chrome.storage.local.set({ cameraPermissionGranted: true });
      
    } catch (error) {
      console.error('Camera permission request failed:', error);
      
      if (error.name === 'NotAllowedError') {
        this.updatePermissionStatus('denied');
      } else {
        // Other error - show user-friendly message
        this.statusEl.classList.add('permission-denied');
        this.statusEl.innerHTML = `<span>⚠️</span><span>Error: ${error.message}</span>`;
        this.requestBtn.textContent = 'Try Again';
        this.requestBtn.disabled = false;
      }
    }
  }

  async testCamera() {
    this.testBtn.disabled = true;
    this.testBtn.textContent = 'Starting Camera...';
    
    try {
      // Stop any existing stream
      this.stopCamera();
      
      // Get camera stream
      this.currentStream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 640 },
          height: { ideal: 480 },
          facingMode: "user"
        },
        audio: false
      });
      
      // Show video preview
      this.videoPreview.srcObject = this.currentStream;
      this.videoPreview.classList.remove('hidden');
      
      // Show success message
      this.testResult.classList.remove('hidden');
      this.testResult.innerHTML = `
        <div class="permission-status permission-granted">
          <span>✅</span>
          <span>Camera test successful! You can now use clo extension.</span>
        </div>
      `;
      
      this.testBtn.textContent = 'Stop Camera';
      this.testBtn.disabled = false;
      
      // Change button to stop function
      this.testBtn.onclick = () => {
        this.stopCamera();
        this.testBtn.textContent = 'Test Camera';
        this.testBtn.onclick = () => this.testCamera();
      };
      
    } catch (error) {
      console.error('Camera test failed:', error);
      
      this.testResult.classList.remove('hidden');
      this.testResult.innerHTML = `
        <div class="permission-status permission-denied">
          <span>❌</span>
          <span>Camera test failed: ${error.message}</span>
        </div>
      `;
      
      this.testBtn.textContent = 'Test Camera';
      this.testBtn.disabled = false;
    }
  }

  stopCamera() {
    if (this.currentStream) {
      this.currentStream.getTracks().forEach(track => track.stop());
      this.currentStream = null;
      this.videoPreview.classList.add('hidden');
      this.videoPreview.srcObject = null;
    }
  }

  showSuccessMessage() {
    setTimeout(() => {
      this.successMessage.classList.remove('hidden');
    }, 1000);
  }

  showManualInstructions() {
    const instructions = document.createElement('div');
    instructions.className = 'instructions';
    instructions.innerHTML = `
      <h3>Manual Permission Setup Required</h3>
      <p>Camera permission was blocked. To enable it manually:</p>
      <ol>
        <li>Look for the camera icon 🎥 in your address bar</li>
        <li>Click it and select "Always allow"</li>
        <li>Refresh this page</li>
        <li><strong>Alternative:</strong> Go to Chrome Settings → Privacy and Security → Site Settings → Camera → Allow this site</li>
      </ol>
    `;
    
    this.statusEl.after(instructions);
  }

}

// Initialize when DOM is loaded
document.addEventListener('DOMContentLoaded', async () => {
  console.log('Setup page loaded');
  new CameraSetup();
  // API Key UI wiring
  const keyInput = document.getElementById('apiKeyInput');
  const saveBtn = document.getElementById('saveApiKeyBtn');
  const clearBtn = document.getElementById('clearApiKeyBtn');
  const statusEl = document.getElementById('apiKeyStatus');

  async function refreshStatus() {
    try {
      const { geminiApiKey } = await chrome.storage.local.get(['geminiApiKey']);
      if (geminiApiKey && geminiApiKey.trim()) {
        const masked = geminiApiKey.length > 8
          ? `${'•'.repeat(geminiApiKey.length - 4)}${geminiApiKey.slice(-4)}`
          : '•••• saved';
        statusEl.textContent = `Saved: ${masked}`;
      } else {
        statusEl.textContent = 'No key saved';
      }
    } catch (e) {
      statusEl.textContent = 'Unable to read key';
    }
  }

  if (saveBtn) {
    saveBtn.addEventListener('click', async () => {
      const v = (keyInput?.value || '').trim();
      if (!v) return;
      await chrome.storage.local.set({ geminiApiKey: v });
      keyInput.value = '';
      await refreshStatus();
    });
  }

  if (clearBtn) {
    clearBtn.addEventListener('click', async () => {
      await chrome.storage.local.remove(['geminiApiKey']);
      await refreshStatus();
    });
  }

  await refreshStatus();
});

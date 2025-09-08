// Offscreen document for camera access (moved to src/)
let currentStream = null;

// Connect to background script
let port = chrome.runtime.connect({ name: 'offscreen' });

port.onDisconnect.addListener(() => {
  console.log('Port disconnected, attempting reconnect...');
  // Attempt to reconnect
  try {
    port = chrome.runtime.connect({ name: 'offscreen' });
  } catch (error) {
    console.log('Failed to reconnect:', error);
  }
});

// Handle messages from background script
chrome.runtime.onMessage.addListener(async (message, sender, sendResponse) => {
  console.log('Offscreen received message:', message.action);
  
  if (message.action === 'startCamera') {
    try {
      await capturePhotoFromCamera();
    } catch (error) {
      console.error('Camera capture error:', error);
      port.postMessage({
        action: 'cameraError',
        error: 'Camera access failed: ' + error.message
      });
    }
  } else if (message.action === 'createAITryOn') {
    try {
      const result = await createAIGuidedTryOn(
        message.userImageBase64,
        message.clothingImageBase64,
        message.clothingType,
        message.aiGuidance,
        message.aiEnhanced,
        message.userMimeType || 'image/jpeg',
        message.clothingMimeType || 'image/jpeg'
      );
      
      chrome.runtime.sendMessage({
        action: 'aiTryOnComplete',
        messageId: message.messageId,
        resultImage: result
      });
    } catch (error) {
      console.error('AI try-on error:', error);
      chrome.runtime.sendMessage({
        action: 'aiTryOnComplete',
        messageId: message.messageId,
        error: error.message
      });
    }
  }
});

async function capturePhotoFromCamera() {
  try {
    // Stop any existing stream
    if (currentStream) {
      currentStream.getTracks().forEach(track => track.stop());
    }
    
    // Get camera stream
    currentStream = await navigator.mediaDevices.getUserMedia({
      video: {
        width: { ideal: 1280, max: 1920 },
        height: { ideal: 720, max: 1080 },
        facingMode: "user"
      },
      audio: false
    });
    
    // Create video element
    const video = document.createElement('video');
    video.srcObject = currentStream;
    video.autoplay = true;
    video.muted = true;
    
    // Wait for video to be ready
    await new Promise((resolve) => {
      video.addEventListener('loadedmetadata', resolve);
    });
    
    // Give a moment for the camera to adjust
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
    
    // Stop camera stream
    currentStream.getTracks().forEach(track => track.stop());
    currentStream = null;
    
    // Send photo to background script
    port.postMessage({
      action: 'photoCapture',
      imageData: base64Data,
      width: canvas.width,
      height: canvas.height
    });
    
    console.log('Photo captured successfully');
    
  } catch (error) {
    console.error('Camera capture error:', error);
    
    // Stop any stream on error
    if (currentStream) {
      currentStream.getTracks().forEach(track => track.stop());
      currentStream = null;
    }
    
    port.postMessage({
      action: 'cameraError',
      error: 'Camera capture failed: ' + error.message
    });
  }
}

// Create AI-guided virtual try-on result
async function createAIGuidedTryOn(
  userImageBase64,
  clothingInput,
  clothingType,
  aiGuidance,
  aiEnhanced = false,
  userMimeType = 'image/jpeg',
  clothingMimeType = 'image/jpeg'
) {
  return new Promise((resolve, reject) => {
    try {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      
      const userImg = new Image();
      const clothingList = Array.isArray(clothingInput)
        ? clothingInput
        : [{ mimeType: clothingMimeType || 'image/jpeg', data: clothingInput }];
      const clothingImgs = clothingList.map(() => new Image());
      
      let imagesLoaded = 0;
      
      const onImageLoad = () => {
        imagesLoaded++;
        if (imagesLoaded === 1 + clothingImgs.length) {
          // Set canvas size
          canvas.width = userImg.width;
          canvas.height = userImg.height;
          
          // Draw user image
          ctx.drawImage(userImg, 0, 0);
          
          // Draw each clothing image with layered blending (demo only)
          clothingImgs.forEach((clothingImg, idx) => {
            let clothingX, clothingY, clothingWidth, clothingHeight;
            const baseW = userImg.width * (clothingType.includes('multiple') ? 0.45 : 0.55);
            clothingWidth = baseW;
            clothingHeight = (clothingImg.height / clothingImg.width) * clothingWidth;
            clothingX = (userImg.width - clothingWidth) / 2;
            clothingY = userImg.height * (0.15 + 0.1 * (idx % 3));

            ctx.globalCompositeOperation = 'multiply';
            ctx.globalAlpha = 0.6;
            ctx.drawImage(clothingImg, clothingX, clothingY, clothingWidth, clothingHeight);

            ctx.globalCompositeOperation = 'screen';
            ctx.globalAlpha = 0.25;
            ctx.drawImage(clothingImg, clothingX, clothingY, clothingWidth, clothingHeight);

            ctx.globalCompositeOperation = 'source-over';
            ctx.globalAlpha = 0.35;
            ctx.drawImage(clothingImg, clothingX, clothingY, clothingWidth, clothingHeight);
          });
          
          // Add AI enhancement badge only if Gemini succeeded
          ctx.textAlign = 'center';
          if (aiEnhanced) {
            ctx.globalAlpha = 0.9;
            ctx.fillStyle = 'rgba(33, 150, 243, 0.9)';
            ctx.font = 'bold 24px Arial';
            ctx.fillText('🤖 AI ENHANCED', canvas.width / 2, 40);
            ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
            ctx.font = '14px Arial';
            ctx.fillText('Gemini 2.5 Flash Image Analysis', canvas.width / 2, canvas.height - 20);
          } else {
            ctx.globalAlpha = 0.9;
            ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
            ctx.font = 'bold 20px Arial';
            ctx.fillText('Demo Preview (no AI)', canvas.width / 2, 40);
          }
          
          // Convert to base64
          const resultBase64 = canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
          resolve(resultBase64);
        }
      };
      
      userImg.onload = onImageLoad;
      clothingImgs.forEach((ci) => (ci.onload = onImageLoad));
      
      userImg.onerror = () => reject(new Error('Failed to load user image'));
      clothingImgs.forEach((ci) => (ci.onerror = () => reject(new Error('Failed to load clothing image'))));
      
      userImg.src = `data:${userMimeType};base64,${userImageBase64}`;
      clothingImgs.forEach((ci, idx) => {
        const item = clothingList[idx];
        ci.src = `data:${item.mimeType || 'image/jpeg'};base64,${item.data}`;
      });
      
    } catch (error) {
      reject(error);
    }
  });
}

// Cleanup when unloading
window.addEventListener('beforeunload', () => {
  if (currentStream) {
    currentStream.getTracks().forEach(track => track.stop());
  }
});

console.log('clo offscreen script loaded');

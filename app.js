// Global state management
let compressionSettings = {
    qualityMode: 'auto',
    quality: 80,
    outputFormat: 'original',
    maxFileSize: 50 * 1024 * 1024
};

let processedImages = [];
let uploadedFiles = [];
let fileIdMap = new Map();
let isFilePickerOpen = false;

// Debounce mechanism to prevent multiple rapid status updates
let statusUpdateTimeouts = new Map();
const STATUS_UPDATE_DELAY = 100; // 100ms delay between status updates

// Batch processing queue system
let compressionQueue = [];
let isProcessingQueue = false;
let currentProcessingIndex = -1;

// Load saved state from localStorage
const loadSavedState = () => {
    try {
        const savedSettings = localStorage.getItem('imageOptimizerSettings');
        if (savedSettings) {
            const parsed = JSON.JSON.parse(savedSettings);
            compressionSettings = { ...compressionSettings, ...parsed };
        }
    } catch (error) {
        console.log('No saved settings found, using defaults');
    }
};

// Save current state to localStorage
const saveCurrentState = () => {
    try {
        localStorage.setItem('imageOptimizerSettings', JSON.stringify(compressionSettings));
    } catch (error) {
        console.log('Could not save settings to localStorage');
    }
};

// Cloud storage API keys
import { GOOGLE_API_KEY, DROPBOX_ACCESS_TOKEN } from './config.js';

// Utility functions
const formatFileSize = (bytes) => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
};

const calculateReduction = (originalSize, compressedSize) => {
    if (originalSize === 0) return 0;
    const reduction = ((originalSize - compressedSize) / originalSize) * 100;
    return Math.round(reduction);
};

const generateId = () => {
    return Math.random().toString(36).substr(2, 9);
};

const validateFile = (file) => {
    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];

    if (!allowedTypes.includes(file.type)) {
        return { valid: false, error: `Unsupported file type: ${file.type}. Only JPG, PNG, and WebP are supported.` };
    }

    if (file.size > compressionSettings.maxFileSize) {
        return { valid: false, error: `File size (${formatFileSize(file.size)}) exceeds the limit of ${formatFileSize(compressionSettings.maxFileSize)}.` };
    }

    return { valid: true };
};

const createImagePreview = (file) => {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('Failed to create preview'));
        reader.readAsDataURL(file);
    });
};

const compressImage = async (file, options) => {
    try {
        // Format-specific compression settings for optimal results
        const fileType = file.type.toLowerCase();
        const isJPEG = fileType.includes('jpeg') || fileType.includes('jpg');
        const isPNG = fileType.includes('png');
        const isWebP = fileType.includes('webp');

        // Calculate optimal compression settings based on format and file size
        let maxSizeMB, maxWidthOrHeight, quality, maxIteration;

        if (isJPEG) {
            // JPEG: Good compression, can handle quality reduction well
            maxSizeMB = Math.max(0.1, file.size / (1024 * 1024) * (options.quality / 100));
            maxWidthOrHeight = file.size > 5 * 1024 * 1024 ? 1600 : 1920;
            quality = options.quality / 100;
            maxIteration = 3; // JPEG compresses well, fewer iterations needed
        } else if (isPNG) {
            // PNG: Lossless format, focus on size reduction through resolution
            maxSizeMB = Math.max(0.2, file.size / (1024 * 1024) * (options.quality / 100));
            maxWidthOrHeight = file.size > 3 * 1024 * 1024 ? 1200 : 1600; // More aggressive for PNG
            quality = Math.max(0.8, options.quality / 100); // Keep higher quality for PNG
            maxIteration = 4;
        } else if (isWebP) {
            // WebP: Modern format, good compression
            maxSizeMB = Math.max(0.1, file.size / (1024 * 1024) * (options.quality / 100));
            maxWidthOrHeight = file.size > 4 * 1024 * 1024 ? 1400 : 1800;
            quality = options.quality / 100;
            maxIteration = 3;
        } else {
            // Default settings for unknown formats
            maxSizeMB = Math.max(0.1, file.size / (1024 * 1024) * (options.quality / 100));
            maxWidthOrHeight = file.size > 5 * 1024 * 1024 ? 1600 : 1920;
            quality = options.quality / 100;
            maxIteration = 5;
        }

        const compressionOptions = {
            maxSizeMB: maxSizeMB,
            maxWidthOrHeight: maxWidthOrHeight,
            useWebWorker: true,
            quality: quality,
            initialQuality: quality,
            alwaysKeepResolution: false, // Allow resolution reduction for better performance
            maxIteration: maxIteration,
            fileType: options.outputFormat === 'original' ? file.type :
                     options.outputFormat === 'jpg' ? 'image/jpeg' :
                     options.outputFormat === 'png' ? 'image/png' :
                     options.outputFormat === 'webp' ? 'image/webp' : file.type
        };

        console.log(`Compressing ${file.name} (${file.type}) with format-specific settings:`, {
            originalSize: formatFileSize(file.size),
            quality: quality,
            maxSizeMB: maxSizeMB,
            maxWidthOrHeight: maxWidthOrHeight,
            maxIteration: maxIteration,
            outputFormat: options.outputFormat
        });

        const compressedFile = await imageCompression(file, compressionOptions);

        console.log(`Compression completed for ${file.name}:`, {
            originalSize: formatFileSize(file.size),
            compressedSize: formatFileSize(compressedFile.size),
            reduction: `${((file.size - compressedFile.size) / file.size * 100).toFixed(1)}%`
        });

        // Use createImageBitmap for getting dimensions if available and supported
        let img, compressedImg;
        try {
            img = await createImageBitmap(file);
            compressedImg = await createImageBitmap(compressedFile);
        } catch (e) {
            // Fallback for environments where createImageBitmap might not be available or fail
            const imgUrl = URL.createObjectURL(file);
            const compressedUrl = URL.createObjectURL(compressedFile);
            const tempImg = new Image();
            const tempCompressedImg = new Image();

            await new Promise((resolve) => {
                tempImg.onload = () => {
                    img = { width: tempImg.width, height: tempImg.height };
                    URL.revokeObjectURL(imgUrl);
                    resolve();
                };
                tempImg.src = imgUrl;
            });
            await new Promise((resolve) => {
                tempCompressedImg.onload = () => {
                    compressedImg = { width: tempCompressedImg.width, height: tempCompressedImg.height };
                    URL.revokeObjectURL(compressedUrl);
                    resolve();
                };
                tempCompressedImg.src = compressedUrl;
            });
        }

        return {
            blob: compressedFile,
            width: compressedImg.width,
            height: compressedImg.height,
            originalWidth: img.width,
            originalHeight: img.height
        };
    } catch (error) {
        console.error('Compression failed:', error);
        throw error;
    }
};

const downloadBlob = (blob, filename) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
};

// Cloud storage utility functions
const loadGoogleDrivePicker = () => {
    return new Promise((resolve, reject) => {
        if (window.google && window.google.picker) {
            resolve();
            return;
        }

        const script = document.createElement('script');
        script.src = 'https://apis.google.com/js/api.js';
        script.onload = () => {
            window.gapi.load('auth2:picker', resolve);
        };
        script.onerror = reject;
        document.head.appendChild(script);
    });
};

const openGoogleDrivePicker = async () => {
    try {
        await loadGoogleDrivePicker();

        const picker = new window.google.picker.PickerBuilder()
            .addView(window.google.picker.ViewId.DOCS_IMAGES)
            .setAppId('your-app-id') // Replace with your actual App ID
            .setOAuthToken('your-oauth-token') // This token needs to be obtained securely
            .setDeveloperKey(GOOGLE_API_KEY) // Use key from config.js
            .setCallback(handleGoogleDrivePickerResult)
            .build();

        picker.setVisible(true);
    } catch (error) {
        console.error('Google Drive integration is being set up. Please use the file picker for now.');
    }
};

const handleGoogleDrivePickerResult = async (data) => {
    if (data.action === window.google.picker.Action.PICKED) {
        const files = data.docs;
        for (const file of files) {
            if (file.mimeType.startsWith('image/')) {
                try {
                    // Fetch the file content using Drive API
                    const response = await fetch(`https://www.googleapis.com/drive/v3/files/${file.id}?alt=media&key=${GOOGLE_API_KEY}`);
                    if (!response.ok) throw new Error(`Failed to fetch file: ${response.statusText}`);
                    const blob = await response.blob();
                    const fileObj = new File([blob], file.name, { type: file.mimeType });
                    await processUploadedFiles([fileObj]); // Process the downloaded file
                } catch (error) {
                    console.error('Error downloading from Google Drive:', error);
                }
            }
        }
    }
};

const openDropboxChooser = () => {
    if (window.Dropbox) {
        window.Dropbox.choose({
            success: handleDropboxFiles,
            cancel: () => {},
            linkType: 'direct',
            multiselect: true,
            extensions: ['.jpg', '.jpeg', '.png', '.gif', '.webp'],
            folderselect: false
        });
    } else {
        // Load Dropbox chooser script if not already loaded
        const script = document.createElement('script');
        script.src = 'https://www.dropbox.com/static/api/2/dropins.js';
        script.setAttribute('data-app-key', 'YOUR_DROPBOX_APP_KEY'); // Replace with your Dropbox App Key
        script.onload = () => {
            window.Dropbox.choose({
                success: handleDropboxFiles,
                cancel: () => {},
                linkType: 'direct',
                multiselect: true,
                extensions: ['.jpg', '.jpeg', '.png', '.gif', '.webp'],
                folderselect: false
            });
        };
        script.onerror = () => {
            console.error('Dropbox integration is being set up. Please use the file picker for now.');
        };
        document.head.appendChild(script);
    }
};

const handleDropboxFiles = async (files) => {
    const fileObjects = [];
    for (const file of files) {
        try {
            // Fetch file content using the provided link and access token
            const response = await fetch(file.link, {
                headers: {
                    'Authorization': `Bearer ${DROPBOX_ACCESS_TOKEN}` // Ensure DROPBOX_ACCESS_TOKEN is defined in config.js
                }
            });
            if (!response.ok) throw new Error(`Failed to fetch file: ${response.statusText}`);
            const blob = await response.blob();
            const fileObj = new File([blob], file.name, { type: blob.type });
            fileObjects.push(fileObj);
        } catch (error) {
            console.error('Error downloading from Dropbox:', error);
        }
    }
    if (fileObjects.length > 0) {
        await processUploadedFiles(fileObjects);
    }
};

// UI Component Builders
const buildHomeInterface = () => {
    return `
        <!-- Navigation -->
        <nav class="navbar navbar-expand-lg" style="background-color: #ffffff; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">
            <div class="container-fluid">
                <a class="navbar-brand d-flex align-items-center" href="#">
                    <div class="d-flex align-items-center justify-content-center me-2" style="width: 32px; height: 32px; background-color: #3b82f6; border-radius: 6px;">
                        <i class="bi bi-image text-white" style="font-size: 18px;"></i>
                    </div>
                    <span class="fw-bold" style="color: #1f2937; font-size: 1.25rem;">ImageOptimizer</span>
                </a>

                <!-- Mobile hamburger button -->
                <button class="navbar-toggler border-0 p-0" type="button" data-bs-toggle="collapse" data-bs-target="#navbarNav" aria-controls="navbarNav" aria-expanded="false" aria-label="Toggle navigation">
                    <span style="display: block; width: 25px; height: 3px; background-color: #1f2937; margin: 5px 0; transition: 0.3s;"></span>
                    <span style="display: block; width: 25px; height: 3px; background-color: #1f2937; margin: 5px 0; transition: 0.3s;"></span>
                    <span style="display: block; width: 25px; height: 3px; background-color: #1f2937; margin: 5px 0; transition: 0.3s;"></span>
                </button>

                <!-- Navigation links -->
                <div class="collapse navbar-collapse" id="navbarNav">
                    <div class="navbar-nav ms-auto">
                        <a class="nav-link fw-medium active" href="#" id="homeLink" style="color: #3b82f6;">Home</a>
                        <a class="nav-link" href="#" id="aboutLink" style="color: #6b7280;">About Us</a>
                    </div>
                </div>
            </div>
        </nav>

        <!-- Main Content -->
        <div class="container-fluid py-5">
            <!-- Hero Section -->
            <div class="text-center mb-4" id="heroSection" style="padding: 1.5rem 0;">
                <h1 class="display-4 fw-bold mb-3" style="color: #1f2937;">
                    Compress Images <span style="color: #3b82f6;">Instantly</span>
                </h1>
            </div>

            <!-- Upload Section -->
            <div class="row justify-content-center mb-4" style="margin-bottom: 2rem !important;">
                <div class="col-lg-8 col-md-10">
                    <div class="card border-0 shadow-sm" style="border-radius: 12px;">
                        <div class="card-body text-center" id="uploadZone" style="border: 3px dashed #3b82f6; border-radius: 12px; cursor: pointer; transition: all 0.3s; padding: 3rem 2rem !important; background-color: rgba(59, 130, 246, 0.02);">
                            <input type="file" multiple class="d-none" id="fileInput" accept="image/jpeg,image/png,image/webp">
                            <input type="file" multiple webkitdirectory class="d-none" id="folderInput" accept="image/jpeg,image/png,image/webp">

                            <div class="mb-4">
                                <i class="bi bi-cloud-upload" style="font-size: 4rem; color: #3b82f6;"></i>
                            </div>

                            <h4 class="fw-bold mb-3" style="color: #1f2937;">Upload Your Images</h4>
                            <p class="text-muted mb-4" style="font-size: 1.1rem;">Supports JPEG, PNG, WebP and GIF formats</p>

                            <div class="d-flex gap-3 justify-content-center flex-wrap">
                                <button type="button" id="chooseFilesBtn" class="btn btn-primary px-4 py-3">
                                    <i class="bi bi-download me-2"></i>Choose Files
                                </button>
                                <button type="button" id="uploadFolderBtn" class="btn btn-outline-secondary px-4 py-3">
                                    <i class="bi bi-folder me-2"></i>Upload Folder
                                </button>
                            </div>

                            <!-- Drag Overlay -->
                            <div id="dragOverlay" class="position-absolute top-0 start-0 w-100 h-100 d-none align-items-center justify-content-center" style="background-color: rgba(59, 130, 246, 0.12); border-radius: 16px; z-index: 10;">
                                <div class="text-center">
                                    <i class="bi bi-cloud-upload" style="font-size: 4rem; color: #3b82f6;"></i>
                                    <h4 class="text-primary fw-bold mt-3">Drop files here</h4>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <!-- Cloud Storage Section -->
            <div class="row justify-content-center mb-4" style="margin-bottom: 1rem !important; margin-top: -0.5rem !important;">
                <div class="col-lg-8">
                    <div class="text-center" style="padding: 0.5rem 0;">
                        <p class="text-muted mb-2" style="font-size: 0.95rem;">Or import from cloud storage</p>
                        <div class="d-flex gap-3 justify-content-center flex-wrap">
                            <button type="button" id="googleDriveBtn" class="btn btn-outline-primary px-4 py-2 shadow-sm d-flex align-items-center" style="font-size: 0.95rem; border-radius: 8px; font-weight: 500; background-color: white; border-color: #4285f4; color: #4285f4;">
                                <i class="bi bi-google me-2" style="font-size: 1rem;"></i>Google Drive
                            </button>
                            <button type="button" id="dropboxBtn" class="btn btn-outline-primary px-4 py-2 shadow-sm d-flex align-items-center" style="font-size: 0.95rem; border-radius: 8px; font-weight: 500; background-color: white; border-color: #0061ff; color: #0061ff;">
                                <i class="bi bi-dropbox me-2" style="font-size: 1rem;"></i>Dropbox
                            </button>
                        </div>
                    </div>
                </div>
            </div>

            <!-- Compression Settings Panel (Initially Hidden) -->
            <div id="compressionSettingsPanel" class="d-none"></div>

            <!-- Image Preview Section (Initially Hidden) -->
            <div id="imagePreviewSection" class="d-none"></div>

            <!-- Features Section -->
            <div class="row g-4 mb-5" id="featuresSection" style="margin: 2rem 0; padding: 2rem 0;">
                <div class="col-md-4">
                    <div class="text-center">
                        <div class="mb-3">
                            <div class="d-inline-flex align-items-center justify-content-center" style="width: 60px; height: 60px; background-color: #dcfce7; border-radius: 50%;">
                                <i class="bi bi-check-lg" style="color: #16a34a; font-size: 24px;"></i>
                            </div>
                        </div>
                        <h5 class="fw-bold mb-2">No Watermarks</h5>
                        <p class="text-muted">Clean, professional results without any branding</p>
                    </div>
                </div>
                <div class="col-md-4">
                    <div class="text-center">
                        <div class="mb-3">
                            <div class="d-inline-flex align-items-center justify-content-center" style="width: 60px; height: 60px; background-color: #dbeafe; border-radius: 50%;">
                                <i class="bi bi-download" style="color: #2563eb; font-size: 24px;"></i>
                            </div>
                        </div>
                        <h5 class="fw-bold mb-2">Unlimited Downloads</h5>
                        <p class="text-muted">Process as many images as you need, completely free</p>
                    </div>
                </div>
                <div class="col-md-4">
                    <div class="text-center">
                        <div class="mb-3">
                            <div class="d-inline-flex align-items-center justify-content-center" style="width: 60px; height: 60px; background-color: #f3e8ff; border-radius: 50%;">
                                <i class="bi bi-shield-lock-fill" style="color: #7c3aed; font-size: 24px;"></i>
                            </div>
                        </div>
                        <h5 class="fw-bold mb-2">Privacy Protected</h5>
                        <p class="text-muted">All processing happens in your browser - no uploads</p>
                    </div>
                </div>
            </div>

            <!-- How It Works Section -->
            <div class="text-center mb-3" id="howItWorksTitle" style="padding: 1.5rem 0 1rem 0;">
                <h2 class="fw-bold mb-3" style="color: #1f2937;">How It Works</h2>
                <p class="text-muted mb-0">Get started in just 3 simple steps</p>
            </div>

            <div class="w-100" id="howItWorksSteps" style="margin-bottom: 2rem !important; padding-bottom: 1.5rem; width: 100%;">
                <div class="d-flex flex-column flex-md-row justify-content-center align-items-center" style="width: 100%; max-width: none; margin: 0 auto; position: relative; padding: 0 1rem;">
                    <!-- Step 1 -->
                    <div class="step-container d-flex flex-column align-items-center text-center mb-4 mb-md-0" style="flex: 1; min-width: 0;">
                        <div class="mb-3 position-relative">
                            <div class="d-inline-flex align-items-center justify-content-center fw-bold text-white step-circle" style="width: 80px; height: 80px; background-color: #3b82f6; border-radius: 50%; font-size: 32px; font-weight: 700; position: relative; z-index: 2;">
                                1
                            </div>
                        </div>
                        <h5 class="fw-bold mb-2" style="color: #1f2937; font-size: 1.25rem;">Upload Images</h5>
                        <p class="text-muted mx-auto" style="max-width: 300px; font-size: 1rem; line-height: 1.5;">Drag and drop your images or click to browse. Supports JPEG, PNG, WebP, and more formats.</p>
                    </div>

                    <!-- Step 2 -->
                    <div class="step-container d-flex flex-column align-items-center text-center mb-4 mb-md-0" style="flex: 1; min-width: 0;">
                        <div class="mb-3 position-relative">
                            <div class="d-inline-flex align-items-center justify-content-center fw-bold text-white step-circle" style="width: 80px; height: 80px; background-color: #3b82f6; border-radius: 50%; font-size: 32px; font-weight: 700; position: relative; z-index: 2;">
                                2
                            </div>
                        </div>
                        <h5 class="fw-bold mb-2" style="color: #1f2937; font-size: 1.25rem;">Adjust Settings</h5>
                        <p class="text-muted mx-auto" style="max-width: 300px; font-size: 1rem; line-height: 1.5;">Choose your preferred quality level and let our algorithm optimize each image perfectly.</p>
                    </div>

                    <!-- Step 3 -->
                    <div class="step-container d-flex flex-column align-items-center text-center" style="flex: 1; min-width: 0;">
                        <div class="mb-3">
                            <div class="d-inline-flex align-items-center justify-content-center fw-bold text-white step-circle" style="width: 80px; height: 80px; background-color: #3b82f6; border-radius: 50%; font-size: 32px; font-weight: 700; position: relative; z-index: 2;">
                                3
                            </div>
                        </div>
                        <h5 class="fw-bold mb-2" style="color: #1f2937; font-size: 1.25rem;">Download Results</h5>
                        <p class="text-muted mx-auto" style="max-width: 300px; font-size: 1rem; line-height: 1.5;">Get your optimized images instantly with significant file size reductions.</p>
                    </div>
                </div>
            </div>

            <!-- Footer -->
            <div class="text-center mt-5 pt-4 border-top" id="footerSection">
                <p class="text-muted small mb-0">Built with modern web technologies • All processing happens locally in your browser</p>
            </div>
        </div>
    `;
};

const buildCompressionSettingsPanel = () => {
    return `
        <div class="row justify-content-center mb-3">
            <div class="col-lg-8">
                <div class="card border-0 shadow-sm" style="border-radius: 12px;">
                    <div class="card-body p-3">
                        <!-- Quality Level Section -->
                        <div class="mb-3">
                            <label class="form-label fw-semibold mb-2">Quality Level</label>
                            <div class="d-flex gap-4 mb-2">
                                <div class="form-check">
                                    <input class="form-check-input" type="radio" name="qualityMode" id="autoQuality" value="auto" ${compressionSettings.qualityMode === 'auto' ? 'checked' : ''}>
                                    <label class="form-check-label fw-medium" for="autoQuality">Auto (Recommended)</label>
                                </div>
                                <div class="form-check">
                                    <input class="form-check-input" type="radio" name="qualityMode" id="manualQuality" value="manual" ${compressionSettings.qualityMode === 'manual' ? 'checked' : ''}>
                                    <label class="form-check-label fw-medium" for="manualQuality">Manual</label>
                                </div>
                            </div>

                            <!-- Manual Quality Slider -->
                            <div id="manualQualitySection" class="mb-2 ${compressionSettings.qualityMode === 'manual' ? '' : 'd-none'}">
                                <div class="d-flex justify-content-between align-items-center mb-1">
                                    <label class="form-label fw-medium mb-0 small">Quality Level</label>
                                    <span class="badge bg-primary px-2 py-1" id="qualityBadge" style="font-size: 0.8rem;">${compressionSettings.quality}%</span>
                                </div>
                                <input type="range" class="form-range" id="qualitySlider" min="10" max="100" value="${compressionSettings.quality}" step="5" style="height: 6px;">
                            </div>
                        </div>

                        <!-- Output Format -->
                        <div class="mb-3">
                            <label for="outputFormat" class="form-label fw-semibold mb-2">Output Format</label>
                            <select class="form-select form-select-sm" id="outputFormat">
                                <option value="original" ${compressionSettings.outputFormat === 'original' ? 'selected' : ''}>Keep Original Format</option>
                                <option value="jpg" ${compressionSettings.outputFormat === 'jpg' ? 'selected' : ''}>JPG</option>
                                <option value="png" ${compressionSettings.outputFormat === 'png' ? 'selected' : ''}>PNG</option>
                                <option value="webp" ${compressionSettings.outputFormat === 'webp' ? 'selected' : ''}>WEBP</option>
                            </select>
                        </div>

                        <div class="text-center">
                            <button type="button" class="btn btn-primary px-4 py-2" id="compressAllImagesBtn">
                                Compress All
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `;
};

const buildAboutUsInterface = () => {
    return `
        <!-- Navigation -->
        <nav class="navbar navbar-expand-lg" style="background-color: #ffffff; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">
            <div class="container-fluid">
                <a class="navbar-brand d-flex align-items-center" href="#">
                    <div class="d-flex align-items-center justify-content-center me-2" style="width: 32px; height: 32px; background-color: #3b82f6; border-radius: 6px;">
                        <i class="bi bi-image text-white" style="font-size: 18px;"></i>
                    </div>
                    <span class="fw-bold" style="color: #1f2937; font-size: 1.25rem;">ImageOptimizer</span>
                </a>

                <!-- Mobile hamburger button -->
                <button class="navbar-toggler border-0 p-0" type="button" data-bs-toggle="collapse" data-bs-target="#navbarNav" aria-controls="navbarNav" aria-expanded="false" aria-label="Toggle navigation">
                    <span style="display: block; width: 25px; height: 3px; background-color: #1f2937; margin: 5px 0; transition: 0.3s;"></span>
                    <span style="display: block; width: 25px; height: 3px; background-color: #1f2937; margin: 5px 0; transition: 0.3s;"></span>
                    <span style="display: block; width: 25px; height: 3px; background-color: #1f2937; margin: 5px 0; transition: 0.3s;"></span>
                </button>

                <!-- Navigation links -->
                <div class="collapse navbar-collapse" id="navbarNav">
                    <div class="navbar-nav ms-auto">
                        <a class="nav-link fw-medium" href="#" id="homeLink" style="color: #6b7280;">Home</a>
                        <a class="nav-link fw-medium active" href="#" id="aboutLink" style="color: #3b82f6;">About Us</a>
                    </div>
                </div>
            </div>
        </nav>

        <!-- Main Content -->
        <div style="background-color: #f1f5f9; min-height: 100vh; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;">
            <!-- Header Section -->
            <section class="text-center py-5" style="padding: 4rem 1rem 3rem 1rem;">
                <div class="mb-4">
                    <span class="d-block mb-3" style="font-size: 5rem;">❤️</span>
                    <h1 class="fw-bold text-dark mb-3" style="font-size: 2.5rem; color: #1f2937; margin-bottom: 1rem;">
                        Made with Love
                    </h1>
                    <p class="text-muted mx-auto" style="max-width: 32rem; font-size: 1rem; line-height: 1.5; color: #6b7280;">
                        Creating tools that make a difference in developers' and creators' daily workflows
                    </p>
                </div>
            </section>

            <div class="container" style="max-width: 1200px; padding: 0 2rem;">
                <!-- Meet the Creator Section -->
                <section class="mb-5">
                    <div class="card" style="background: #ffffff; border-radius: 12px; box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1); border: none; overflow: hidden;">
                        <div class="card-body" style="padding: 3rem 2.5rem;">
                            <div class="text-center mb-4">
                                <h2 class="fw-bold text-dark mb-0" style="font-size: 1.75rem; color: #1f2937;">Meet the Creator</h2>
                            </div>

                            <div class="row align-items-center g-4">
                                <div class="col-md-4 text-center">
                                    <div class="mx-auto mb-3 overflow-hidden" style="width: 8rem; height: 8rem; border-radius: 50%; box-shadow: 0 12px 40px rgba(139, 92, 246, 0.4); border: 6px solid #3b82f6;">
                                        <img src="assets/developer-profile.jpg" alt="Developer Profile" style="width: 100%; height: 100%; object-fit: cover; filter: brightness(1.1) contrast(1.05);">
                                    </div>
                                    <h3 class="fw-semibold text-dark mb-2" style="font-size: 1.125rem; color: #1f2937;">Developer & Creator</h3>
                                    <p class="text-muted small" style="color: #6b7280; font-size: 0.875rem;">Passionate about building tools that solve real problems</p>
                                </div>

                                <div class="col-md-8">
                                    <p class="mb-3" style="color: #4b5563; font-size: 0.95rem; line-height: 1.6;">
                                        As a developer who frequently works with images for web projects, I found myself constantly searching for reliable, privacy-focused image compression tools. Most available options either required uploading files to external servers or came with limitations and watermarks.
                                    </p>
                                    <p class="mb-0" style="color: #4b5563; font-size: 0.95rem; line-height: 1.6;">
                                        This frustration led me to create this tool - a completely client-side image compressor that respects your privacy while delivering professional results.
                                    </p>
                                </div>
                            </div>
                        </div>
                    </div>
                </section>

                <!-- Our Story & Motivation Section -->
                <section class="mb-5">
                    <div class="text-center mb-4">
                        <h2 class="fw-bold text-dark" style="font-size: 1.75rem; color: #1f2937; margin-bottom: 2rem;">Our Story & Motivation</h2>
                    </div>

                    <div class="row g-4">
                        <div class="col-12">
                            <p class="mb-4" style="color: #4b5563; font-size: 1rem; line-height: 1.6;">
                                <strong class="fw-semibold" style="color: #1f2937;">The Problem:</strong> Every developer and content creator faces the challenge of optimizing images for the web. Large image files slow down websites, consume bandwidth, and frustrate users. Yet many existing solutions compromise on privacy or quality.
                            </p>
                        </div>
                        <div class="col-12">
                            <p class="mb-4" style="color: #4b5563; font-size: 1rem; line-height: 1.6;">
                                <strong class="fw-semibold" style="color: #1f2937;">The Vision:</strong> We believe that powerful tools should be accessible to everyone, without sacrificing privacy or requiring complex setups. Every image you process stays on your device - no uploads, no tracking, no data collection.
                            </p>
                        </div>
                        <div class="col-12">
                            <p class="mb-0" style="color: #4b5563; font-size: 1rem; line-height: 1.6;">
                                <strong class="fw-semibold" style="color: #1f2937;">The Mission:</strong> To provide a fast, reliable, and completely private image compression solution that helps creators and developers optimize their workflow without compromising on quality or security.
                            </p>
                        </div>
                    </div>
                </section>

                <!-- What We Believe In Section -->
                <section class="mb-5">
                    <div class="text-center mb-4">
                        <h2 class="fw-bold text-dark" style="font-size: 1.75rem; color: #1f2937; margin-bottom: 2rem;">What We Believe In</h2>
                    </div>

                    <div class="row g-4 text-center">
                        <div class="col-md-4">
                            <div class="mb-3">
                                <div class="mx-auto d-flex align-items-center justify-content-center" style="width: 3.5rem; height: 3.5rem; background-color: #fef3c7; border-radius: 50%;">
                                    <span style="font-size: 1.5rem;">🔒</span>
                                </div>
                            </div>
                            <h3 class="fw-semibold text-dark mb-2" style="font-size: 1.125rem; color: #1f2937;">Privacy First</h3>
                            <p class="text-muted" style="color: #6b7280; font-size: 0.875rem; line-height: 1.5;">Your images never leave your browser. All processing happens locally.</p>
                        </div>

                        <div class="col-md-4">
                            <div class="mb-3">
                                <div class="mx-auto d-flex align-items-center justify-content-center" style="width: 3.5rem; height: 3.5rem; background-color: #fef3c7; border-radius: 50%;">
                                    <span style="font-size: 1.5rem;">⚡</span>
                                </div>
                            </div>
                            <h3 class="fw-semibold text-dark mb-2" style="font-size: 1.125rem; color: #1f2937;">Speed & Efficiency</h3>
                            <p class="text-muted" style="color: #6b7280; font-size: 0.875rem; line-height: 1.5;">Fast compression algorithms that don't compromise on quality.</p>
                        </div>

                        <div class="col-md-4">
                            <div class="mb-3">
                                <div class="mx-auto d-flex align-items-center justify-content-center" style="width: 3.5rem; height: 3.5rem; background-color: #f3e8ff; border-radius: 50%;">
                                    <span style="font-size: 1.5rem;">🎯</span>
                                </div>
                            </div>
                            <h3 class="fw-semibold text-dark mb-2" style="font-size: 1.125rem; color: #1f2937;">User-Centric</h3>
                            <p class="text-muted" style="color: #6b7280; font-size: 0.875rem; line-height: 1.5;">Simple, intuitive interface designed for real-world workflows.</p>
                        </div>
                    </div>
                </section>
            </div>

            <!-- Footer -->
            <div class="text-center py-4" style="border-top: 1px solid #e2e8f0; margin-top: 3rem; background: #ffffff;">
                <p class="text-muted small mb-0" style="color: #6b7280; font-size: 0.875rem;">Built with modern web technologies • All processing happens locally in your browser</p>
            </div>
        </div>
    `;
};

// Modal functions
const openQualityAnalysisModal = (imageId) => {
    const imageData = processedImages.find(img => img.id === imageId);
    if (!imageData) return;

    const modal = document.getElementById('qualityAnalysisModal');
    modal.dataset.currentImageId = imageId;

    // Add history entry for mobile back button support
    history.pushState({ modalOpen: true, imageId: imageId }, '', location.href);

    // Update the modal title to show the filename
    const modalFileTitle = document.getElementById('modalFileTitle');
    if (modalFileTitle) {
        modalFileTitle.textContent = imageData.name;
    }
    document.getElementById('originalImage').src = imageData.originalPreview;
    document.getElementById('compressedImage').src = imageData.compressedPreview;

    setupModalEventHandlers();

    const modalInstance = new bootstrap.Modal(modal);
    modalInstance.show();

    // Ensure the split slider setup happens after modal is shown and content is rendered
    setTimeout(() => {
        setupEnhancedSplitSlider();
        // Reset zoom and setup zoom controls for the modal
        currentZoom = 1;
        setupZoomControls();
        // Force initial zoom update after images load
        setTimeout(() => {
            updateZoom();
        }, 200);
    }, 300);
};

const setupModalEventHandlers = () => {
    const downloadBtn = document.getElementById('downloadCompressedBtn');
    if (downloadBtn) {
        downloadBtn.onclick = () => {
            const imageId = document.getElementById('qualityAnalysisModal').dataset.currentImageId;
            if (imageId) {
                downloadImageById(imageId);
            }
        };
    }

    // View mode controls - Desktop
    document.querySelectorAll('input[name="viewMode"]').forEach(radio => {
        radio.addEventListener('change', (e) => {
            updateViewMode(e.target.value);
            // Sync mobile controls
            const mobileRadio = document.querySelector(`input[name="viewModeMobile"][value="${e.target.value}"]`);
            if (mobileRadio) mobileRadio.checked = true;
        });
    });

    // View mode controls - Mobile
    document.querySelectorAll('input[name="viewModeMobile"]').forEach(radio => {
        radio.addEventListener('change', (e) => {
            updateViewMode(e.target.value);
            // Sync desktop controls
            const desktopRadio = document.querySelector(`input[name="viewMode"][value="${e.target.value}"]`);
            if (desktopRadio) desktopRadio.checked = true;
        });
    });

    // Unified zoom controls for both Desktop and Mobile
    const setupZoomControls = () => {
        // Desktop zoom controls
        const zoomInDesktop = document.getElementById('zoomIn');
        const zoomOutDesktop = document.getElementById('zoomOut');
        const zoomResetDesktop = document.getElementById('zoomReset');

        // Mobile zoom controls
        const zoomInMobile = document.getElementById('zoomInMobile');
        const zoomOutMobile = document.getElementById('zoomOutMobile');
        const zoomResetMobile = document.getElementById('zoomResetMobile');

        // Zoom functions
        const zoomIn = (e) => {
            if (e) {
                e.preventDefault();
                e.stopPropagation();
            }
            console.log('Zoom in triggered, current zoom:', currentZoom);
            currentZoom = Math.min(currentZoom * 1.2, 3);
            console.log('New zoom level:', currentZoom);
            updateZoom();
        };

        const zoomOut = (e) => {
            if (e) {
                e.preventDefault();
                e.stopPropagation();
            }
            console.log('Zoom out triggered, current zoom:', currentZoom);
            currentZoom = Math.max(currentZoom / 1.2, 0.5);
            console.log('New zoom level:', currentZoom);
            updateZoom();
        };

        const zoomReset = (e) => {
            if (e) {
                e.preventDefault();
                e.stopPropagation();
            }
            console.log('Zoom reset triggered');
            currentZoom = 1;
            updateZoom();
        };

        // Desktop event listeners
        if (zoomInDesktop) {
            zoomInDesktop.addEventListener('click', zoomIn);
        }
        if (zoomOutDesktop) {
            zoomOutDesktop.addEventListener('click', zoomOut);
        }
        if (zoomResetDesktop) {
            zoomResetDesktop.addEventListener('click', zoomReset);
        }

        // Mobile event listeners with enhanced touch support
        if (zoomInMobile) {
            console.log('Setting up zoom in mobile listeners', zoomInMobile);
            // Clear any existing listeners
            zoomInMobile.onclick = null;
            zoomInMobile.ontouchstart = null;
            
            // Add new listeners with proper mobile support
            zoomInMobile.addEventListener('touchstart', (e) => {
                e.preventDefault();
                e.stopPropagation();
                console.log('Mobile zoom in touchstart');
                zoomIn(e);
            }, { passive: false });
            
            zoomInMobile.addEventListener('click', (e) => {
                console.log('Mobile zoom in click');
                zoomIn(e);
            });
        }
        if (zoomOutMobile) {
            console.log('Setting up zoom out mobile listeners', zoomOutMobile);
            // Clear any existing listeners
            zoomOutMobile.onclick = null;
            zoomOutMobile.ontouchstart = null;
            
            // Add new listeners with proper mobile support
            zoomOutMobile.addEventListener('touchstart', (e) => {
                e.preventDefault();
                e.stopPropagation();
                console.log('Mobile zoom out touchstart');
                zoomOut(e);
            }, { passive: false });
            
            zoomOutMobile.addEventListener('click', (e) => {
                console.log('Mobile zoom out click');
                zoomOut(e);
            });
        }
        if (zoomResetMobile) {
            console.log('Setting up zoom reset mobile listeners', zoomResetMobile);
            // Clear any existing listeners
            zoomResetMobile.onclick = null;
            zoomResetMobile.ontouchstart = null;
            
            // Add new listeners with proper mobile support
            zoomResetMobile.addEventListener('touchstart', (e) => {
                e.preventDefault();
                e.stopPropagation();
                console.log('Mobile zoom reset touchstart');
                zoomReset(e);
            }, { passive: false });
            
            zoomResetMobile.addEventListener('click', (e) => {
                console.log('Mobile zoom reset click');
                zoomReset(e);
            });
        }
    };

    // Initialize zoom controls immediately and on modal show
    setupZoomControls();
    
    // Re-initialize zoom controls when modal is shown
    const modal = document.getElementById('qualityAnalysisModal');
    if (modal) {
        modal.addEventListener('shown.bs.modal', function() {
            console.log('Modal shown, re-initializing zoom controls');
            setTimeout(() => {
                setupZoomControls();
            }, 100);
        });
    }

    // Reset zoom when modal opens
    currentZoom = 1;
    updateZoom();
};

const setupEnhancedSplitSlider = () => {
    const splitSlider = document.getElementById('splitSlider');
    const compressedImage = document.getElementById('compressedImage');
    const originalImage = document.getElementById('originalImage');
    const container = document.querySelector('.split-view-container');

    if (!splitSlider || !compressedImage || !originalImage || !container) return;

    let isDragging = false;
    let currentZoom = 1;
    let splitPosition = 50;

    // Function to resize and align both images to same dimensions
    const alignImages = () => {
        // Wait for images to load
        const waitForImages = () => {
            return Promise.all([
                new Promise(resolve => {
                    if (originalImage.complete) resolve();
                    else originalImage.onload = resolve;
                }),
                new Promise(resolve => {
                    if (compressedImage.complete) resolve();
                    else compressedImage.onload = resolve;
                })
            ]);
        };

        waitForImages().then(() => {
            const containerRect = container.getBoundingClientRect();
            const maxWidth = containerRect.width - 80; // Account for padding
            const maxHeight = containerRect.height - 80;

            // Get natural dimensions
            const originalNaturalWidth = originalImage.naturalWidth;
            const originalNaturalHeight = originalImage.naturalHeight;
            const compressedNaturalWidth = compressedImage.naturalWidth;
            const compressedNaturalHeight = compressedImage.naturalHeight;

            // Calculate aspect ratios
            const originalAspectRatio = originalNaturalWidth / originalNaturalHeight;
            const compressedAspectRatio = compressedNaturalWidth / compressedNaturalHeight;

            // Use the more restrictive aspect ratio to ensure both images fit
            const targetAspectRatio = Math.min(originalAspectRatio, compressedAspectRatio);

            // Calculate target dimensions based on container constraints
            let targetWidth = maxWidth;
            let targetHeight = targetWidth / targetAspectRatio;

            if (targetHeight > maxHeight) {
                targetHeight = maxHeight;
                targetWidth = targetHeight * targetAspectRatio;
            }

            // Apply consistent dimensions to both images
            const commonStyles = {
                width: `${targetWidth}px`,
                height: `${targetHeight}px`,
                objectFit: 'contain',
                objectPosition: 'center',
                position: 'absolute',
                top: '50%',
                left: '50%',
                transform: `translate(-50%, -50%) scale(${currentZoom})`,
                transformOrigin: 'center center'
            };

            Object.assign(originalImage.style, commonStyles);
            Object.assign(compressedImage.style, commonStyles);

            // Ensure compressed image is positioned correctly for clipping
            compressedImage.style.zIndex = '2';
        });
    };

    // Enhanced slider positioning and clipping
    const updateSlider = (percentage) => {
        splitPosition = Math.max(0, Math.min(100, percentage));
        splitSlider.style.left = `${splitPosition}%`;
        compressedImage.style.clipPath = `inset(0 ${100 - splitPosition}% 0 0)`;

        // Add smooth transition for programmatic updates
        if (!isDragging) {
            splitSlider.style.transition = 'left 0.2s ease';
            compressedImage.style.transition = 'clip-path 0.2s ease';
            setTimeout(() => {
                splitSlider.style.transition = '';
                compressedImage.style.transition = '';
            }, 200);
        }
    };

    // Initialize images alignment and split position
    alignImages();
    updateSlider(50);

    // Re-align images when window resizes
    window.addEventListener('resize', alignImages);

    // Calculate percentage from mouse/touch position
    const getPercentageFromEvent = (clientX) => {
        const rect = container.getBoundingClientRect();
        const x = clientX - rect.left;
        return (x / rect.width) * 100;
    };

    // Enhanced drag functionality
    const startDrag = (e) => {
        isDragging = true;
        document.body.style.cursor = 'ew-resize';
        document.body.style.userSelect = 'none';

        // Capture pointer for better mobile support
        if (splitSlider.setPointerCapture) {
            try {
                splitSlider.setPointerCapture(e.pointerId);
            } catch (err) {}
        }

        e.preventDefault();
        e.stopPropagation();
    };

    const handleDrag = (e) => {
        if (!isDragging) return;

        e.preventDefault();
        const percentage = getPercentageFromEvent(e.clientX);
        updateSlider(percentage);
    };

    const endDrag = (e) => {
        if (!isDragging) return;

        isDragging = false;
        document.body.style.cursor = '';
        document.body.style.userSelect = '';

        // Release pointer capture
        if (splitSlider.releasePointerCapture) {
            try {
                splitSlider.releasePointerCapture(e.pointerId);
            } catch (err) {}
        }
    };

    // Click anywhere in container to move slider
    const handleContainerClick = (e) => {
        if (e.target === splitSlider || e.target.closest('#splitSlider')) return;
        const percentage = getPercentageFromEvent(e.clientX);
        updateSlider(percentage);
    };

    // Event listeners for drag functionality
    splitSlider.addEventListener('pointerdown', startDrag);
    window.addEventListener('pointermove', handleDrag);
    window.addEventListener('pointerup', endDrag);
    container.addEventListener('click', handleContainerClick);

    // Touch events for better mobile support
    splitSlider.addEventListener('touchstart', (e) => {
        e.preventDefault();
        startDrag(e.touches[0]);
    }, { passive: false });

    window.addEventListener('touchmove', (e) => {
        if (isDragging) {
            e.preventDefault();
            handleDrag(e.touches[0]);
        }
    }, { passive: false });

    window.addEventListener('touchend', endDrag, { passive: false });

    // View mode controls - Desktop
    document.querySelectorAll('input[name="viewMode"]').forEach(radio => {
        radio.addEventListener('change', (e) => {
            updateViewMode(e.target.value);
            // Sync mobile controls
            const mobileRadio = document.querySelector(`input[name="viewModeMobile"][value="${e.target.value}"]`);
            if (mobileRadio) mobileRadio.checked = true;
        });
    });

    // View mode controls - Mobile
    document.querySelectorAll('input[name="viewModeMobile"]').forEach(radio => {
        radio.addEventListener('change', (e) => {
            updateViewMode(e.target.value);
            // Sync desktop controls
            const desktopRadio = document.querySelector(`input[name="viewMode"][value="${e.target.value}"]`);
            if (desktopRadio) desktopRadio.checked = true;
        });
    });

    // Zoom button handlers are now handled by setupZoomControls() in setupQualityAnalysisModal()

    // Cleanup function
    container._splitCleanup = () => {
        splitSlider.removeEventListener('pointerdown', startDrag);
        window.removeEventListener('pointermove', handleDrag);
        window.removeEventListener('pointerup', endDrag);
        container.removeEventListener('click', handleContainerClick);

        // Clean up touch events
        splitSlider.removeEventListener('touchstart', startDrag);
        window.removeEventListener('touchmove', handleDrag);
        window.removeEventListener('touchend', endDrag);
    };

    // Initialize view mode
    applyViewMode('split');
};

// Ensure modal cleanup when hidden
const initModalLifecycle = () => {
    // Use setTimeout to ensure DOM is fully loaded
    setTimeout(() => {
        const modal = document.getElementById('qualityAnalysisModal');
        if (!modal) return;

        modal.addEventListener('hidden.bs.modal', () => {
            const container = document.querySelector('.split-view-container');
            if (container && container._splitCleanup) {
                container._splitCleanup();
                delete container._splitCleanup;
            }

            // Remove accent and controls if present
            const accent = document.querySelector('.split-accent');
            if (accent) accent.remove();
            const controls = document.getElementById('splitControlsOverlay');
            if (controls) controls.remove();
            const zoomIndicator = document.querySelector('.split-zoom-indicator');
            if (zoomIndicator) zoomIndicator.remove();
        });
    }, 100);
};

// Initialize modal lifecycle once at load
document.addEventListener('DOMContentLoaded', () => {
    initModalLifecycle();

    // Handle mobile back button
    window.addEventListener('popstate', (event) => {
        const modal = document.getElementById('qualityAnalysisModal');
        if (modal && modal.classList.contains('show')) {
            const modalInstance = bootstrap.Modal.getInstance(modal);
            if (modalInstance) {
                modalInstance.hide();
            }
        }
    });
});

// Global cleanup function to prevent stuck processing states
const cleanupStuckProcessingStates = () => {
    // Find all cards that might be stuck in processing
    const stuckCards = document.querySelectorAll('[data-ui-frozen="true"]');
    stuckCards.forEach(card => {
        const fileIndex = card.getAttribute('data-frozen-index');
        if (fileIndex) {
            const index = parseInt(fileIndex);
            const file = uploadedFiles[index];

            // If file is actually completed but UI is stuck, force completion
            if (file && (file.isCompressed || file._hasBeenCompressed || file._status === 'completed')) {
                console.warn(`Cleaning up stuck UI for completed image ${index}`);
                forceCompletionState(index);

                // Trigger a rebuild of the image card
                setTimeout(() => {
                    const imageData = processedImages.find(img => img.id === file._tempId);
                    if (imageData) {
                        updateImagePreviewWithCompressed(index, imageData);
                    }
                }, 100);
            }
        }
    });

    // Clean up any orphaned overlays older than 30 seconds
    const orphanedOverlays = document.querySelectorAll('.stable-processing-overlay');
    orphanedOverlays.forEach(overlay => {
        const createdAt = overlay.getAttribute('data-created-at');
        if (createdAt && (Date.now() - parseInt(createdAt)) > 30000) {
            console.warn('Removing orphaned processing overlay');
            overlay.remove();
        }
    });
};

// Run cleanup every 10 seconds to prevent stuck states
setInterval(cleanupStuckProcessingStates, 10000);

// Global functions
window.downloadImageById = (imageId) => {
    const imageData = processedImages.find(img => img.id === imageId);
    if (imageData) {
        // Generate proper filename with correct extension based on output format
        const originalName = imageData.name;
        const nameWithoutExt = originalName.substring(0, originalName.lastIndexOf('.'));
        const outputFormat = imageData.outputFormat.toLowerCase();

        let newFilename;
        if (outputFormat === 'jpeg' || outputFormat === 'jpg') {
            newFilename = `${nameWithoutExt}.jpg`;
        } else if (outputFormat === 'png') {
            newFilename = `${nameWithoutExt}.png`;
        } else if (outputFormat === 'webp') {
            newFilename = `${nameWithoutExt}.webp`;
        } else {
            // Keep original extension if format is unknown
            newFilename = originalName;
        }

        downloadBlob(imageData.blob, newFilename);
    }
};

// Navigation event handler setup for pages without upload functionality
const setupNavigationEventHandlers = () => {
    const homeLink = document.getElementById('homeLink');
    const aboutLink = document.getElementById('aboutLink');

    if (homeLink) {
        homeLink.addEventListener('click', (e) => {
            e.preventDefault();
            showHomePage();
        });
    }

    if (aboutLink) {
        aboutLink.addEventListener('click', (e) => {
            e.preventDefault();
            showAboutPage();
        });
    }
};

// Navigation functions
const showHomePage = () => {
    const root = document.getElementById('root');
    root.innerHTML = buildHomeInterface();
    setupUploadEventHandlers();

    // Restore uploaded files and compression state if they exist
    if (uploadedFiles.length > 0) {
        hideFeatureSections();
        showCompressionSettings();
        showImagePreviewSection();

        // Force refresh the preview section to ensure Download All button logic is applied
        setTimeout(() => {
            updatePreviewSectionHeader();
        }, 100);

        // Restore compression settings to their previous state
        restoreCompressionSettings();
    }
};

const showAboutPage = () => {
    const root = document.getElementById('root');
    root.innerHTML = buildAboutUsInterface();
    setupNavigationEventHandlers(); // Only setup navigation handlers for about page

    // Note: uploadedFiles, processedImages, and fileIdMap are preserved
    // so when user returns to home page, everything will be restored
};

window.removeImageByIndex = (index) => {
    if (index >= 0 && index < uploadedFiles.length) {
        // Remove from both arrays
        const removedFile = uploadedFiles[index];
        uploadedFiles.splice(index, 1);

        // Remove from processed images if it exists
        processedImages = processedImages.filter(img => img.id !== removedFile._tempId);

        // If no files left, show feature sections and hide panels
        if (uploadedFiles.length === 0) {
            showFeatureSections();
            const compressionPanel = document.getElementById('compressionSettingsPanel');
            const imagePreviewSection = document.getElementById('imagePreviewSection');
            if (compressionPanel) compressionPanel.classList.add('d-none');
            if (imagePreviewSection) imagePreviewSection.classList.add('d-none');
        } else {
            // Remove only the specific image card from DOM
            const fileCard = document.querySelector(`[data-file-index="${index}"]`);
            if (fileCard) {
                fileCard.remove();
            }

            // Update the data-file-index attributes for remaining cards
            const remainingCards = document.querySelectorAll('[data-file-index]');
            remainingCards.forEach((card, newIndex) => {
                const oldIndex = parseInt(card.getAttribute('data-file-index'));
                if (oldIndex > index) {
                    card.setAttribute('data-file-index', oldIndex - 1);
                    // Update onclick handlers in buttons
                    const removeBtn = card.querySelector(`[onclick*="removeImageByIndex(${oldIndex})"]`);
                    if (removeBtn) {
                        removeBtn.setAttribute('onclick', `removeImageByIndex(${oldIndex - 1})`);
                    }
                    const recompressBtn = card.querySelector(`[onclick*="recompressImageByIndex(${oldIndex})"]`);
                    if (recompressBtn) {
                        recompressBtn.setAttribute('onclick', `recompressImageByIndex(${oldIndex - 1})`);
                    }
                }
            });

                    // Update the header stats
        updatePreviewSectionHeader();

        // Update compression settings display
        updateCompressionSettingsDisplay();
        }
    }
};

window.recompressImageByIndex = async (index) => {
    if (index >= 0 && index < uploadedFiles.length) {
        const file = uploadedFiles[index];

        console.log(`Recompressing ONLY image ${index} (${file.name}) - ISOLATED OPERATION`);

        // Prevent any interference with bulk operations
        if (isProcessingQueue) {
            console.log(`Bulk compression in progress, cannot recompress individual image`);
            return;
        }

        // Check if this specific image is already processing
        if (file._status === 'compressing' || file._status === 'processing') {
            console.log(`Image ${index} is already processing, skipping`);
            return;
        }

        // Reset compression status to allow recompression - ONLY for this image
        file._status = 'pending';
        file._hasBeenCompressed = false;
        file.isCompressed = false;

        // Remove from processed images to allow recompression
        processedImages = processedImages.filter(img => img.id !== file._tempId);

        console.log(`Reset compression status for ${file.name} - ready for recompression`);

        // COMPLETELY FREEZE this image's UI before any changes
        const fileCard = document.querySelector(`[data-file-index="${index}"]`);
        if (fileCard) {
            // Mark as processing and freeze all visual elements
            fileCard.setAttribute('data-ui-frozen', 'true');
            fileCard.setAttribute('data-frozen-index', index);

            // Create processing overlay that completely covers the card
            createStableProcessingOverlay(index);

            console.log(`Image ${index} UI completely frozen for recompression`);
        }

        // Process ONLY this image - completely isolated from other operations
        console.log(`Starting ISOLATED recompression for image ${index} only`);

        // Use a flag to prevent any other operations during individual recompression
        const wasProcessingQueue = isProcessingQueue;
        isProcessingQueue = true; // Temporarily block other operations

        try {
            await compressIndividualImage(file, index);
        } finally {
            isProcessingQueue = wasProcessingQueue; // Restore original state
        }
    }
};

window.downloadAllImages = () => {
    if (processedImages.length === 0) return;

    processedImages.forEach(imageData => {
        // Generate proper filename with correct extension based on output format
        const originalName = imageData.name;
        const nameWithoutExt = originalName.substring(0, originalName.lastIndexOf('.'));
        const outputFormat = imageData.outputFormat.toLowerCase();

        let newFilename;
        if (outputFormat === 'jpeg' || outputFormat === 'jpg') {
            newFilename = `${nameWithoutExt}.jpg`;
        } else if (outputFormat === 'png') {
            newFilename = `${nameWithoutExt}.png`;
        } else if (outputFormat === 'webp') {
            newFilename = `${nameWithoutExt}.webp`;
        } else {
            // Keep original extension if format is unknown
            newFilename = originalName;
        }

        downloadBlob(imageData.blob, newFilename);
    });
};

window.clearAllImages = () => {
    uploadedFiles = [];
    processedImages = [];
    fileIdMap.clear();

    // Hide compression settings and image preview sections when no images
    const compressionPanel = document.getElementById('compressionSettingsPanel');
    const imagePreviewSection = document.getElementById('imagePreviewSection');

    if (compressionPanel) compressionPanel.classList.add('d-none');
    if (imagePreviewSection) imagePreviewSection.classList.add('d-none');

    // Show feature sections before rebuilding interface
    showFeatureSections();

    const root = document.getElementById('root');
    root.innerHTML = buildHomeInterface();
    setupUploadEventHandlers();
};

window.openQualityAnalysisModal = openQualityAnalysisModal;

// Remove per-image compression function - compression only via "Compress All"

// Batch processing queue system
const addToCompressionQueue = (fileIndex) => {
    // CRITICAL: Prevent adding already compressed images to the queue
    if (fileIndex >= 0 && fileIndex < uploadedFiles.length) {
        const file = uploadedFiles[fileIndex];

        // Skip if already compressed or processing
        if (file.isCompressed || file._hasBeenCompressed || file._status === 'completed' || file._status === 'compressing') {
            console.log(`Skipping ${file.name} - already compressed or processing`);
            return;
        }

        // Only add uncompressed images to the queue
        if (!compressionQueue.includes(fileIndex)) {
            console.log(`Adding ${file.name} to compression queue`);
            compressionQueue.push(fileIndex);
        }
    }
};

const processCompressionQueue = async () => {
    if (isProcessingQueue || compressionQueue.length === 0) {
        return;
    }

    isProcessingQueue = true;
    const totalToProcess = compressionQueue.length;

    // Update compress all button
    const compressAllBtn = document.getElementById('compressAllImagesBtn');
    if (compressAllBtn) {
        compressAllBtn.disabled = true;
    }

    console.log(`Starting batch compression of ${totalToProcess} images`);

    let processedCount = 0;
    const startTime = Date.now();

    // Process images with optimized concurrency for better performance
    const processBatch = async () => {
        const batchSize = Math.min(3, compressionQueue.length); // Process up to 3 at once
        const promises = [];

        for (let i = 0; i < batchSize && compressionQueue.length > 0; i++) {
            const fileIndex = compressionQueue.shift();
            currentProcessingIndex = fileIndex;

            if (fileIndex >= 0 && fileIndex < uploadedFiles.length) {
                const file = uploadedFiles[fileIndex];

                // Skip if already processed - enhanced check
                if (file.isCompressed || file._hasBeenCompressed || file._status === 'completed' || file._status === 'processing') {
                    console.log(`Skipping ${file.name} in batch - already processed (status: ${file._status})`);
                    processedCount++;
                    continue;
                }

                const promise = (async () => {
                    try {
                        console.log(`Processing image ${processedCount + 1}/${totalToProcess}: ${file.name}`);

                        // Update button progress
                        if (compressAllBtn) {
                            compressAllBtn.innerHTML = `<div class="spinner-border spinner-border-sm me-2" role="status"></div>Compressing... (${processedCount + 1}/${totalToProcess})`;
                        }

                        // Compress this image - ONLY update this specific image's status
                        console.log(`Processing image ${fileIndex} (${file.name}) in queue - isolated processing`);
                        await compressIndividualImageInQueue(file, fileIndex);
                        processedCount++;

                    } catch (error) {
                        console.error('Error compressing image in queue:', file.name, error);
                        updateImageStatus(fileIndex, 'failed', error.message);
                        processedCount++;
                    }
                })();

                promises.push(promise);
            } else {
                processedCount++;
            }
        }

        if (promises.length > 0) {
            await Promise.all(promises);
            // Small delay to prevent UI blocking
            await new Promise(resolve => setTimeout(resolve, 25));
        }

        if (compressionQueue.length > 0) {
            await processBatch();
        }
    };

    await processBatch();

    // Reset processing state
    isProcessingQueue = false;
    currentProcessingIndex = -1;

    // Re-enable compress all button
    if (compressAllBtn) {
        compressAllBtn.disabled = false;
        compressAllBtn.innerHTML = 'Compress All';
    }

    const endTime = Date.now();
    const processingTime = ((endTime - startTime) / 1000).toFixed(1);

    console.log(`Batch compression complete: ${processedCount} images processed in ${processingTime}s`);

    // Calculate and log overall statistics
    const totalOriginalSize = processedImages.reduce((sum, img) => sum + img.originalSize, 0);
    const totalCompressedSize = processedImages.reduce((sum, img) => sum + img.compressedSize, 0);
    const overallReduction = totalOriginalSize > 0 ? ((totalOriginalSize - totalCompressedSize) / totalOriginalSize * 100).toFixed(1) : 0;
    console.log(`Overall size reduction: ${overallReduction}% (${formatFileSize(totalOriginalSize)} → ${formatFileSize(totalCompressedSize)})`);
};

window.compressAllImages = async () => {
    if (uploadedFiles.length === 0) {
        return;
    }

    // Prevent multiple simultaneous compress all operations
    if (isProcessingQueue) {
        console.log('Compression already in progress, skipping');
        return;
    }

    // Clear existing queue
    compressionQueue = [];

    // Add only uncompressed images to queue with enhanced checks
    for (let i = 0; i < uploadedFiles.length; i++) {
        const file = uploadedFiles[i];

        // Enhanced check: only add if truly uncompressed and not processed
        const isAlreadyProcessed = file.isCompressed ||
                                 file._hasBeenCompressed ||
                                 file._status === 'completed' ||
                                 file._status === 'compressing' ||
                                 file._status === 'processing';

        if (!isAlreadyProcessed) {
            console.log(`Adding ${file.name} to compression queue (status: ${file._status})`);
            addToCompressionQueue(i);
        } else {
            console.log(`Skipping ${file.name} - already processed (status: ${file._status}, compressed: ${file.isCompressed}, hasBeenCompressed: ${file._hasBeenCompressed})`);
        }
    }

    if (compressionQueue.length === 0) {
        console.log('All images are already compressed');
        return;
    }

    console.log(`Adding ${compressionQueue.length} images to compression queue`);
    await processCompressionQueue();
};

// Add individual compression function for single images
window.compressSingleImage = async (index) => {
    if (index >= 0 && index < uploadedFiles.length) {
        const file = uploadedFiles[index];

        console.log(`Individual compression requested for ${file.name} - checking status`);

        // Enhanced check to prevent multiple compressions
        const isAlreadyProcessed = file._status === 'compressing' ||
                                 file._status === 'processing' ||
                                 file.isCompressed ||
                                 file._hasBeenCompressed ||
                                 file._status === 'completed';

        if (isAlreadyProcessed) {
            console.log(`Skipping ${file.name} - already processed (status: ${file._status}, compressed: ${file.isCompressed}, hasBeenCompressed: ${file._hasBeenCompressed})`);
            return;
        }

        console.log(`Starting individual compression for ${file.name} (status: ${file._status})`);

        // Prevent interference with bulk operations
        if (isProcessingQueue) {
            console.log(`Bulk compression in progress, skipping individual compression of ${file.name}`);
            return;
        }

        try {
            // Process this image directly without using the queue system
            await compressIndividualImage(file, index);
        } catch (error) {
            console.error(`Error compressing ${file.name}:`, error);
            // Reset status on error
            file._status = 'failed';
            file._hasBeenCompressed = false;
            file.isCompressed = false;
            updateImageStatusStable(index, 'failed', error.message);
        }
    }
};

// Helper function to check if image is ready for compression
const isImageReadyForCompression = (file) => {
    return file && !file.isCompressed && !file._hasBeenCompressed && file._status !== 'compressing' && file._status !== 'completed';
};

// Helper function to reset compression status for recompression
const resetImageCompressionStatus = (file) => {
    if (file) {
        file._status = 'pending';
        file.isCompressed = false; // Reset isCompressed flag
        // Remove from processed images to allow recompression
        processedImages = processedImages.filter(img => img.id !== file._tempId);
    }
};

// Helper function to restore compression settings when returning to home page
const restoreCompressionSettings = () => {
    // Restore quality mode
    const autoRadio = document.getElementById('autoQuality');
    const manualRadio = document.getElementById('manualQuality');
    const manualSection = document.getElementById('manualQualitySection');

    if (autoRadio && manualRadio && manualSection) {
        if (compressionSettings.qualityMode === 'manual') {
            manualRadio.checked = true;
            manualSection.classList.remove('d-none');
        } else {
            autoRadio.checked = true;
            manualSection.classList.add('d-none');
        }
    }

    // Restore quality slider value
    const qualitySlider = document.getElementById('qualitySlider');
    const qualityBadge = document.getElementById('qualityBadge');
    if (qualitySlider && qualityBadge) {
        qualitySlider.value = compressionSettings.quality;
        qualityBadge.textContent = compressionSettings.quality + '%';
    }

    // Restore output format
    const outputFormat = document.getElementById('outputFormat');
    if (outputFormat) {
        outputFormat.value = compressionSettings.outputFormat;
    }
};

// Queue-based individual image compression function
const compressIndividualImageInQueue = async (file, index) => {
    // CRITICAL: Prevent any interference with individual image processing
    if (isProcessingQueue) {
        console.log(`Queue: Processing image ${index} (${file.name}) in ISOLATED queue mode`);
    }

    const qualityModeElement = document.querySelector('input[name="qualityMode"]:checked');
    const qualitySliderElement = document.getElementById('qualitySlider');
    const outputFormatElement = document.getElementById('outputFormat');

    const options = {
        quality: qualityModeElement && qualityModeElement.value === 'manual'
            ? parseInt((qualitySliderElement && qualitySliderElement.value) || '80')
            : 80,
        outputFormat: (outputFormatElement && outputFormatElement.value) || 'original'
    };

    try {
        // CRITICAL: Always use the original file reference, never a compressed version
        let originalFile;
        if (file._originalFile) {
            // Use the stored original file reference
            originalFile = file._originalFile;
            console.log(`Queue: Using stored original file for ${file.name}`);
        } else {
            // First time compression - store the original file reference
            originalFile = file;
            file._originalFile = file;
            console.log(`Queue: Storing original file reference for ${file.name}`);
        }

        // Safety check: ensure we're not compressing an already compressed file
        if (file._hasBeenCompressed && file._status === 'completed') {
            console.log(`Queue: Skipping ${file.name} - already compressed`);
            return;
        }

        // Additional safety: verify we're using the original file, not a compressed version
        if (file !== file._originalFile && file._hasBeenCompressed) {
            console.warn(`Queue WARNING: ${file.name} appears to be a compressed file, using original reference`);
            originalFile = file._originalFile;
        }

        // Update status - no visual blinking, just stable processing state
        file._status = 'compressing';
        debouncedStatusUpdate(index, 'processing');

        const result = await compressImage(originalFile, options);

        const originalPreview = await createImagePreview(originalFile);
        const compressedPreview = await createImagePreview(result.blob);

        const imageData = {
            id: file._tempId,
            name: originalFile.name,
            originalSize: originalFile.size,
            compressedSize: result.blob.size,
            blob: result.blob,
            originalPreview: originalPreview,
            compressedPreview: compressedPreview,
            width: result.width,
            height: result.height,
            originalWidth: result.originalWidth,
            originalHeight: result.originalHeight,
            originalFormat: originalFile.type.split('/')[1].toUpperCase(),
            outputFormat: result.blob.type.split('/')[1].toUpperCase()
        };

        // Remove any existing processed version and add the new one
        processedImages = processedImages.filter(img => img.id !== file._tempId);
        processedImages.push(imageData);

        // Mark file as compressed
        file._hasBeenCompressed = true;
        file._status = 'completed';
        file.isCompressed = true;

        updateImagePreviewWithCompressed(index, imageData);
        updateImageStatusStable(index, 'completed');

        console.log(`Successfully compressed: ${file.name}`);

    } catch (error) {
        console.error('Error processing image:', file.name, error);
        file._status = 'failed';
        updateImageStatusStable(index, 'failed', error.message);
    }
};

// Individual image compression function
const compressIndividualImage = async (file, index) => {
    const qualityModeElement = document.querySelector('input[name="qualityMode"]:checked');
    const qualitySliderElement = document.getElementById('qualitySlider');
    const outputFormatElement = document.getElementById('outputFormat');

    const options = {
        quality: qualityModeElement && qualityModeElement.value === 'manual'
            ? parseInt((qualitySliderElement && qualitySliderElement.value) || '80')
            : 80,
        outputFormat: (outputFormatElement && outputFormatElement.value) || 'original'
    };

    try {
        // Get the file from uploadedFiles array to ensure consistency
        const fileToCompress = uploadedFiles[index];

        // CRITICAL: Always use the original file reference, never a compressed version
        let originalFile;
        if (fileToCompress._originalFile) {
            // Use the stored original file reference
            originalFile = fileToCompress._originalFile;
            console.log(`Using stored original file for ${fileToCompress.name}`);
        } else {
            // First time compression - store the original file reference
            originalFile = fileToCompress;
            fileToCompress._originalFile = fileToCompress;
            console.log(`Storing original file reference for ${fileToCompress.name}`);
        }

        // Enhanced safety check: ensure we're not compressing an already compressed file
        if ((fileToCompress._hasBeenCompressed && fileToCompress._status === 'completed') ||
            fileToCompress._status === 'processing' ||
            (fileToCompress.isCompressed && fileToCompress._status !== 'pending')) {
            console.log(`Skipping ${fileToCompress.name} - already processed (status: ${fileToCompress._status}, compressed: ${fileToCompress.isCompressed})`);
            return;
        }

        // Additional safety: verify we're using the original file, not a compressed version
        if (fileToCompress !== fileToCompress._originalFile && fileToCompress._hasBeenCompressed) {
            console.warn(`WARNING: ${fileToCompress.name} appears to be a compressed file, using original reference`);
            originalFile = fileToCompress._originalFile;
        }

        // Update status - use stable update to prevent blinking
        fileToCompress._status = 'compressing';
        updateImageStatusStable(index, 'processing');

        console.log(`Starting compression of ${fileToCompress.name} using original file:`, {
            originalSize: formatFileSize(originalFile.size),
            originalType: originalFile.type,
            isOriginalFile: originalFile === fileToCompress._originalFile
        });

        const result = await compressImage(originalFile, options);

        // Log compression options for debugging
        console.log(`Compressing ${file.name} with options:`, {
            quality: options.quality,
            outputFormat: options.outputFormat,
            enableResizing: options.enableResizing,
            maxWidth: options.maxWidth,
            maxHeight: options.maxHeight
        });

        // Validate that the output format matches the requested format
        const requestedFormat = options.outputFormat;
        const actualFormat = result.blob.type;
        let expectedMimeType = '';

        switch (requestedFormat) {
            case 'jpg':
                expectedMimeType = 'image/jpeg';
                break;
            case 'png':
                expectedMimeType = 'image/png';
                break;
            case 'webp':
                expectedMimeType = 'image/webp';
                break;
            case 'original':
                expectedMimeType = file.type;
                break;
        }

        if (requestedFormat !== 'original' && actualFormat !== expectedMimeType) {
            console.warn(`Format mismatch: requested ${requestedFormat}, got ${actualFormat}`);
        } else {
            console.log(`Format conversion successful: ${file.type} → ${actualFormat}`);
        }

        const originalPreview = await createImagePreview(originalFile);
        const compressedPreview = await createImagePreview(result.blob);

        const imageData = {
            id: fileToCompress._tempId,
            name: originalFile.name,
            originalSize: originalFile.size,
            compressedSize: result.blob.size,
            blob: result.blob,
            originalPreview: originalPreview,
            compressedPreview: compressedPreview,
            width: result.width,
            height: result.height,
            originalWidth: result.originalWidth,
            originalHeight: result.originalHeight,
            originalFormat: originalFile.type.split('/')[1].toUpperCase(),
            outputFormat: result.blob.type.split('/')[1].toUpperCase()
        };

        // Remove any existing processed version and add the new one
        processedImages = processedImages.filter(img => img.id !== fileToCompress._tempId);
        processedImages.push(imageData);

        // Mark file as compressed - set flags only once
        fileToCompress._hasBeenCompressed = true;
        fileToCompress._status = 'completed';
        fileToCompress.isCompressed = true;

        // Ensure the file is marked as processed to prevent recompression
        console.log(`File ${fileToCompress.name} marked as completed - flags set: compressed=${fileToCompress.isCompressed}, hasBeenCompressed=${fileToCompress._hasBeenCompressed}, status=${fileToCompress._status}`);

        // Force stable completion first
        updateImageStatusStable(index, 'completed');

        // Then update the UI with compressed data
        setTimeout(() => {
            updateImagePreviewWithCompressed(index, imageData);
        }, 50);

    } catch (error) {
        console.error('Error processing image:', originalFile.name, error);
        fileToCompress._status = 'failed';
        updateImageStatusStable(index, 'failed', error.message);
    }
};

const renderImagePreviews = async (files) => {
    const newFiles = Array.from(files).filter(file => {
        // Check if this file is already uploaded by name and size
        const isDuplicate = uploadedFiles.some(existingFile =>
            existingFile.name === file.name && existingFile.size === file.size
        );
        return file.type.startsWith('image/') && !isDuplicate;
    });

    if (newFiles.length === 0) {
        console.log('No new images to process (duplicates filtered out)');
        return;
    }

    console.log(`Processing ${newFiles.length} new image files`);

    newFiles.forEach((file, index) => {
        const tempId = generateId();
        const actualIndex = uploadedFiles.length + index;
        fileIdMap.set(tempId, actualIndex);
        file._tempId = tempId;
        file._status = 'pending';
        file._originalFile = file;
        file._hasBeenCompressed = false;
        file.isCompressed = false;

        console.log(`File ${file.name}: Added to queue, size: ${formatFileSize(file.size)}`);
    });

    // Add the new files to the global array
    uploadedFiles.push(...newFiles);

    if (uploadedFiles.length > 0) {
        hideFeatureSections();
        showCompressionSettings();
        showImagePreviewSection();

        // Force a complete refresh of the preview section to ensure all images are visible
        setTimeout(() => {
            showImagePreviewSection();
            updatePreviewSectionHeader();
        }, 100);

        // Additional update after DOM settling
        setTimeout(() => {
            updatePreviewSectionHeader();
        }, 200);
    }
};

const hideFeatureSections = () => {
    const sectionsToHide = ['heroSection', 'featuresSection', 'howItWorksTitle', 'howItWorksSteps', 'footerSection'];

    sectionsToHide.forEach(sectionId => {
        const section = document.getElementById(sectionId);
        if (section) {
            section.style.transition = 'all 0.4s ease-out';
            section.style.opacity = '0';
            section.style.transform = 'translateY(-20px)';
            section.style.marginBottom = '0';
            section.style.paddingBottom = '0';
            section.style.height = '0';
            section.style.overflow = 'hidden';

            setTimeout(() => {
                section.style.display = 'none';
            }, 400);
        }
    });
};

const showFeatureSections = () => {
    const sectionsToShow = ['heroSection', 'featuresSection', 'howItWorksTitle', 'howItWorksSteps', 'footerSection'];

    sectionsToShow.forEach(sectionId => {
        const section = document.getElementById(sectionId);
        if (section) {
            section.style.display = '';
            section.style.height = 'auto';
            section.style.overflow = '';
            section.style.marginBottom = '';
            section.style.paddingBottom = '';

            // Use setTimeout to ensure the display: '' is applied before the transition
            setTimeout(() => {
                section.style.transition = 'all 0.4s ease-in';
                section.style.opacity = '1';
                section.style.transform = 'translateY(0)';

                // Remove transition after it completes
                setTimeout(() => {
                    section.style.transition = '';
                    section.style.opacity = '';
                    section.style.transform = '';
                }, 400);
            }, 10); // Small delay to allow the display property to take effect
        }
    });
};


const showCompressionSettings = () => {
    const compressionPanel = document.getElementById('compressionSettingsPanel');
    if (compressionPanel) {
        compressionPanel.innerHTML = buildCompressionSettingsPanel();
        compressionPanel.classList.remove('d-none');
        setupCompressionEventHandlers();

        // Scroll to the compression settings panel
        setTimeout(() => {
            compressionPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 600);


    }
};

const showImagePreviewSection = () => {
    const previewSection = document.getElementById('imagePreviewSection');
    if (uploadedFiles.length > 0) {
        // Always rebuild the section to ensure all images are displayed
        previewSection.innerHTML = buildImagePreviewSection();
        setupImagePreviewEventHandlers();
        previewSection.classList.remove('d-none');

        // Force update the header to ensure Download All button is properly displayed
        setTimeout(() => {
            updatePreviewSectionHeader();
        }, 50);
    }
};

const setupImagePreviewEventHandlers = () => {
    const clearAllBtn = document.getElementById('clearAllImagesBtn');
    if (clearAllBtn) {
        clearAllBtn.addEventListener('click', () => {
            clearAllImages();
        });
    }

    const downloadAllBtn = document.getElementById('downloadAllImagesBtn');
    if (downloadAllBtn) {
        downloadAllBtn.addEventListener('click', () => {
            downloadAllImages();
        });
    }
};

const buildImagePreviewCard = (file, index) => {
    const processedImage = processedImages.find(img => img.id === file._tempId);
    const isProcessed = !!processedImage;
    const isCompressing = file._status === 'compressing';
    const isPending = file._status === 'pending';
    const reduction = isProcessed ? calculateReduction(processedImage.originalSize, processedImage.compressedSize) : 0;

    return `
        <div class="col-12" data-file-index="${index}">
            <div class="card border shadow-sm rounded" style="border-color: #e5e7eb; transition: all 0.3s ease;">
                <div class="card-body p-3">
                    <!-- File Info Section -->
                    <div class="mb-3">
                        <div class="d-flex align-items-start justify-content-between mb-2">
                            <div class="flex-grow-1 me-2" style="min-width: 0;">
                                <h6 class="fw-semibold mb-1 text-dark text-truncate">${file.name}</h6>
                                <!-- size/info intentionally hidden on preview cards per mobile/UX request -->
                                <p class="text-muted mb-0 small file-info" style="display:none;"></p>
                            </div>

                        </div>
                    </div>

                    <!-- Action Buttons Section -->
                    <div class="mb-3 action-buttons-container">
                        ${isProcessed ? `
                            <div class="d-flex gap-2 mb-2">
                                <button type="button" class="btn btn-outline-primary btn-sm flex-fill py-2" onclick="openQualityAnalysisModal('${processedImage.id}')" style="min-height: 44px;">
                                    <i class="bi bi-eye"></i>
                                    <span class="d-none d-sm-inline ms-1">See Difference</span>
                                </button>
                                <button type="button" class="btn btn-primary btn-sm flex-fill py-2" onclick="downloadImageById('${processedImage.id}')" style="min-height: 44px;">
                                    <i class="bi bi-download"></i>
                                    <span class="d-none d-sm-inline ms-1">Download</span>
                                </button>
                            </div>
                            <div class="d-flex gap-2">
                                <button type="button" class="btn btn-outline-secondary btn-sm flex-fill py-2" onclick="recompressImageByIndex(${index})" style="min-height: 44px;">
                                    <i class="bi bi-arrow-clockwise"></i>
                                    <span class="d-none d-sm-inline ms-1">Recompress</span>
                                </button>
                                <button type="button" class="btn btn-outline-danger btn-sm flex-fill py-2" onclick="removeImageByIndex(${index})" style="min-height: 44px;">
                                    <i class="bi bi-x"></i>
                                    <span class="d-none d-sm-inline ms-1">Remove</span>
                                </button>
                            </div>
                        ` : `
                            <div class="d-flex gap-2">
                                <button type="button" class="btn btn-primary btn-sm flex-fill py-2" onclick="compressSingleImage(${index})" style="min-height: 44px;">
                                    <i class="bi bi-gear"></i>
                                    <span class="d-none d-sm-inline ms-1">Compress</span>
                                </button>
                                <button type="button" class="btn btn-outline-danger btn-sm flex-fill py-2" onclick="removeImageByIndex(${index})" style="min-height: 44px;">
                                    <i class="bi bi-x"></i>
                                    <span class="d-none d-sm-inline ms-1">Remove</span>
                                </button>
                            </div>
                        `}
                    </div>

                    <!-- Image Previews Section -->
                    <div class="row g-3">
                        <!-- Original Image -->
                        <div class="col-12 col-md-6">
                            <div class="text-center">
                                <div class="mb-2">
                                    <span class="badge bg-primary mb-2">Original</span>
                                </div>
                                <div class="position-relative rounded overflow-hidden border" style="background-color: #f8f9fa; transition: all 0.3s ease;">
                                    <img src="${URL.createObjectURL(file)}" class="img-fluid" alt="Original Image" style="max-height: 200px; object-fit: contain;">
                                    <div class="position-absolute bottom-0 end-0 m-2">
                                        <span class="badge bg-dark">${formatFileSize(file.size)}</span>
                                    </div>
                                </div>
                            </div>
                        </div>
                        <!-- Compressed Image -->
                        <div class="col-12 col-md-6">
                            <div class="text-center">
                                <div class="mb-2">
                                    ${isProcessed ? `
                                        <span class="badge bg-success mb-2">Compressed</span>` : `
                                        <span class="badge bg-secondary mb-2">Not Compressed</span>
                                    `}
                                </div>
                                <div class="position-relative rounded overflow-hidden border" style="background-color: #f8f9fa; transition: all 0.3s ease;">
                                    ${isProcessed ? `
                                        <img src="${URL.createObjectURL(processedImage.blob)}" class="img-fluid" style="max-height: 200px; object-fit: contain; width: 100%; transition: transform 0.3s ease;" alt="Compressed">
                                        <div class="position-absolute bottom-0 end-0 m-2">
                                            <span class="badge bg-dark">${formatFileSize(processedImage.compressedSize)}</span>
                                        </div>
                                        <div class="position-absolute top-0 end-0 m-2">
                                            <span class="badge bg-success">-${Math.round(reduction)}%</span>
                                        </div>
                                    ` : `
                                        <div class="d-flex align-items-center justify-content-center flex-column" style="height: 200px;">
                                            <i class="bi bi-gear text-muted mb-2" style="font-size: 2rem;"></i>
                                            <span class="text-muted">Ready to compress</span>
                                        </div>
                                    `}
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `;
};

const buildImagePreviewSection = () => {
    const totalSize = uploadedFiles.reduce((acc, file) => acc + file.size, 0);
    const totalCompressedSize = processedImages.reduce((acc, img) => acc + img.compressedSize, 0);
    const processedCount = processedImages.length;

    return `
        <div class="row justify-content-center mb-5">
            <div class="col-12 col-lg-10">
                <div class="card border-0 shadow-sm rounded" style="background-color: #ffffff; transition: all 0.3s ease;">
                    <div class="card-body p-3 p-md-4">
                        <div class="d-flex flex-column flex-lg-row justify-content-between align-items-start align-items-lg-center mb-4">
                            <div class="mb-3 mb-lg-0 flex-grow-1">
                                <h5 class="fw-bold mb-2 text-dark">Your Images</h5>
                                <div class="summary-text d-flex flex-column flex-md-row align-items-start align-items-md-center gap-2">
                                    <span class="fw-semibold text-dark">
                                        ${uploadedFiles.length} image${uploadedFiles.length > 1 ? 's' : ''} • ${formatFileSize(totalSize)} total
                                        ${processedCount > 0 ? ` <span class="text-success savings-arrow">→</span> ${formatFileSize(totalCompressedSize)} (${processedCount}/${uploadedFiles.length})` : ''}
                                    </span>
                                    ${processedCount > 1 ? `
                                        <button type="button" class="btn btn-success btn-sm d-md-inline d-lg-none" id="downloadAllImagesBtn" style="background-color: #28a745; border-color: #28a745; min-height: 36px; padding: 0.375rem 0.75rem; font-size: 0.875rem;">
                                            <i class="bi bi-download me-1"></i>Download All (${processedCount})
                                        </button>
                                    ` : ''}
                                </div>
                            </div>
                            <div class="d-flex gap-2 flex-shrink-0">
                                ${processedCount > 1 ? `
                                    <button type="button" class="btn btn-success btn-sm toolbar-btn d-none d-lg-block" id="downloadAllImagesBtn" style="background-color: #28a745; border-color: #28a745; min-height: 44px; min-width: 140px; max-width: 180px;">
                                        <i class="bi bi-download me-1"></i>Download All (${processedCount})
                                    </button>
                                ` : ''}
                                <button type="button" class="btn btn-outline-danger btn-sm toolbar-btn" id="clearAllImagesBtn" style="color: #dc3545; border-color: #dc3545; min-height: 44px; min-width: 100px; max-width: 140px;">
                                    <i class="bi bi-trash me-1"></i>Clear All
                                </button>
                            </div>
                        </div>

                        <div class="row g-3">
                            ${uploadedFiles.map((file, index) => buildImagePreviewCard(file, index)).join('')}
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `;
};

const setupCompressionEventHandlers = () => {
    const autoRadio = document.getElementById('autoQuality');
    const manualRadio = document.getElementById('manualQuality');
    const manualSection = document.getElementById('manualQualitySection');
    const qualitySlider = document.getElementById('qualitySlider');
    const qualityBadge = document.getElementById('qualityBadge');

    if (autoRadio && manualRadio && manualSection) {
        const toggleManualSection = () => {
            if (manualRadio.checked) {
                manualSection.classList.remove('d-none');
                compressionSettings.qualityMode = 'manual';
            } else {
                manualSection.classList.add('d-none');
                compressionSettings.qualityMode = 'auto';
            }
            saveCurrentState(); // Save settings when changed
        };

        autoRadio.addEventListener('change', toggleManualSection);
        manualRadio.addEventListener('change', toggleManualSection);
    }

    if (qualitySlider && qualityBadge) {
        qualitySlider.addEventListener('input', (e) => {
            qualityBadge.textContent = e.target.value + '%';
            compressionSettings.quality = parseInt(e.target.value);
            saveCurrentState(); // Save settings when changed
        });
    }

    // Update compression settings when values change
    const outputFormat = document.getElementById('outputFormat');
    if (outputFormat) {
        outputFormat.addEventListener('change', (e) => {
            compressionSettings.outputFormat = e.target.value;
            saveCurrentState(); // Save settings when changed
        });
    }

    // Compress All button handler
    const compressAllBtn = document.getElementById('compressAllImagesBtn');
    if (compressAllBtn) {
        compressAllBtn.addEventListener('click', async () => {
            await compressAllImages();
        });
    }
};

// Debounced status update to prevent multiple rapid updates
const debouncedStatusUpdate = (fileIndex, status, errorMessage = null) => {
    const key = `${fileIndex}-${status}`;

    // Clear existing timeout for this file/status combination
    if (statusUpdateTimeouts.has(key)) {
        clearTimeout(statusUpdateTimeouts.get(key));
    }

    // Set new timeout
    const timeoutId = setTimeout(() => {
        updateImageStatusStable(fileIndex, status, errorMessage);
        statusUpdateTimeouts.delete(key);
    }, STATUS_UPDATE_DELAY);

    statusUpdateTimeouts.set(key, timeoutId);
};

// Create a stable processing state without overlays - just update content
const createStableProcessingOverlay = (index) => {
    const fileCard = document.querySelector(`[data-file-index="${index}"]`);
    if (!fileCard) return;

    console.log(`Creating stable processing state for image ${index}`);

    // Simply mark as processing without any visual manipulation
    fileCard.setAttribute('data-processing-stable', 'true');
    fileCard.setAttribute('data-processing-index', index);

    // Find the compressed section and update its content to show processing
    const compressedCol = fileCard.querySelector('.col-12.col-md-6:last-child');
    if (compressedCol) {
        // Store original content if not already stored
        if (!compressedCol.dataset.originalContent) {
            compressedCol.dataset.originalContent = compressedCol.innerHTML;
        }

        // Update content to show processing state without any transitions
        compressedCol.innerHTML = `
            <div class="text-center">
                <div class="mb-2">
                    <span class="badge bg-warning mb-2">Processing...</span>
                </div>
                <div class="position-relative rounded overflow-hidden border" style="background-color: #f8f9fa;">
                    <div class="d-flex align-items-center justify-content-center flex-column" style="height: 200px;">
                        <div class="spinner-border text-primary mb-2" role="status">
                            <span class="visually-hidden">Processing...</span>
                        </div>
                        <span class="text-muted">Processing...</span>
                    </div>
                </div>
            </div>
        `;
    }

    // Disable buttons during processing
    const buttons = fileCard.querySelectorAll('button');
    buttons.forEach(btn => {
        btn.disabled = true;
        btn.dataset.wasDisabled = 'true';
    });

    return true;
};

// Stable status update that doesn't manipulate CSS properties
const updateImageStatusStable = (fileIndex, status, errorMessage = null) => {
    const fileCard = document.querySelector(`[data-file-index="${fileIndex}"]`);
    if (!fileCard) {
        console.log(`Warning: Could not find file card for index ${fileIndex}`);
        return;
    }

    console.log(`Updating status for image ${fileIndex} to ${status} - COMPLETE ISOLATION`);

    // Clear any existing timeout for this image
    const timeoutKey = `status-${fileIndex}`;
    if (statusUpdateTimeouts.has(timeoutKey)) {
        clearTimeout(statusUpdateTimeouts.get(timeoutKey));
        statusUpdateTimeouts.delete(timeoutKey);
    }

    if (status === 'processing') {
        // Create stable processing state without CSS manipulation
        createStableProcessingOverlay(fileIndex);
        console.log(`Image ${fileIndex} UI frozen during processing`);

        // Set a safety timeout to prevent stuck processing state
        const safetyTimeout = setTimeout(() => {
            console.warn(`Safety timeout triggered for image ${fileIndex} - forcing completion`);
            forceCompletionState(fileIndex);
        }, 30000);

        statusUpdateTimeouts.set(timeoutKey, safetyTimeout);

    } else if (status === 'completed') {
        // Clear safety timeout
        if (statusUpdateTimeouts.has(timeoutKey)) {
            clearTimeout(statusUpdateTimeouts.get(timeoutKey));
            statusUpdateTimeouts.delete(timeoutKey);
        }

        // Restore normal state
        forceCompletionState(fileIndex);
        console.log(`Image ${fileIndex} UI unfrozen, showing final result`);

        // Update preview section header
        setTimeout(() => {
            updatePreviewSectionHeader();
        }, 100);

    } else if (status === 'failed') {
        // Clear safety timeout
        if (statusUpdateTimeouts.has(timeoutKey)) {
            clearTimeout(statusUpdateTimeouts.get(timeoutKey));
            statusUpdateTimeouts.delete(timeoutKey);
        }

        // Restore normal state
        forceCompletionState(fileIndex);
        console.log(`Image ${fileIndex} compression failed: ${errorMessage}`);

        // Reset file status to allow retry
        const file = uploadedFiles[fileIndex];
        if (file) {
            file._status = 'pending';
            file._hasBeenCompressed = false;
            file.isCompressed = false;
        }
    }
};

// Helper function to restore normal state without CSS manipulation
const forceCompletionState = (fileIndex) => {
    const fileCard = document.querySelector(`[data-file-index="${fileIndex}"]`);
    if (!fileCard) return;

    // Remove processing attributes
    fileCard.removeAttribute('data-processing-stable');
    fileCard.removeAttribute('data-processing-index');

    // Restore disabled buttons
    const buttons = fileCard.querySelectorAll('button[data-was-disabled="true"]');
    buttons.forEach(btn => {
        btn.disabled = false;
        btn.removeAttribute('data-was-disabled');
    });

    // If we have stored original content, restore it (for failed cases)
    const compressedCol = fileCard.querySelector('.col-12.col-md-6:last-child');
    if (compressedCol && compressedCol.dataset.originalContent && !processedImages.find(img => img.id === uploadedFiles[fileIndex]?._tempId)) {
        compressedCol.innerHTML = compressedCol.dataset.originalContent;
        delete compressedCol.dataset.originalContent;
    }

    console.log(`Force completion applied to image ${fileIndex}`);
};

const updateImageStatus = (fileIndex, status, errorMessage = null) => {
    const fileCard = document.querySelector(`[data-file-index="${fileIndex}"]`);
    if (!fileCard) return;

    // Remove all compression state classes first
    fileCard.classList.remove('compressing-blink', 'recompressing', 'processing');

    // Add stable processing state - NO VISUAL CHANGES
    if (status === 'processing') {
        fileCard.classList.add('processing');
        // Force complete stability with important declarations
        fileCard.style.setProperty('transform', 'none', 'important');
        fileCard.style.setProperty('transition', 'none', 'important');
        fileCard.style.setProperty('animation', 'none', 'important');
        fileCard.style.setProperty('opacity', '1', 'important');
        fileCard.style.setProperty('visibility', 'visible', 'important');
        fileCard.style.setProperty('filter', 'none', 'important');
        fileCard.style.setProperty('box-shadow', 'inherit', 'important');
    } else {
        // Remove processing state without restoring animations
        fileCard.style.removeProperty('transform');
        fileCard.style.removeProperty('transition');
        fileCard.style.removeProperty('animation');
        fileCard.style.removeProperty('opacity');
        fileCard.style.removeProperty('visibility');
        fileCard.style.removeProperty('filter');
        fileCard.style.removeProperty('box-shadow');
    }

    const statusBadge = fileCard.querySelector('.preview-status');
    if (!statusBadge) return;

    switch (status) {
        case 'processing':
            statusBadge.className = 'badge preview-status bg-warning';
            statusBadge.textContent = 'Processing...';
            statusBadge.style.display = '';
            break;
        case 'completed':
            // hide the status badge when completed per UX request
            statusBadge.style.display = 'none';
            break;
        case 'failed':
            statusBadge.className = 'badge preview-status bg-danger';
            statusBadge.textContent = errorMessage ? `Failed` : 'Failed';
            statusBadge.title = errorMessage || '';
            statusBadge.style.display = '';
            break;
    }
};

const resetImagePreviewToLoading = (index) => {
    const fileCard = document.querySelector(`[data-file-index="${index}"]`);
    if (!fileCard) return;

    // COMPLETELY LOCK ALL VISUAL CHANGES - NO BLINKING WHATSOEVER
    const lockVisualStability = (element) => {
        element.style.setProperty('transition', 'none', 'important');
        element.style.setProperty('animation', 'none', 'important');
        element.style.setProperty('transform', 'none', 'important');
        element.style.setProperty('opacity', '1', 'important');
        element.style.setProperty('visibility', 'visible', 'important');
        element.style.setProperty('filter', 'none', 'important');
        element.style.setProperty('box-shadow', 'inherit', 'important');
        element.style.setProperty('will-change', 'auto', 'important');
        element.style.setProperty('backface-visibility', 'visible', 'important');
    };

    // Lock the entire card and all its children BEFORE any changes
    lockVisualStability(fileCard);
    const allElements = fileCard.querySelectorAll('*');
    allElements.forEach(lockVisualStability);

    // Keep visual appearance completely stable - NO CHANGES to card itself
    fileCard.classList.remove('compressing-blink', 'recompressing');
    fileCard.classList.add('processing');

    // Lock the compressed column before updating
    const compressedCol = fileCard.querySelector('.col-12.col-md-6:last-child');
    if (compressedCol) {
        lockVisualStability(compressedCol);

        // Minimal update - only change the compressed preview content with NO transitions
        compressedCol.innerHTML = `
            <div class="text-center" style="transition: none !important; animation: none !important;">
                <div class="mb-2">
                    <span class="badge bg-warning mb-2" style="transition: none !important; animation: none !important;">Processing...</span>
                </div>
                <div class="position-relative rounded overflow-hidden border" style="background-color: #f8f9fa; transition: none !important; animation: none !important;">
                    <div class="d-flex align-items-center justify-content-center flex-column" style="height: 200px; transition: none !important; animation: none !important;">
                        <span class="text-muted" style="transition: none !important; animation: none !important;">Processing...</span>
                    </div>
                </div>
            </div>
        `;

        // Lock all new elements after update
        const newElements = compressedCol.querySelectorAll('*');
        newElements.forEach(lockVisualStability);
    }

    // Disable action buttons during processing
    const buttonContainer = fileCard.querySelector('.d-grid.gap-2.mb-3');
    if (buttonContainer) {
        const buttons = buttonContainer.querySelectorAll('button');
        buttons.forEach(btn => {
            btn.disabled = true;
            lockVisualStability(btn);
        });
    }
};

const updateCompressionSettingsDisplay = () => {
    // Update compression settings display when files are added/removed
    const compressionPanel = document.getElementById('compressionSettingsPanel');
    if (compressionPanel && uploadedFiles.length > 0) {
        compressionPanel.innerHTML = buildCompressionSettingsPanel();
        setupCompressionEventHandlers();
    }
};

const updateCompressionStatusDisplay = () => {
    // Update any status displays for compression progress
    const processedCount = processedImages.length;
    const totalCount = uploadedFiles.length;

    // Update any progress indicators or status text if they exist
    const statusElements = document.querySelectorAll('.compression-status');
    statusElements.forEach(element => {
        element.textContent = `${processedCount}/${totalCount} images compressed`;
    });
};

const updatePreviewSectionHeader = () => {
    const totalSize = uploadedFiles.reduce((acc, file) => acc + file.size, 0);
    const totalCompressedSize = processedImages.reduce((acc, img) => acc + img.compressedSize, 0);
    const processedCount = processedImages.length;

    // Check if preview section exists
    const previewSection = document.getElementById('imagePreviewSection');
    if (!previewSection || previewSection.classList.contains('d-none')) {
        return;
    }

    // Update summary text
    const summaryText = document.querySelector('#imagePreviewSection .summary-text span');
    if (summaryText) {
        summaryText.innerHTML = `
            ${uploadedFiles.length} image${uploadedFiles.length > 1 ? 's' : ''} • ${formatFileSize(totalSize)} total
            ${processedCount > 0 ? ` <span class="text-success savings-arrow">→</span> ${formatFileSize(totalCompressedSize)} (${processedCount}/${uploadedFiles.length})` : ''}
        `;
    }

    // Find and update existing toolbar buttons
    const toolbarContainer = document.querySelector('#imagePreviewSection .d-flex.gap-2.flex-shrink-0');

    if (toolbarContainer) {
        // Clear existing buttons
        toolbarContainer.innerHTML = '';

        // Always add both buttons in same row
        if (processedCount > 1) {
            const downloadBtn = document.createElement('button');
            downloadBtn.type = 'button';
            downloadBtn.className = 'btn btn-success btn-sm toolbar-btn';
            downloadBtn.id = 'downloadAllImagesBtn';
            downloadBtn.style.cssText = 'background-color: #28a745; border-color: #28a745; min-height: 44px; min-width: 140px; flex-shrink: 0;';
            downloadBtn.innerHTML = `<i class="bi bi-download me-1"></i>Download All (${processedCount})`;
            downloadBtn.addEventListener('click', () => downloadAllImages());
            toolbarContainer.appendChild(downloadBtn);
        }

        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'btn btn-outline-danger btn-sm toolbar-btn';
        clearBtn.id = 'clearAllImagesBtn';
        clearBtn.style.cssText = 'color: #dc3545; border-color: #dc3545; min-height: 44px; min-width: 100px; flex-shrink: 0;';
        clearBtn.innerHTML = `<i class="bi bi-trash me-1"></i>Clear All`;
        clearBtn.addEventListener('click', () => clearAllImages());
        toolbarContainer.appendChild(clearBtn);
    }

    // Remove mobile-specific buttons since we want them all in top row
    const mobileContainer = document.querySelector('#imagePreviewSection .summary-text');
    if (mobileContainer) {
        const existingMobileBtn = mobileContainer.querySelector('#downloadAllImagesBtn');
        if (existingMobileBtn) {
            existingMobileBtn.remove();
        }
    }
};

const updateDownloadAllButtonState = () => {
    const downloadAllBtns = document.querySelectorAll('#downloadAllImagesBtn');
    const hasMultipleCompressedImages = processedImages.length > 1;

    downloadAllBtns.forEach(btn => {
        btn.disabled = !hasMultipleCompressedImages;
        btn.style.opacity = hasMultipleCompressedImages ? '1' : '0.6';
    });
};

const updateImagePreviewWithCompressed = (index, imageData) => {
    // Find the specific image card and update only its compressed section
    const fileCard = document.querySelector(`[data-file-index="${index}"]`);
    if (!fileCard) return;

    // Remove any processing attributes
    fileCard.removeAttribute('data-processing-stable');
    fileCard.removeAttribute('data-processing-index');

    const reduction = calculateReduction(imageData.originalSize, imageData.compressedSize);

    // Update compressed image preview with clean content replacement
    const compressedCol = fileCard.querySelector('.col-12.col-md-6:last-child');
    if (compressedCol) {
        // Clear any stored original content since we're updating with compressed result
        delete compressedCol.dataset.originalContent;

        compressedCol.innerHTML = `
            <div class="text-center">
                <div class="mb-2">
                    <span class="badge bg-success mb-2">Compressed</span>
                </div>
                <div class="position-relative rounded overflow-hidden border" style="background-color: #f8f9fa;">
                    <img src="${imageData.compressedPreview}" class="img-fluid" style="max-height: 200px; object-fit: contain; width: 100%;" alt="Compressed">
                    <div class="position-absolute bottom-0 end-0 m-2">
                        <span class="badge bg-dark">${formatFileSize(imageData.compressedSize)}</span>
                    </div>
                    <div class="position-absolute top-0 end-0 m-2">
                        <span class="badge bg-success">-${Math.round(reduction)}%</span>
                    </div>
                </div>
            </div>
        `;
    }

    // Update action buttons with clean replacement - prevent duplicate buttons
    const buttonContainer = fileCard.querySelector('.action-buttons-container');
    if (buttonContainer) {
        // Only update if buttons don't already exist to prevent duplicates
        const existingButtons = buttonContainer.querySelector('[onclick*="openQualityAnalysisModal"]');
        if (!existingButtons) {
            buttonContainer.innerHTML = `
                <div class="d-flex gap-2 mb-2">
                    <button type="button" class="btn btn-outline-primary btn-sm flex-fill py-2" onclick="openQualityAnalysisModal('${imageData.id}')" style="min-height: 44px;">
                        <i class="bi bi-eye"></i>
                        <span class="d-none d-sm-inline ms-1">See Difference</span>
                    </button>
                    <button type="button" class="btn btn-primary btn-sm flex-fill py-2" onclick="downloadImageById('${imageData.id}')" style="min-height: 44px;">
                        <i class="bi bi-download"></i>
                        <span class="d-none d-sm-inline ms-1">Download</span>
                    </button>
                </div>
                <div class="d-flex gap-2">
                    <button type="button" class="btn btn-outline-secondary btn-sm flex-fill py-2" onclick="recompressImageByIndex(${index})" style="min-height: 44px;">
                        <i class="bi bi-arrow-clockwise"></i>
                        <span class="d-none d-sm-inline ms-1">Recompress</span>
                    </button>
                    <button type="button" class="btn btn-outline-danger btn-sm flex-fill py-2" onclick="removeImageByIndex(${index})" style="min-height: 44px;">
                        <i class="bi bi-x"></i>
                        <span class="d-none d-sm-inline ms-1">Remove</span>
                    </button>
                </div>
            `;
        }
    }

    // Update header stats
    updatePreviewSectionHeader();
};


const setupUploadEventHandlers = () => {
    const dropzone = document.getElementById('uploadZone');
    const fileInput = document.getElementById('fileInput');
    const folderInput = document.getElementById('folderInput');
    const chooseFilesBtn = document.getElementById('chooseFilesBtn');
    const uploadFolderBtn = document.getElementById('uploadFolderBtn');
    const googleDriveBtn = document.getElementById('googleDriveBtn');
    const dropboxBtn = document.getElementById('dropboxBtn');
    const dragOverlay = document.getElementById('dragOverlay');

    // Setup navigation first (always available)
    const homeLink = document.getElementById('homeLink');
    const aboutLink = document.getElementById('aboutLink');

    if (homeLink) {
        homeLink.addEventListener('click', (e) => {
            e.preventDefault();
            showHomePage();
        });
    }

    if (aboutLink) {
        aboutLink.addEventListener('click', (e) => {
            e.preventDefault();
            showAboutPage();
        });
    }

    // Early return if essential upload elements are missing (but navigation still works)
    if (!dropzone || !fileInput || !folderInput || !chooseFilesBtn || !uploadFolderBtn) {
        console.log('Upload elements not found - navigation only mode');
        return;
    }

    const openFilePicker = (inputElement) => {
        if (isFilePickerOpen) return;
        isFilePickerOpen = true;
        inputElement.click();
        setTimeout(() => { isFilePickerOpen = false; }, 500);
    };

    // Process files after they are selected or dropped
    const processFiles = async (files) => {
        const imageFiles = Array.from(files).filter(file => file.type.startsWith('image/'));
        if (imageFiles.length > 0) {
            // Store files directly without cloning to preserve original references
            const processedFiles = imageFiles.map(file => {
                // Store the original file directly and mark it as the original
                file._originalFile = file; // Mark this file as the original
                file._status = 'pending'; // Set initial status
                file._hasBeenCompressed = false; // Track compression state
                file.isCompressed = false; // Add isCompressed flag

                console.log(`File uploaded: ${file.name}, size: ${formatFileSize(file.size)}, type: ${file.type}`);
                return file;
            });
            await renderImagePreviews(processedFiles);
        }
    };

    if (fileInput) {
        fileInput.addEventListener('change', async (e) => {
            await processFiles(e.target.files);
            // Always reset the input value to allow selecting the same file again
            e.target.value = '';
        });
    }

    if (folderInput) {
        folderInput.addEventListener('change', async (e) => {
            await processFiles(e.target.files);
            // Always reset the input value to allow selecting the same folder again
            e.target.value = '';
        });
    }

    if (chooseFilesBtn) {
        chooseFilesBtn.addEventListener('click', (e) => {
            e.preventDefault();
            openFilePicker(fileInput);
        });
    }

    if (uploadFolderBtn) {
        uploadFolderBtn.addEventListener('click', (e) => {
            e.preventDefault();
            openFilePicker(folderInput);
        });
    }

    // Cloud storage buttons
    if (googleDriveBtn) {
        googleDriveBtn.addEventListener('click', () => {
            openGoogleDrivePicker();
        });
    }

    if (dropboxBtn) {
        dropboxBtn.addEventListener('click', () => {
            openDropboxChooser();
        });
    }

    // Dropzone event listeners
    if (dropzone) {
        dropzone.addEventListener('click', (e) => {
            // Only trigger file picker if the click is directly on the dropzone or its children
            if (e.target === dropzone || e.target.closest('#uploadZone .card-body')) {
                openFilePicker(fileInput);
            }
        });

        dropzone.addEventListener('dragover', (e) => {
            e.preventDefault(); // Necessary to allow dropping
            e.stopPropagation();
            dropzone.style.borderColor = '#3b82f6';
            dropzone.style.backgroundColor = 'rgba(59, 130, 246, 0.05)';
            if (dragOverlay) {
                dragOverlay.classList.remove('d-none');
                dragOverlay.classList.add('d-flex');
            }
        });

        dropzone.addEventListener('dragleave', (e) => {
            e.preventDefault();
            e.stopPropagation();
            // Check if the related target is outside the dropzone to avoid flickering
            if (!dropzone.contains(e.relatedTarget)) {
                dropzone.style.borderColor = '#d1d5db';
                dropzone.style.backgroundColor = 'transparent';
                if (dragOverlay) {
                    dragOverlay.classList.add('d-none');
                    dragOverlay.classList.remove('d-flex');
                }
            }
        });

        dropzone.addEventListener('drop', async (e) => {
            e.preventDefault(); // Prevent default browser handling
            e.stopPropagation();
            dropzone.style.borderColor = '#d1d5db';
            dropzone.style.backgroundColor = 'transparent';
            if (dragOverlay) {
                dragOverlay.classList.add('d-none');
                dragOverlay.classList.remove('d-flex');
            }

            const files = e.dataTransfer.files;
            if (files.length > 0) {
                await processFiles(files);
            }
            // Always reset both file inputs to allow selecting the same files again
            if (fileInput) fileInput.value = '';
            if (folderInput) folderInput.value = '';
        });
    }
};

// Function to replace emoji with person image
const replaceEmojiWithPersonImage = () => {
    // This function can be used to replace emojis with person images if needed
    // Currently just a placeholder to prevent console errors
    try {
        const allSpans = document.querySelectorAll('span');
        allSpans.forEach(span => {
            if (span.textContent && span.textContent.includes('❤️')) {
                // Keep the heart emoji as is - it's part of the design
            }
        });
    } catch (error) {
        // Silently handle any selector errors
        console.log('Emoji replacement skipped');
    }
};

// Main Application Initialization
document.addEventListener('DOMContentLoaded', () => {
    // Load saved settings first
    loadSavedState();

    const root = document.getElementById('root');
    if (root) {
        root.innerHTML = buildHomeInterface();
        setupUploadEventHandlers();
        replaceEmojiWithPersonImage();

        // Only set interval if the function exists
        if (typeof replaceEmojiWithPersonImage === 'function') {
            setInterval(replaceEmojiWithPersonImage, 2000);
        }
    }

    // Mobile back button handling with "tap again to exit"
    let backPressedOnce = false;
    window.addEventListener('popstate', (event) => {
        // Check if we're on the home page and no modals are open
        const modal = document.getElementById('qualityAnalysisModal');
        const isModalOpen = modal && modal.classList.contains('show');
        const isHomePage = window.location.pathname === '/' || window.location.pathname === '/index.html';

        if (isHomePage && !isModalOpen) {
            if (backPressedOnce) {
                // Second tap - allow exit
                return;
            }

            // First tap - show message and prevent exit
            backPressedOnce = true;

            // Show toast notification
            const toast = document.createElement('div');
            toast.style.cssText = `
                position: fixed;
                bottom: 20px;
                left: 50%;
                transform: translateX(-50%);
                background: #1f2937;
                color: white;
                padding: 12px 24px;
                border-radius: 8px;
                z-index: 10000;
                font-size: 14px;
                box-shadow: 0 4px 12px rgba(0,0,0,0.3);
            `;
            toast.textContent = 'Tap again to exit';
            document.body.appendChild(toast);

            // Reset after 2 seconds
            setTimeout(() => {
                backPressedOnce = false;
                if (document.body.contains(toast)) {
                    document.body.removeChild(toast);
                }
            }, 2000);

            // Add history entry to prevent exit
            history.pushState({ preventExit: true }, '', location.href);
        }
    });
});

// Global zoom level variable
let currentZoom = 1;

// Update zoom display function to handle both desktop and mobile
function updateZoom() {
    console.log('updateZoom called with zoom level:', currentZoom);
    
    // Check all possible image elements that might exist
    const zoomLevel = document.getElementById('zoomLevel');
    const zoomLevelMobile = document.getElementById('zoomLevelMobile');
    
    // Also check for any images in the modal or other containers
    const pageImages = document.querySelectorAll('img');
    console.log('All images found on page:', pageImages.length);
    pageImages.forEach((img, index) => {
        console.log(`Image ${index}:`, {
            id: img.id,
            src: img.src.substring(0, 50) + '...',
            visible: img.offsetWidth > 0 && img.offsetHeight > 0
        });
    });

    // Apply zoom specifically to original and compressed images with size matching
    const originalImage = document.getElementById('originalImage');
    const compressedImage = document.getElementById('compressedImage');

    console.log('Target images:', { 
        originalImage: !!originalImage, 
        compressedImage: !!compressedImage,
        originalVisible: originalImage ? (originalImage.offsetWidth > 0 && originalImage.offsetHeight > 0) : false,
        compressedVisible: compressedImage ? (compressedImage.offsetWidth > 0 && compressedImage.offsetHeight > 0) : false
    });
    
    if (originalImage && compressedImage) {
        // Wait for images to load if they haven't yet
        const waitForImages = () => {
            if (originalImage.naturalWidth === 0 || compressedImage.naturalWidth === 0) {
                setTimeout(waitForImages, 100);
                return;
            }
            
            // Get the natural dimensions of both images
            const originalNaturalWidth = originalImage.naturalWidth;
            const originalNaturalHeight = originalImage.naturalHeight;
            const compressedNaturalWidth = compressedImage.naturalWidth;
            const compressedNaturalHeight = compressedImage.naturalHeight;
            
            console.log('Image dimensions:', {
                original: { width: originalNaturalWidth, height: originalNaturalHeight },
                compressed: { width: compressedNaturalWidth, height: compressedNaturalHeight }
            });
            
            // Calculate the container dimensions
            const container = document.querySelector('.split-view-container');
            if (!container) return;
            
            const containerWidth = container.offsetWidth * 0.9; // 90% of container
            const containerHeight = container.offsetHeight * 0.9; // 90% of container
            
            // Calculate scale to fit both images at the same display size
            const originalScale = Math.min(containerWidth / originalNaturalWidth, containerHeight / originalNaturalHeight);
            const compressedScale = Math.min(containerWidth / compressedNaturalWidth, containerHeight / compressedNaturalHeight);
            
            // Use the smaller scale to ensure both images fit and appear the same size
            let baseScale = Math.min(originalScale, compressedScale);
            
            // For modal, completely override the base scale calculation
            const modalContainer = document.querySelector('#qualityAnalysisModal .split-view-container');
            if (modalContainer) {
                // In modal, use a fixed base scale that ensures 100% zoom shows properly
                // Calculate what scale would make the image fill about 70% of container
                const targetFillRatio = 0.7;
                const targetScale = Math.min(
                    (containerWidth * targetFillRatio) / Math.max(originalNaturalWidth, compressedNaturalWidth),
                    (containerHeight * targetFillRatio) / Math.max(originalNaturalHeight, compressedNaturalHeight)
                );
                baseScale = Math.max(targetScale, 0.5); // Ensure minimum 50% scale
                console.log('Modal override - using base scale:', baseScale);
            }
            
            // Apply transforms to both images
            [originalImage, compressedImage].forEach((img, index) => {
                const imgName = index === 0 ? 'original' : 'compressed';
                console.log(`Applying zoom to ${imgName} image`);
                
                // Clear existing transforms
                img.style.transform = '';
                img.style.webkitTransform = '';
                
                // Set transform origin
                img.style.transformOrigin = 'center center';
                img.style.webkitTransformOrigin = 'center center';
                
                // Apply consistent transform with base scale and zoom
                const finalScale = baseScale * currentZoom;
                const newTransform = `translate(-50%, -50%) scale(${finalScale})`;
                
                img.style.transform = newTransform;
                img.style.webkitTransform = newTransform;
                
                // Force GPU acceleration
                img.style.willChange = 'transform';
                img.style.backfaceVisibility = 'hidden';
                img.style.webkitBackfaceVisibility = 'hidden';
                
                // Force style recalculation
                img.offsetHeight;
                
                console.log(`Applied transform to ${imgName}:`, newTransform);
                console.log(`Base scale: ${baseScale}, Current zoom: ${currentZoom}, Final scale: ${finalScale}`);
            });
        };
        
        waitForImages();
    }

    const zoomPercentage = Math.round(currentZoom * 100) + '%';
    if (zoomLevel) {
        zoomLevel.textContent = zoomPercentage;
        console.log('Updated desktop zoom level display:', zoomPercentage);
    }
    if (zoomLevelMobile) {
        zoomLevelMobile.textContent = zoomPercentage;
        console.log('Updated mobile zoom level display:', zoomPercentage);
    }
}

// Function to update the view mode
function updateViewMode(mode) {
    const originalImage = document.getElementById('originalImage');
    const compressedImage = document.getElementById('compressedImage');
    const splitSlider = document.getElementById('splitSlider');
    const originalLabel = document.getElementById('originalLabel');
    const compressedLabel = document.getElementById('compressedLabel');

    switch(mode) {
        case 'split':
            originalImage.style.display = 'block';
            compressedImage.style.display = 'block';
            // Ensure clipPath is correctly applied based on slider position
            const splitPosition = parseFloat(splitSlider.style.left) || 50;
            compressedImage.style.clipPath = `inset(0 ${100 - splitPosition}% 0 0)`;
            splitSlider.style.display = 'block';
            // Show labels only in split view
            if (originalLabel) originalLabel.style.display = 'block';
            if (compressedLabel) compressedLabel.style.display = 'block';
            break;
        case 'original':
            originalImage.style.display = 'block';
            compressedImage.style.display = 'none';
            splitSlider.style.display = 'none';
            // Hide labels in original view
            if (originalLabel) originalLabel.style.display = 'none';
            if (compressedLabel) compressedLabel.style.display = 'none';
            break;
        case 'compressed':
            originalImage.style.display = 'none';
            compressedImage.style.display = 'block';
            compressedImage.style.clipPath = 'inset(0 0% 0 0)'; // Ensure full view
            splitSlider.style.display = 'none';
            // Hide labels in compressed view
            if (originalLabel) originalLabel.style.display = 'none';
            if (compressedLabel) compressedLabel.style.display = 'none';
            break;
    }
}

// Apply initial view mode from radio buttons
document.addEventListener('DOMContentLoaded', () => {
    const initialViewMode = document.querySelector('input[name="viewMode"]:checked')?.value || 'split';
    updateViewMode(initialViewMode);
});

// Helper to apply view mode from mobile or desktop radios
function applyViewMode(mode) {
    const originalImage = document.getElementById('originalImage');
    const compressedImage = document.getElementById('compressedImage');
    const splitSlider = document.getElementById('splitSlider');
    const originalLabel = document.getElementById('originalLabel');
    const compressedLabel = document.getElementById('compressedLabel');

    switch(mode) {
        case 'split':
            originalImage.style.display = 'block';
            compressedImage.style.display = 'block';
            // Ensure clipPath is correctly applied based on slider position
            const currentSplitPosition = parseFloat(splitSlider?.style?.left) || 50;
            if (compressedImage.style.clipPath !== `inset(0 ${100 - currentSplitPosition}% 0 0)`) {
                compressedImage.style.clipPath = `inset(0 ${100 - currentSplitPosition}% 0 0)`;
            }
            if (splitSlider) splitSlider.style.display = 'block';
            // Show labels only in split view
            if (originalLabel) originalLabel.style.display = 'block';
            if (compressedLabel) compressedLabel.style.display = 'block';
            break;
        case 'original':
            originalImage.style.display = 'block';
            compressedImage.style.display = 'none';
            if (splitSlider) splitSlider.style.display = 'none';
            // Hide labels in original view
            if (originalLabel) originalLabel.style.display = 'none';
            if (compressedLabel) compressedLabel.style.display = 'none';
            break;
        case 'compressed':
            originalImage.style.display = 'none';
            compressedImage.style.display = 'block';
            compressedImage.style.clipPath = 'inset(0 0% 0 0)'; // Ensure full view
            if (splitSlider) splitSlider.style.display = 'none';
            // Hide labels in compressed view
            if (originalLabel) originalLabel.style.display = 'none';
            if (compressedLabel) compressedLabel.style.display = 'none';
            break;
    }
}
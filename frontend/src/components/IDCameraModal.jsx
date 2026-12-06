import { getLiveFacilityReferral, isReportPhotoRestricted, screeningMessageKey } from '../utils/reportScreening';
import { appendAnalysisLocation } from '../utils/analysisLocation';
import React, { useRef, useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { motion, AnimatePresence } from 'framer-motion';
import {
    Zap,
    ZapOff,
    Check,
    RotateCcw,
    CameraOff,
    Loader2
} from 'lucide-react';
import useCaptureLocation from '../hooks/useCaptureLocation';
import CameraWatermark from './camera/CameraWatermark';
import CaptureLocationStatus from './camera/CaptureLocationStatus';
import { API_BASE_URL } from '../utils/apiBase';
import { useAndroidBack } from '../utils/nativeAndroid';
import { isNativeAndroid } from '../utils/appContext';
import PulsoPulseLine from './common/PulsoPulseLine';
import CameraTopBar from './camera/CameraTopBar';
import CameraMessage from './camera/CameraMessage';
import ShutterButton from './camera/ShutterButton';
import RatioSelector from './camera/RatioSelector';
import CameraZoomControls from './camera/CameraZoomControls';

// ---------------------------------------------------------------------------
// Faint Guide Silhouettes for ID Viewfinder (Visual Echo of Document Layout)
// ---------------------------------------------------------------------------
function FrontIdSilhouette() {
    return (
        <svg viewBox="0 0 120 76" fill="none" xmlns="http://www.w3.org/2000/svg" className="w-36 sm:w-48 h-auto opacity-35 select-none pointer-events-none">
            <circle cx="106" cy="14" r="4" className="stroke-white/40" strokeWidth="1" />
            <rect x="10" y="10" width="14" height="11" rx="1.5" className="fill-white/20 stroke-white/40" strokeWidth="0.8" />
            <rect x="10" y="27" width="28" height="36" rx="3" className="fill-white/10 stroke-white/40" strokeWidth="1" />
            <circle cx="24" cy="38" r="5" className="fill-white/45" />
            <path d="M15 57 C15 50 18 48 24 48 C30 48 33 50 33 57" className="fill-white/45" />
            <rect x="44" y="12" width="44" height="3" rx="1.5" className="fill-white/50" />
            <rect x="44" y="18" width="26" height="2" rx="1" className="fill-white/30" />
            <rect x="44" y="28" width="60" height="2.5" rx="1.25" className="fill-white/30" />
            <rect x="44" y="35" width="50" height="2.5" rx="1.25" className="fill-white/30" />
            <rect x="44" y="42" width="40" height="2.5" rx="1.25" className="fill-white/30" />
            <rect x="44" y="52" width="60" height="6" rx="1.5" className="fill-orange-500/20 stroke-orange-400/40" strokeWidth="0.8" />
        </svg>
    );
}

function BackIdSilhouette() {
    return (
        <svg viewBox="0 0 120 76" fill="none" xmlns="http://www.w3.org/2000/svg" className="w-36 sm:w-48 h-auto opacity-35 select-none pointer-events-none">
            <rect x="4" y="10" width="112" height="13" rx="1" className="fill-white/25" />
            <rect x="10" y="30" width="62" height="12" rx="1.5" className="fill-white/15 stroke-white/30" strokeWidth="0.8" />
            <path d="M14 38 Q 24 33 34 39 T 52 36 T 66 38" className="stroke-white/40" strokeWidth="1.2" fill="none" strokeLinecap="round" />
            <rect x="78" y="32" width="30" height="8" rx="1.2" className="fill-white/15" />
            <g className="fill-white/35">
                <rect x="10" y="49" width="2.5" height="15" />
                <rect x="14" y="49" width="1.2" height="15" />
                <rect x="17" y="49" width="3.5" height="15" />
                <rect x="22" y="49" width="1.8" height="15" />
                <rect x="26" y="49" width="1.2" height="15" />
                <rect x="29" y="49" width="3" height="15" />
                <rect x="34" y="49" width="1.8" height="15" />
                <rect x="38" y="49" width="1.2" height="15" />
                <rect x="41" y="49" width="3.5" height="15" />
                <rect x="46" y="49" width="1.8" height="15" />
            </g>
        </svg>
    );
}

/**
 * IDCameraModal
 * ─────────────────────────────────────────────────────────────────────────────
 * Redesigned full-screen dark camera flow (PULSO Mobile App & Website):
 * Zone 1 (Top Bar): "Take a photo" (18px bold, white) + "Photos are saved with your location and time."
 *                   48px round close (X) button with card fill & border.
 * Zone 2 (Content): Live 4:3 frame with 4 thin white corner marks & hint text,
 *                   Checking state with pulse line, Preview state (Use this photo / Retake),
 *                   Invalid state (Centered warning, "Not an infrastructure photo" pill, "Cannot proceed with this photo"),
 *                   Permission denied state, and Error state.
 * Zone 3 (Bottom Bar): Navy panel with centered shutter and flash toggle at right.
 */
const IDCameraModal = ({ 
    isOpen, 
    onClose, 
    onCapture, 
    side = 'front', 
    title = 'Take a photo', 
    subtitle = 'Photos are saved with your location and time.', 
    theme,
    metadata, 
    guideText,
    idTypeName = 'ID',
    onPickFromGallery, // optional gallery picker
    // Preview simulation props (used by /dev/app-preview)
    standalone = false,
    previewMode = null, // 'live' | 'checking' | 'invalid' | 'accepted' | 'permission_denied' | 'error'
    previewSamplePhoto = null,
    ratioOverride = null,
    onRatioChange = null
}) => {
    useAndroidBack(isOpen, 50, onClose);
    const nativeCamera = isNativeAndroid() && !standalone;

    const { t } = useTranslation();
    // Dynamic theme awareness: uses prop if supplied, otherwise observes html.dark class
    const [isSystemDark, setIsSystemDark] = useState(() => {
        if (typeof document !== 'undefined') {
            return document.documentElement.classList.contains('dark');
        }
        return true;
    });

    useEffect(() => {
        if (typeof document === 'undefined') return;
        const checkDark = () => setIsSystemDark(document.documentElement.classList.contains('dark'));
        checkDark();
        const observer = new MutationObserver(checkDark);
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
        return () => observer.disconnect();
    }, []);

    // Always use standard black smartphone camera theme across both light and dark modes
    const isDark = true;

    const isIssue = side === 'ISSUE';
    const isBack = typeof side === 'string' && (side.toLowerCase().includes('back') || side.toLowerCase() === 'secondback');
    const sideWord = isBack ? 'BACK' : 'FRONT';
    const cleanIdTypeName = idTypeName || 'ID';

    const videoRef = useRef(null);
    const canvasRef = useRef(null);
    const captureProvenanceRef = useRef(null);
    const captureGeneration = useRef(0);
    const captureBusy = useRef(false);
    const analysisRequest = useRef(null);
    const streamGeneration = useRef(0);
    const streamRequestPending = useRef(false);
    const streamRef = useRef(null);
    const modalRef = useRef(null);

    const [error, setError] = useState(null);
    const [hasMultipleCameras, setHasMultipleCameras] = useState(false);
    const [facingMode, setFacingMode] = useState('environment');
    const [isLoading, setIsLoading] = useState(!previewMode);
    const [isVerifying, setIsVerifying] = useState(false);
    const [capturedPreviewUrl, setCapturedPreviewUrl] = useState(null);
    const [capturedBlob, setCapturedBlob] = useState(null);
    const [capturedAiData, setCapturedAiData] = useState(null);
    const [isAccepted, setIsAccepted] = useState(false);
    const [validationError, setValidationError] = useState(null);
    const [validationAction, setValidationAction] = useState(null);
    const [facilityReferral, setFacilityReferral] = useState(null);
    const [announcement, setAnnouncement] = useState('');

    // Flash / Torch state
    const [flashOn, setFlashOn] = useState(false);
    const [isFlashSupported, setIsFlashSupported] = useState(Boolean(previewMode));

    // Zoom state (1.0x to 5.0x, gestures & native/CSS scale)
    const [zoom, setZoom] = useState(1);
    const [hasNativeZoom, setHasNativeZoom] = useState(false);
    const touchStartRef = useRef({ dist: 0, initialZoom: 1 });
    const zoomRef = useRef(zoom);
    const viewfinderRef = useRef(null);
    useEffect(() => {
        zoomRef.current = zoom;
    }, [zoom]);

    // Native issue capture starts with a continuous full-screen view like the
    // supplied camera reference. Explicit size choices persist during retakes.
    const defaultPhotoRatio = isIssue ? 'Full' : '4:3';
    const [photoRatio, setPhotoRatio] = useState(ratioOverride || defaultPhotoRatio);
    const [isLandscape, setIsLandscape] = useState(false);
    const prevIsOpenRef = useRef(false);

    // Determine current active substate
    const isPermissionDenied = error === 'permission_denied' || (typeof error === 'string' && error.toLowerCase().includes('denied'));
    const isOtherCameraError = Boolean(error && !isPermissionDenied);
    const isInvalidState = Boolean(validationError);
    const isFacilityReferralState = Boolean(facilityReferral) && !isInvalidState;
    const isCheckingState = isVerifying;
    const isPreviewAcceptedState = isAccepted && capturedPreviewUrl && !validationError && !isFacilityReferralState && !isVerifying;
    const isLiveState = !capturedPreviewUrl && !error && !isCheckingState && !facilityReferral;
    const captureLocation = useCaptureLocation(isOpen && isIssue && isLiveState && !isLoading && !previewMode,
        metadata?.location?.deviceFix || metadata?.reportLocation?.deviceFix);
    const isFullBleed16x9 = (isLiveState || isCheckingState || isPreviewAcceptedState) && photoRatio === 'Full';

    // Sync ratio if controlled via dev showcase
    useEffect(() => {
        if (ratioOverride) {
            setPhotoRatio(ratioOverride);
        }
    }, [ratioOverride]);

    // Orientation detection
    useEffect(() => {
        const handleResize = () => {
            if (typeof window !== 'undefined') {
                setIsLandscape(window.innerWidth > window.innerHeight);
            }
        };
        handleResize();
        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, []);

    // Reset the camera size on a fresh entry, retaining explicit preview fixtures.
    useEffect(() => {
        if (isOpen && !prevIsOpenRef.current && !ratioOverride) {
            setPhotoRatio(defaultPhotoRatio);
        }
        prevIsOpenRef.current = isOpen;
    }, [isOpen, ratioOverride, defaultPhotoRatio]);

    // Apply previewMode overrides if supplied (for dev showcase testing)
    useEffect(() => {
        if (!isOpen) return;
        if (previewMode === 'checking') {
            setIsVerifying(true);
            setValidationError(null);
            setValidationAction(null);
            setFacilityReferral(null);
            setIsAccepted(false);
            setCapturedPreviewUrl(previewSamplePhoto || 'https://images.unsplash.com/photo-1515162816999-a0c47dc192f7?w=800&auto=format&fit=crop&q=80');
        } else if (previewMode === 'invalid') {
            setIsVerifying(false);
            setValidationError('This looks like a personal photo or selfie. Please take a clear photo of the public infrastructure issue instead.');
            setValidationAction(null);
            setFacilityReferral(null);
            setIsAccepted(false);
            setCapturedPreviewUrl(previewSamplePhoto || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=800&auto=format&fit=crop&q=80');
        } else if (previewMode === 'accepted') {
            setIsVerifying(false);
            setValidationError(null);
            setValidationAction(null);
            setFacilityReferral(null);
            setIsAccepted(true);
            setCapturedPreviewUrl(previewSamplePhoto || 'https://images.unsplash.com/photo-1515162816999-a0c47dc192f7?w=800&auto=format&fit=crop&q=80');
        } else if (previewMode === 'permission_denied') {
            setError('Camera access denied. Please enable camera permissions in your phone settings.');
            setIsVerifying(false);
            setValidationError(null);
            setValidationAction(null);
            setFacilityReferral(null);
            setIsAccepted(false);
            setCapturedPreviewUrl(null);
        } else if (previewMode === 'error') {
            setError("We can't open the camera right now.");
            setIsVerifying(false);
            setValidationError(null);
            setValidationAction(null);
            setFacilityReferral(null);
            setIsAccepted(false);
            setCapturedPreviewUrl(null);
        } else if (previewMode === 'live') {
            setIsVerifying(false);
            setValidationError(null);
            setValidationAction(null);
            setFacilityReferral(null);
            setIsAccepted(false);
            setCapturedPreviewUrl(null);
            setError(null);
        }
    }, [previewMode, previewSamplePhoto, isOpen]);

    // Reset captured preview when modal opens or closes
    useEffect(() => {
        captureGeneration.current++;
        captureBusy.current = false;
        analysisRequest.current?.abort();
        captureProvenanceRef.current = null;
        setAnnouncement('');
        if (isOpen) {
            setZoom(1);
            if (!previewMode) {
                setCapturedPreviewUrl(null);
                setCapturedBlob(null);
                setCapturedAiData(null);
                setIsAccepted(false);
                setValidationError(null);
                setValidationAction(null);
                setFacilityReferral(null);
                setIsVerifying(false);
                setError(null);
            }
        } else {
            if (capturedPreviewUrl && !previewMode) {
                URL.revokeObjectURL(capturedPreviewUrl);
            }
            setCapturedPreviewUrl(null);
            setCapturedBlob(null);
            setCapturedAiData(null);
            setIsAccepted(false);
            setValidationError(null);
            setValidationAction(null);
            setFacilityReferral(null);
            setIsVerifying(false);
            setFlashOn(false);
            setZoom(1);
        }
    }, [isOpen]);

    useEffect(() => () => { captureGeneration.current++; analysisRequest.current?.abort(); }, []);

    useEffect(() => {
        if (!isOpen || standalone) return;
        const dialog = modalRef.current;
        const trigger = document.activeElement;
        if (dialog && !dialog.open) {
            dialog.showModal();
            window.dispatchEvent(new Event('resize'));
        }
        return () => { if (dialog?.open) dialog.close(); if (trigger?.isConnected) trigger.focus(); };
    }, [isOpen, standalone]);
    useEffect(() => {
        if (!isOpen || standalone) return;
        const destination = isPreviewAcceptedState
            ? modalRef.current?.querySelector('[data-camera-confirm]')
            : modalRef.current?.querySelector('button');
        destination?.focus();
    }, [isOpen, standalone, isPreviewAcceptedState, isCheckingState]);

    const handleRetake = () => {
        captureGeneration.current++;
        captureBusy.current = false;
        analysisRequest.current?.abort();
        captureProvenanceRef.current = null;
        if (capturedPreviewUrl && !previewMode) {
            URL.revokeObjectURL(capturedPreviewUrl);
        }
        setCapturedPreviewUrl(null);
        setCapturedBlob(null);
        setCapturedAiData(null);
        setIsAccepted(false);
        setValidationError(null);
        setValidationAction(null);
        setFacilityReferral(null);
        setIsVerifying(false);
        setZoom(1);
        setAnnouncement('Returned to live camera view.');

        // Restart or re-activate camera stream so viewfinder is active
        const stream = streamRef.current;
        const hasLiveTracks = stream && stream.getVideoTracks().some(t => t.readyState === 'live');
        if (!hasLiveTracks) {
            startStream();
        } else if (videoRef.current) {
            const video = videoRef.current;
            if (video.srcObject !== stream) {
                video.srcObject = stream;
            }
            video.play().catch(() => {
                video.onloadedmetadata = () => {
                    video.play().catch(() => {});
                };
            });
        }
    };

    // Zoom management & gesture handling
    const applyZoom = useCallback(async (newZoom) => {
        const clamped = Math.min(Math.max(Math.round(newZoom * 10) / 10, 1), 5);
        setZoom(clamped);

        if (streamRef.current && hasNativeZoom) {
            const track = streamRef.current.getVideoTracks()[0];
            if (track && typeof track.applyConstraints === 'function') {
                try {
                    await track.applyConstraints({
                        advanced: [{ zoom: clamped }]
                    });
                } catch (err) {
                    console.warn('Native zoom constraint not applied:', err);
                }
            }
        }
    }, [hasNativeZoom]);

    const handleTouchStart = (e) => {
        if (e.touches.length === 2) {
            const dist = Math.hypot(
                e.touches[0].clientX - e.touches[1].clientX,
                e.touches[0].clientY - e.touches[1].clientY
            );
            touchStartRef.current = { dist, initialZoom: zoomRef.current };
        }
    };

    const handleTouchEnd = (e) => {
        if (e.touches.length < 2) {
            touchStartRef.current.dist = 0;
        }
    };

    // Prevent browser zoom & restrict zoom strictly to camera viewfinder
    useEffect(() => {
        if (!isOpen) return;

        // 1. Intercept Ctrl+wheel / trackpad pinch at window level while camera is open so browser NEVER zooms page
        const onGlobalWheel = (e) => {
            if (e.ctrlKey) {
                e.preventDefault();
                if (isLiveState) {
                    const delta = -e.deltaY * 0.01;
                    applyZoom(zoomRef.current + delta);
                }
            }
        };

        // 2. Intercept Mac / Safari gesture zooming
        const onGesture = (e) => {
            e.preventDefault();
        };

        window.addEventListener('wheel', onGlobalWheel, { passive: false });
        window.addEventListener('gesturestart', onGesture, { passive: false });
        window.addEventListener('gesturechange', onGesture, { passive: false });
        window.addEventListener('gestureend', onGesture, { passive: false });

        return () => {
            window.removeEventListener('wheel', onGlobalWheel);
            window.removeEventListener('gesturestart', onGesture);
            window.removeEventListener('gesturechange', onGesture);
            window.removeEventListener('gestureend', onGesture);
        };
    }, [isOpen, isLiveState, applyZoom]);

    // 3. Viewfinder-level non-passive wheel & multi-touch listeners
    useEffect(() => {
        const el = viewfinderRef.current;
        if (!el || !isOpen) return;

        const onLocalWheel = (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (!isLiveState) return;
            const delta = e.ctrlKey ? -e.deltaY * 0.01 : (e.deltaY < 0 ? 0.2 : -0.2);
            applyZoom(zoomRef.current + delta);
        };

        const onTouchMove = (e) => {
            if (e.touches.length === 2) {
                // Prevent mobile browser viewport pinch-zoom
                if (e.cancelable) e.preventDefault();
                if (touchStartRef.current.dist > 0) {
                    const currentDist = Math.hypot(
                        e.touches[0].clientX - e.touches[1].clientX,
                        e.touches[0].clientY - e.touches[1].clientY
                    );
                    const factor = currentDist / touchStartRef.current.dist;
                    const newZoom = touchStartRef.current.initialZoom * factor;
                    applyZoom(newZoom);
                }
            }
        };

        el.addEventListener('wheel', onLocalWheel, { passive: false });
        el.addEventListener('touchmove', onTouchMove, { passive: false });

        return () => {
            el.removeEventListener('wheel', onLocalWheel);
            el.removeEventListener('touchmove', onTouchMove);
        };
    }, [isOpen, isLiveState, applyZoom]);

    const stopStream = useCallback(() => {
        streamGeneration.current++;
        streamRequestPending.current = false;
        if (streamRef.current) {
            streamRef.current.getTracks().forEach(track => {
                try {
                    track.stop();
                } catch (e) {}
            });
            streamRef.current = null;
        }
        if (videoRef.current) {
            videoRef.current.srcObject = null;
        }
    }, []);

    function closeCamera() {
        captureGeneration.current++;
        captureBusy.current = false;
        analysisRequest.current?.abort();
        captureLocation.stop();
        stopStream();
        onClose();
    }

    // Flash / Torch toggle
    const handleToggleFlash = async () => {
        const next = !flashOn;
        setFlashOn(next);
        if (streamRef.current) {
            const track = streamRef.current.getVideoTracks()[0];
            if (track && typeof track.applyConstraints === 'function') {
                try {
                    await track.applyConstraints({
                        advanced: [{ torch: next }]
                    });
                } catch (err) {
                    console.warn('Torch constraint not applied:', err);
                }
            }
        }
    };

    const startStream = useCallback(async () => {
        if (previewMode && previewMode !== 'live') {
            setIsLoading(false);
            return;
        }

        setIsLoading(true);
        setError(null);
        stopStream();
        const request = streamGeneration.current;
        streamRequestPending.current = true;

        try {
            const constraints = {
                video: {
                    facingMode: facingMode,
                    width: { ideal: 1920 },
                    height: { ideal: 1080 }
                },
                audio: false
            };

            const newStream = await navigator.mediaDevices.getUserMedia(constraints);
            if (request !== streamGeneration.current) { newStream.getTracks().forEach(track => track.stop()); return; }
            streamRef.current = newStream;

            const videoTrack = newStream.getVideoTracks()[0];
            if (videoTrack && typeof videoTrack.getCapabilities === 'function') {
                const capabilities = videoTrack.getCapabilities();
                setIsFlashSupported(Boolean(capabilities?.torch));
                setHasNativeZoom(Boolean(capabilities?.zoom));
            } else {
                setIsFlashSupported(false);
                setHasNativeZoom(false);
            }

            if (videoRef.current) {
                const video = videoRef.current;
                video.srcObject = newStream;
                video.play().catch(() => {
                    video.onloadedmetadata = () => {
                        video.play().catch(() => {});
                    };
                });
            }

            const devices = await navigator.mediaDevices.enumerateDevices();
            if (request !== streamGeneration.current) return;
            const videoDevices = devices.filter(d => d.kind === 'videoinput');
            setHasMultipleCameras(videoDevices.length > 1);

        } catch (err) {
            if (request !== streamGeneration.current) return;
            console.error('Camera error:', err);
            if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
                setError('permission_denied');
            } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
                setError('No camera detected. Please ensure your camera is connected.');
            } else if (err.name === 'NotReadableError') {
                setError('Camera is in use by another application. Please close it and try again.');
            } else {
                setError(`Camera error: ${err.message}`);
            }
        } finally {
            if (request === streamGeneration.current) { streamRequestPending.current = false; setIsLoading(false); }
        }
    }, [facingMode, stopStream, previewMode]);

    useEffect(() => {
        if (isOpen) {
            startStream();
        } else {
            stopStream();
        }
        return () => stopStream();
    }, [isOpen, startStream, stopStream]);

    // Watchdog effect: whenever modal is open in live state, ensure video is bound to active stream
    useEffect(() => {
        if (!isOpen || !isLiveState) return;

        let active = true;
        const stream = streamRef.current;
        const hasLiveTracks = stream && stream.getVideoTracks().some(t => t.readyState === 'live');

        if (!hasLiveTracks && !streamRequestPending.current) {
            startStream();
        } else if (videoRef.current) {
            const video = videoRef.current;
            if (video.srcObject !== stream) {
                video.srcObject = stream;
            }
            video.play().catch(() => {
                video.onloadedmetadata = () => {
                    if (active) video.play().catch(() => {});
                };
            });
        }

        return () => {
            active = false;
        };
    }, [isOpen, isLiveState, startStream]);

    const handleSwitchCamera = () => {
        setFacingMode(prev => prev === 'environment' ? 'user' : 'environment');
    };

    const getFrameRatioClass = (ratio) => {
        if (ratio === '1:1') {
            return 'w-full aspect-square';
        }
        if (ratio === '4:3') {
            return 'w-full h-[min(calc(100%-190px),549px)]';
        }
        if (ratio === '16:9') {
            return 'w-full h-[calc(100%-136px)]';
        }
        // 'Full' (fills 100% of the entire screen from top edge to bottom edge)
        return 'w-full h-full';
    };

    const handleCapture = () => {
        if (!canvasRef.current || captureBusy.current) return;
        captureBusy.current = true;
        const generation = ++captureGeneration.current;

        const canvas = canvasRef.current;
        const context = canvas.getContext('2d');
        if (!context) { captureBusy.current = false; setError(t('captureLocation.frameFailed')); return; }

        // Handle simulated capture when in previewMode without active media stream
        if (previewMode && !streamRef.current) {
            const sampleImg = new Image();
            sampleImg.crossOrigin = 'anonymous';
            sampleImg.onload = () => {
                if (generation !== captureGeneration.current) return;
                const imgW = sampleImg.naturalWidth || 1600;
                const imgH = sampleImg.naturalHeight || 1200;
                const isLandImg = imgW >= imgH;

                let targetRatio = 1.0;
                if (photoRatio === '4:3') targetRatio = isLandImg ? 4 / 3 : 3 / 4;
                else if (photoRatio === '16:9') targetRatio = isLandImg ? 16 / 9 : 9 / 16;
                else if (photoRatio === 'Full') targetRatio = isLandImg ? 19.5 / 9 : 9 / 19.5;
                else targetRatio = 1.0;

                let cW = imgW, cH = imgH, cX = 0, cY = 0;
                if (imgW / imgH > targetRatio) {
                    cW = Math.round(imgH * targetRatio);
                    cX = Math.round((imgW - cW) / 2);
                } else {
                    cH = Math.round(imgW / targetRatio);
                    cY = Math.round((imgH - cH) / 2);
                }

                // Account for zoom in simulated preview capture
                if (zoom > 1) {
                    const zoomedCW = Math.round(cW / zoom);
                    const zoomedCH = Math.round(cH / zoom);
                    cX = Math.round(cX + (cW - zoomedCW) / 2);
                    cY = Math.round(cY + (cH - zoomedCH) / 2);
                    cW = zoomedCW;
                    cH = zoomedCH;
                }

                const maxC = Math.max(cW, cH);
                const sc = Math.max(1, 1280 / maxC);
                canvas.width = Math.round(cW * sc);
                canvas.height = Math.round(cH * sc);
                context.drawImage(sampleImg, cX, cY, cW, cH, 0, 0, canvas.width, canvas.height);

                canvas.toBlob((blob) => {
                    if (generation !== captureGeneration.current) return;
                    captureBusy.current = false;
                    if (!blob) { setError(t('captureLocation.frameFailed')); return; }
                    const previewUrl = URL.createObjectURL(blob);
                    setCapturedPreviewUrl(previewUrl);
                    setCapturedBlob(blob);
                    setIsVerifying(false);
                    setIsAccepted(true);
                    setAnnouncement(t('reportScreening.captured'));
                }, 'image/jpeg', 0.92);
            };
            sampleImg.src = previewSamplePhoto || "https://images.unsplash.com/photo-1515162816999-a0c47dc192f7?w=1600&auto=format&fit=crop&q=80";
            return;
        }

        if (!videoRef.current?.videoWidth || !videoRef.current?.videoHeight) { captureBusy.current = false; return; }
        const video = videoRef.current;

        const vw = video.videoWidth || 1920;
        const vh = video.videoHeight || 1080;
        const isLand = vw >= vh;

        let targetRatio = 1.0;
        if (photoRatio === '4:3') {
            targetRatio = isLand ? 4 / 3 : 3 / 4;
        } else if (photoRatio === '16:9') {
            targetRatio = isLand ? 16 / 9 : 9 / 16;
        } else if (photoRatio === 'Full') {
            const displayW = video.clientWidth || 390;
            const displayH = video.clientHeight || 844;
            targetRatio = displayW / displayH;
        } else {
            targetRatio = 1.0;
        }

        // Exact crop matching what is displayed in preview frame with object-cover
        let cropX = 0;
        let cropY = 0;
        let cropW = vw;
        let cropH = vh;

        const videoRatio = vw / vh;
        if (videoRatio > targetRatio) {
            cropW = Math.round(vh * targetRatio);
            cropH = vh;
            cropX = Math.round((vw - cropW) / 2);
            cropY = 0;
        } else {
            cropW = vw;
            cropH = Math.round(vw / targetRatio);
            cropX = 0;
            cropY = Math.round((vh - cropH) / 2);
        }

        // Apply software crop zoom if native hardware zoom is not supported
        if (!hasNativeZoom && zoom > 1) {
            const zoomedW = Math.round(cropW / zoom);
            const zoomedH = Math.round(cropH / zoom);
            cropX = Math.round(cropX + (cropW - zoomedW) / 2);
            cropY = Math.round(cropY + (cropH - zoomedH) / 2);
            cropW = zoomedW;
            cropH = zoomedH;
        }

        // Ensure long side is at least 1280px after crop
        const maxCrop = Math.max(cropW, cropH);
        const scale = Math.max(1, 1280 / maxCrop);

        canvas.width = Math.round(cropW * scale);
        canvas.height = Math.round(cropH * scale);

        // Mirror compensation for user-facing camera
        if (facingMode === 'user') {
            context.translate(canvas.width, 0);
            context.scale(-1, 1);
        }

        // Snapshot at frame selection; never attach a fix obtained after this draw.
        captureProvenanceRef.current = isIssue ? captureLocation.capture() : null;
        try { context.drawImage(video, cropX, cropY, cropW, cropH, 0, 0, canvas.width, canvas.height); }
        catch { captureBusy.current = false; setError(t('captureLocation.frameFailed')); return; }

        // Restore the transform after drawing the front-facing frame.
        if (facingMode === 'user') {
            context.setTransform(1, 0, 0, 1, 0, 0);
        }
        stopStream();

        canvas.toBlob(async (blob) => {
            if (generation !== captureGeneration.current) return;
            captureBusy.current = false;
            if (!blob) { setError(t('captureLocation.frameFailed')); return; }
            const file = new File([blob], `captured_evidence_${photoRatio.replace(':', '_')}.jpg`, { type: 'image/jpeg' });

            // If not issue photo (e.g. ID card), proceed directly
            if (side !== 'ISSUE') {
                onCapture(file);
                closeCamera();
                return;
            }

            // For infrastructure issue evidence: Validate with AI, then auto-accept unless restricted or facility-referred
            const previewUrl = URL.createObjectURL(blob);
            setCapturedPreviewUrl(previewUrl);
            setCapturedBlob(blob);
            setIsVerifying(true);
            setValidationError(null);
            setValidationAction(null);
            setFacilityReferral(null);
            setIsAccepted(false);
            setAnnouncement('Checking your photo...');

            try {
                const formData = new FormData();
                formData.append('image', blob, 'captured_evidence.jpg');
                const baseLocation = metadata?.reportLocation || metadata?.location;
                const liveCaptureFix = captureProvenanceRef.current?.deviceFix;
                const useCaptureFix = Boolean(
                    liveCaptureFix &&
                    (!baseLocation || (baseLocation.source === 'device-gps' && (
                        !Number.isFinite(baseLocation.accuracy) ||
                        (Number.isFinite(liveCaptureFix.accuracy_m) && liveCaptureFix.accuracy_m < baseLocation.accuracy)
                    )))
                );
                const analysisLocation = useCaptureFix
                    ? {
                        ...(baseLocation || {}),
                        lat: liveCaptureFix.latitude,
                        lng: liveCaptureFix.longitude,
                        accuracy: liveCaptureFix.accuracy_m,
                        source: 'device-gps',
                        deviceFix: liveCaptureFix,
                    }
                    : baseLocation;
                appendAnalysisLocation(formData, analysisLocation, captureProvenanceRef.current);
                if (metadata?.category) {
                    formData.append('description', `Selected category: ${metadata.category}`);
                }
                if (Array.isArray(metadata?.categories) && metadata.categories.length) {
                    formData.append('selected_categories', JSON.stringify(metadata.categories));
                }

                const token = typeof localStorage !== 'undefined' ? localStorage.getItem('token') : null;
                const headers = {};
                if (token) headers['Authorization'] = `Bearer ${token}`;

                const res = await fetch(`${API_BASE_URL}/api/reports/analyze`, {
                    method: 'POST',
                    headers,
                    body: formData,
                    signal: (analysisRequest.current = new AbortController()).signal,
                });
                if (generation !== captureGeneration.current) {
                    URL.revokeObjectURL(previewUrl);
                    return;
                }

                if (res.ok) {
                    const data = await res.json();
                    if (generation !== captureGeneration.current) {
                        URL.revokeObjectURL(previewUrl);
                        return;
                    }
                    if (isReportPhotoRestricted(data)) {
                        const action = data.screening?.decision?.action || null;
                        const facility = data.screening.decision?.facility;
                        const reason = t(screeningMessageKey(data), { facility: facility?.name, management: facility?.management });
                        setValidationError(reason);
                        setValidationAction(action);
                        setIsVerifying(false);
                        setIsAccepted(false);
                        setAnnouncement(`Cannot proceed with this photo. ${reason}`);
                        return;
                    }

                    const liveReferral = getLiveFacilityReferral(data);
                    if (liveReferral) {
                        const notice = t('intakeGuidance.facilityReferralAdvisory', {
                            facility: liveReferral.name,
                            management: liveReferral.management,
                            distance: liveReferral.distance_m ?? 0,
                        });
                        setFacilityReferral({ blob, data, previewUrl, referral: liveReferral });
                        setIsVerifying(false);
                        setIsAccepted(false);
                        setAnnouncement(notice);
                        return;
                    }

                    commitCapturedPhoto(blob, data, previewUrl);
                } else if ([413, 415, 422].includes(res.status)) {
                    const reason = t('reportScreening.replacePhoto');
                    setValidationError(reason);
                    setValidationAction(null);
                    setIsVerifying(false);
                    setIsAccepted(false);
                    setAnnouncement(reason);
                } else {
                    commitCapturedPhoto(blob, { analysisStatus: 'failed', analysis_status: 'unavailable', screening: null }, previewUrl);
                }
            } catch (err) {
                if (generation !== captureGeneration.current || err.name === 'AbortError') {
                    URL.revokeObjectURL(previewUrl);
                    return;
                }
                console.warn('AI infrastructure verification network error:', err);
                commitCapturedPhoto(blob, { analysisStatus: 'failed', analysis_status: 'unavailable', screening: null }, previewUrl);
            }
        }, 'image/jpeg', 0.95);
    };

    const commitCapturedPhoto = (blobToCommit, aiDataToCommit, previewToRevoke = null) => {
        if (previewToRevoke) {
            URL.revokeObjectURL(previewToRevoke);
        }
        const fileToCommit = new File([blobToCommit], 'captured_evidence.jpg', { type: 'image/jpeg' });
        fileToCommit.pulsoCapture = captureProvenanceRef.current;
        setIsVerifying(false);
        setIsAccepted(false);
        setFacilityReferral(null);
        setCapturedAiData(aiDataToCommit);
        setAnnouncement(t('reportScreening.captured'));
        onCapture(fileToCommit, aiDataToCommit);
        closeCamera();
    };

    // User confirmed accepted photo in preview state
    const handleConfirmAcceptedPhoto = () => {
        if (!capturedBlob && !previewSamplePhoto) {
            closeCamera();
            return;
        }
        const file = capturedBlob
            ? new File([capturedBlob], `captured_evidence.jpg`, { type: 'image/jpeg' })
            : new File([], `preview_sample.jpg`, { type: 'image/jpeg' });
        file.pulsoCapture = captureProvenanceRef.current;
        onCapture(file, capturedAiData);
        closeCamera();
    };

    const displayTitle = isIssue ? 'Take a photo' : (title || 'Take a photo');
    const displaySubtitle = isIssue ? t('reportIntelligence.captureLocation') : (subtitle || '');
    const DialogTag = standalone ? 'div' : 'dialog';

    return (
        <AnimatePresence>
            {isOpen && (
                <DialogTag
                    data-native-camera={nativeCamera || undefined}
                    role="dialog"
                    aria-modal={standalone ? undefined : true}
                    aria-labelledby="camera-screen-title"
                    ref={modalRef}
                    className={`${
                        standalone
                            ? `absolute inset-0 z-20 w-full h-full ${isDark ? 'bg-black text-white' : 'bg-white text-slate-900'}`
                            : 'fixed inset-0 z-[200] w-full h-[100dvh] bg-black/75 backdrop-blur-md flex items-center justify-center'
                    } overflow-hidden select-none touch-none m-0 p-0 border-0 max-w-none max-h-none`}
                    onCancel={event => { event.preventDefault(); closeCamera(); }}
                    style={{
                        touchAction: 'none',
                        paddingTop: nativeCamera ? 'var(--pulso-safe-top, 0px)' : standalone ? '0px' : 'env(safe-area-inset-top, 0px)',
                        paddingBottom: nativeCamera ? 'var(--pulso-safe-bottom, 0px)' : standalone ? '0px' : 'env(safe-area-inset-bottom, 0px)',
                        paddingLeft: nativeCamera ? 'var(--pulso-safe-left, 0px)' : undefined,
                        paddingRight: nativeCamera ? 'var(--pulso-safe-right, 0px)' : undefined,
                        backgroundColor: nativeCamera ? '#000000' : undefined,
                    }}
                >
                    {/* Smartphone Camera Frame: Fullscreen on mobile/standalone, edge-to-edge phone viewport on desktop */}
                    <div
                        className={`relative w-full h-full ${
                            standalone || nativeCamera
                                ? ''
                                : `sm:w-[412px] sm:h-[min(92dvh,860px)] sm:rounded-[2.25rem] sm:border-[3px] ${
                                    isDark
                                        ? 'sm:border-white/15 sm:shadow-[0_24px_80px_rgba(0,0,0,0.9)]'
                                        : 'sm:border-slate-200 sm:shadow-[0_24px_80px_rgba(15,23,42,0.35)]'
                                }`
                        } ${isDark ? 'bg-black text-white' : 'bg-white text-slate-900'} flex flex-col justify-between overflow-hidden transition-colors duration-200`}
                    >
                        {/* Live accessibility announcements */}
                        <div className="sr-only" role="status" aria-live="polite">
                            {announcement}
                        </div>

                        {/* ─────────────────────────────────────────────────────────── */}
                        {/* ZONE 1: TOP BAR (Down chevron sizing pop-up + X button)     */}
                        {/* ─────────────────────────────────────────────────────────── */}
                        <CameraTopBar
                            title={displayTitle}
                            subtitle={displaySubtitle}
                            onClose={closeCamera}
                            titleId="camera-screen-title"
                            isDark={isDark}
                            translucent={isFullBleed16x9}
                            nativeCamera={nativeCamera}
                            showRatioControl={isIssue && isLiveState}
                            photoRatio={photoRatio}
                            centerContent={isLiveState ? <CameraZoomControls zoom={zoom} onZoomChange={applyZoom} /> : null}
                            onRatioChange={(newRatio) => {
                                setPhotoRatio(newRatio);
                                onRatioChange?.(newRatio);
                                const notes = {
                                    '4:3': 'Photo size 4:3. Most detail. Best for reports.',
                                    '16:9': 'Photo size 16:9. Wide view. Crops the top and bottom.',
                                    '1:1': 'Photo size 1:1. Square view. Crops the sides.',
                                    'Full': 'Photo size Full. Full screen view. Fills the entire frame.'
                                };
                                setAnnouncement(notes[newRatio] || `Photo size ${newRatio}`);
                            }}
                        />

                        {/* ─────────────────────────────────────────────────────────── */}
                        {/* ZONE 2: VIEWFINDER / CONTENT STAGE                         */}
                        {/* ─────────────────────────────────────────────────────────── */}
                        <main
                            className={`${isPreviewAcceptedState ? 'relative min-h-0 flex-1' : 'absolute inset-0'} z-10 flex items-center justify-center ${
                                isDark ? 'bg-black' : 'bg-white'
                            } overflow-hidden transition-colors duration-200`}
                        >
                            {/* ── State A: Permission Denied ── */}
                            {isPermissionDenied && (
                                <CameraMessage
                                    type="permission_denied"
                                    onPrimaryAction={startStream}
                                    primaryButtonText="Try again"
                                    onSecondaryAction={onPickFromGallery}
                                    secondaryButtonText={onPickFromGallery ? "Choose from gallery instead" : undefined}
                                    isDark={isDark}
                                />
                            )}

                            {/* ── State B: Camera Hardware / Startup Error ── */}
                            {isOtherCameraError && (
                                <CameraMessage
                                    type="error"
                                    reason={typeof error === 'string' && !error.startsWith('Camera error:') ? error : undefined}
                                    onPrimaryAction={startStream}
                                    primaryButtonText="Try again"
                                    isDark={isDark}
                                />
                            )}

                            {/* ── State C: Invalid Photo (Selfie / Non-Infrastructure) ── */}
                            {isInvalidState && (
                                <CameraMessage
                                    type="invalid"
                                    badge={validationAction === 'refer_management' ? t('intakeGuidance.refer_management_badge') : undefined}
                                    title={validationAction === 'refer_management' ? t('intakeGuidance.refer_management_title') : undefined}
                                    reason={validationError}
                                    onPrimaryAction={handleRetake}
                                    primaryButtonText="Retake photo"
                                    isDark={isDark}
                                />
                            )}

                            {/* ── State C2: Live Google Maps + AI Managed Facility Referral (overridable) ── */}
                            {isFacilityReferralState && (
                                <CameraMessage
                                    type="facility_referral"
                                    badge={t('intakeGuidance.refer_management_badge')}
                                    title={t('intakeGuidance.refer_management_title')}
                                    reason={t('intakeGuidance.facilityReferralAdvisory', {
                                        facility: facilityReferral.referral.name,
                                        management: facilityReferral.referral.management,
                                        distance: facilityReferral.referral.distance_m ?? 0,
                                    })}
                                    onPrimaryAction={handleRetake}
                                    primaryButtonText="Retake photo"
                                    secondaryButtonText={t('intakeGuidance.continueForStaffReview')}
                                    onSecondaryAction={() => {
                                        const pending = facilityReferral;
                                        setFacilityReferral(null);
                                        commitCapturedPhoto(pending.blob, pending.data, pending.previewUrl);
                                    }}
                                    isDark={isDark}
                                />
                            )}

                            {/* ── State D: Checking State (Verifying with PULSO Pulse Line) ── */}
                            {isCheckingState && (
                                <div className={`relative ${getFrameRatioClass(photoRatio)} overflow-hidden ${isDark ? 'bg-black' : 'bg-slate-100'} flex items-center justify-center transition-all duration-300 motion-reduce:transition-none`}>
                                    {capturedPreviewUrl && (
                                        <img
                                            src={capturedPreviewUrl}
                                            alt=""
                                            className="w-full h-full object-cover opacity-35 filter brightness-75"
                                        />
                                    )}
                                    <div className={`absolute inset-0 ${isDark ? 'bg-slate-950/75' : 'bg-white/85'} backdrop-blur-xs flex flex-col items-center justify-center p-6 text-center space-y-3`}>
                                        <Loader2 size={32} className="animate-spin text-[#ff6b00]" />
                                        <h3 className={`text-lg font-bold ${isDark ? 'text-white' : 'text-slate-900'}`}>
                                            Checking your photo...
                                        </h3>
                                    </div>
                                </div>
                            )}

                            {/* ── State E: Accepted Preview State ── */}
                            {isPreviewAcceptedState && (
                                <figure className="relative h-full w-full overflow-hidden bg-black">
                                    <img
                                        src={capturedPreviewUrl}
                                        alt="Captured problem photo"
                                        className="h-full w-full object-contain object-bottom"
                                    />
                                    {isIssue && !previewMode && <CameraWatermark capture={captureProvenanceRef.current} />}
                                </figure>
                            )}

                            {/* ── State F: Live Camera View (16:9 Full-Bleed, 4:3 Standard, 1:1 Square) ── */}
                            {isLiveState && (
                                <div
                                    ref={viewfinderRef}
                                    className={`relative ${getFrameRatioClass(photoRatio)} overflow-hidden bg-black flex items-center justify-center transition-all duration-300 motion-reduce:transition-none touch-none`}
                                    style={{ touchAction: 'none' }}
                                    onTouchStart={handleTouchStart}
                                    onTouchEnd={handleTouchEnd}
                                    onTouchCancel={handleTouchEnd}
                                >
                                    {previewMode === 'live' && !streamRef.current ? (
                                        <img
                                            src={previewSamplePhoto || "https://images.unsplash.com/photo-1515162816999-a0c47dc192f7?w=1600&auto=format&fit=crop&q=80"}
                                            alt="Simulated camera live feed"
                                            className="w-full h-full object-cover transition-transform duration-100 ease-out"
                                            style={{
                                                transform: `scale(${zoom})`,
                                                transformOrigin: 'center center'
                                            }}
                                        />
                                    ) : (
                                        <video
                                            ref={(el) => {
                                                videoRef.current = el;
                                                if (el && streamRef.current && el.srcObject !== streamRef.current) {
                                                    el.srcObject = streamRef.current;
                                                    el.play().catch(() => {
                                                        el.onloadedmetadata = () => {
                                                            el.play().catch(() => {});
                                                        };
                                                    });
                                                }
                                            }}
                                            autoPlay
                                            playsInline
                                            muted
                                            style={{
                                                transform: hasNativeZoom
                                                    ? (facingMode === 'user' ? 'scaleX(-1)' : undefined)
                                                    : `scale(${zoom}) ${facingMode === 'user' ? 'scaleX(-1)' : ''}`,
                                                transformOrigin: 'center center'
                                            }}
                                            className="w-full h-full object-cover transition-transform duration-100 ease-out"
                                        />
                                    )}



                                    {isIssue && !isLoading && !previewMode && <CameraWatermark
                                        liveStatus={captureLocation.status} metadata={metadata} />}

                                    {/* ID Card Silhouette (Only when capturing resident ID) */}
                                    {!isIssue && (
                                        <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center p-4">
                                            <div className="relative w-[86%] max-w-[340px] aspect-[85.6/54] rounded-2xl border border-white/40 shadow-[0_0_0_9999px_rgba(0,0,0,0.55)] flex items-center justify-center">
                                                {isBack ? <BackIdSilhouette /> : <FrontIdSilhouette />}
                                            </div>
                                            <div className="mt-3 z-10">
                                                <span className="text-white text-[11px] font-semibold tracking-wide drop-shadow-lg bg-black/65 px-3 py-1 rounded-full border border-white/20 backdrop-blur-md">
                                                    {guideText || (isBack ? `Back of your ${cleanIdTypeName}` : `Front of your ${cleanIdTypeName}`)}
                                                </span>
                                            </div>
                                        </div>
                                    )}



                                    {/* Loading spinner while stream initializes */}
                                    {isLoading && (
                                        <div className={`absolute inset-0 ${isDark ? 'bg-black' : 'bg-slate-100'} flex flex-col items-center justify-center space-y-3 z-30`}>
                                            <Loader2 size={32} className="animate-spin text-[#ff6b00]" />
                                            <p className={`text-xs ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>Starting camera...</p>
                                        </div>
                                    )}
                                </div>
                            )}

                            <canvas ref={canvasRef} className="hidden" />
                        </main>

                        {/* ─────────────────────────────────────────────────────────── */}
                        {/* ZONE 3: SMARTPHONE BOTTOM CAMERA DECK                       */}
                        {/* ─────────────────────────────────────────────────────────── */}
                        {!isInvalidState && !isFacilityReferralState && !isCheckingState && <footer
                            data-camera-live-controls={isLiveState || undefined}
                            className={`w-full ${isIssue && !isLiveState ? 'bg-slate-950' : 'bg-transparent'} px-4 pt-2.5 pb-4 z-30 shrink-0 transition-colors duration-300`}
                        >
                            {isIssue && <CaptureLocationStatus status={captureLocation.status}
                                captured={Boolean(capturedPreviewUrl)} sample={Boolean(previewMode)}
                                className={isLiveState ? 'sr-only' : 'text-sm leading-snug text-slate-100 mb-2'}/>}
                            {isPreviewAcceptedState ? (
                                /* Acceptance actions in bottom deck */
                                <div className="max-w-md mx-auto w-full space-y-2">
                                    <button
                                        type="button"
                                        onClick={handleConfirmAcceptedPhoto}
                                        data-camera-confirm
                                        className="w-full h-12 min-h-[48px] rounded-xl bg-[#ff6b00] hover:bg-[#e05e00] text-white font-bold text-base flex items-center justify-center gap-2 cursor-pointer shadow-md transition-all active:scale-[0.99] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[#ff6b00]"
                                    >
                                        <Check size={18} strokeWidth={2.75} />
                                        <span>Use this photo</span>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={handleRetake}
                                        className={`w-full h-12 min-h-[48px] rounded-xl border font-semibold text-base flex items-center justify-center gap-2 cursor-pointer transition-colors active:scale-[0.99] ${
                                            isDark
                                                ? 'border-white/20 bg-white/10 hover:bg-white/15 text-white'
                                                : 'border-slate-300 bg-slate-100 hover:bg-slate-200 text-slate-800'
                                        }`}
                                    >
                                        <RotateCcw size={16} strokeWidth={2.25} />
                                        <span>Retake</span>
                                    </button>
                                </div>
                            ) : (
                                <div className="max-w-md mx-auto flex flex-col items-center">
                                    {/* 3-Column Smartphone Shutter Bar */}
                                    <div className="w-full grid grid-cols-3 items-center py-0.5">
                                        {/* Left: Camera Switcher */}
                                        <div className={`flex items-center justify-center transition-transform duration-200 ${photoRatio === '16:9' ? 'translate-y-2' : ''}`}>
                                            {isLiveState && (
                                                <button
                                                    type="button"
                                                    onClick={handleSwitchCamera}
                                                    aria-label="Switch camera"
                                                    className={`w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center transition-all cursor-pointer bg-transparent border-0 active:scale-95 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[#ff6b00] rounded-lg ${
                                                        isDark || isFullBleed16x9
                                                            ? 'text-white hover:text-white/80'
                                                            : 'text-[#ff6b00] hover:text-[#e05e00]'
                                                    }`}
                                                >
                                                    <RotateCcw size={22} strokeWidth={2.5} className="drop-shadow-sm" />
                                                </button>
                                            )}
                                        </div>

                                        {/* Center: Shutter Button */}
                                        <div className="flex items-center justify-center">
                                            <ShutterButton
                                                onClick={handleCapture}
                                                disabled={!isLiveState || isLoading}
                                                className={isInvalidState ? 'opacity-30 pointer-events-none' : ''}
                                                ariaLabel="Take photo"
                                                isDark={isDark || isFullBleed16x9}
                                            />
                                        </div>

                                        {/* Right beside Snapshot: Flash Icon Button */}
                                        <div className={`flex items-center justify-center transition-transform duration-200 ${photoRatio === '16:9' ? 'translate-y-2' : ''}`}>
                                            {isLiveState && (
                                                <button
                                                    type="button"
                                                    onClick={handleToggleFlash}
                                                    aria-pressed={flashOn}
                                                    aria-label={flashOn ? "Turn flash off" : "Turn flash on"}
                                                    className={`w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center transition-all cursor-pointer bg-transparent border-0 active:scale-95 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[#ff6b00] rounded-lg ${
                                                        isDark || isFullBleed16x9
                                                            ? 'text-white hover:text-white/80'
                                                            : 'text-[#ff6b00] hover:text-[#e05e00]'
                                                    }`}
                                                >
                                                    {flashOn ? (
                                                        <Zap size={22} className="text-[#ff6b00] fill-[#ff6b00] drop-shadow-sm" strokeWidth={2.5} />
                                                    ) : (
                                                        <ZapOff size={22} className="drop-shadow-sm" strokeWidth={2.5} />
                                                    )}
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            )}
                        </footer>}
                    </div>
                </DialogTag>
            )}
        </AnimatePresence>
    );
};

export default IDCameraModal;

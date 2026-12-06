import React from 'react';
import { AlertTriangle, Building2, CameraOff, RefreshCw } from 'lucide-react';

/**
 * CameraMessage
 * ─────────────────────────────────────────────────────────────────────────────
 * Centered stack with 1.5rem (space-y-6) between items, top to bottom:
 * 1. Large round warning icon (5rem circle with soft red/amber tint & 1px border, 32px icon).
 * 2. Small pill label ("NOT AN INFRASTRUCTURE PHOTO" / "MANAGED FACILITY").
 * 3. Heading.
 * 4. Short explanation.
 * 5. Full-width solid orange primary button + optional accessible secondary action.
 */
export default function CameraMessage({
    type = 'invalid', // 'invalid' | 'facility_referral' | 'permission_denied' | 'error'
    badge,
    title,
    reason,
    onPrimaryAction,
    primaryButtonText = 'Retake photo',
    onSecondaryAction,
    secondaryButtonText,
    className = '',
    isDark = true
}) {
    const isPermission = type === 'permission_denied';
    const isError = type === 'error';
    const isReferral = type === 'facility_referral';

    // Content defaults
    let icon = <AlertTriangle size={32} className={isDark ? "text-rose-400 shrink-0" : "text-rose-600 shrink-0"} strokeWidth={2.25} />;
    let pillText = badge || 'NOT AN INFRASTRUCTURE PHOTO';
    let headingText = title || 'Cannot proceed with this photo';
    let defaultExplanation = 'This looks like a personal photo or selfie. Please take a clear photo of the public infrastructure issue instead.';
    let buttonLabel = primaryButtonText || 'Retake photo';

    if (isReferral) {
        icon = <Building2 size={32} className={isDark ? "text-amber-400 shrink-0" : "text-amber-600 shrink-0"} strokeWidth={2.25} />;
        pillText = badge || 'MANAGED FACILITY';
        headingText = title || 'Report to Facility Administration';
        defaultExplanation = 'This concern appears to be inside a managed facility. Please contact its administration, or continue if it affects a public road or utility.';
    } else if (isPermission) {
        icon = <CameraOff size={32} className={isDark ? "text-rose-400 shrink-0" : "text-rose-600 shrink-0"} strokeWidth={2.25} />;
        pillText = 'PERMISSION REQUIRED';
        headingText = 'Camera is turned off';
        defaultExplanation = 'Turn on the camera in your phone settings, then try again.';
        buttonLabel = primaryButtonText || 'Try again';
    } else if (isError) {
        icon = <CameraOff size={32} className={isDark ? "text-rose-400 shrink-0" : "text-rose-600 shrink-0"} strokeWidth={2.25} />;
        pillText = 'CAMERA UNAVAILABLE';
        headingText = "We can't open the camera right now.";
        defaultExplanation = 'Please ensure your camera is not in use by another app and try again.';
        buttonLabel = primaryButtonText || 'Try again';
    }

    // Normalize personal photo or selfie explanations to the exact required copy
    let explanationText = reason || defaultExplanation;
    if (!isReferral && (explanationText.toLowerCase().includes('selfie') || explanationText.toLowerCase().includes('personal photo'))) {
        explanationText = 'This looks like a personal photo or selfie. Please take a clear photo of the public infrastructure issue instead.';
    }

    const circleTheme = isReferral
        ? (isDark ? 'bg-amber-500/15 border-amber-500/35 text-amber-400 shadow-lg' : 'bg-amber-50 border-amber-200 text-amber-600 shadow-sm')
        : (isDark ? 'bg-rose-500/15 border-rose-500/30 text-rose-400 shadow-lg' : 'bg-rose-50 border-rose-200 text-rose-600 shadow-sm');
    const pillTheme = isReferral
        ? (isDark ? 'bg-amber-500/15 border-amber-500/35 text-amber-300' : 'bg-amber-50 border-amber-200 text-amber-800')
        : (isDark ? 'bg-rose-500/15 border-rose-500/30 text-rose-300' : 'bg-rose-50 border-rose-200 text-rose-700');

    return (
        <div
            className={`w-full max-w-md mx-auto my-auto flex flex-col items-center text-center px-[clamp(1rem,5vw,1.5rem)] py-6 space-y-6 select-none ${className}`}
        >
            {/* 1. Large 5rem (80px) round warning/camera/facility icon */}
            <div className={`w-20 h-20 min-w-[5rem] min-h-[5rem] rounded-full flex items-center justify-center shrink-0 border ${circleTheme}`}>
                {icon}
            </div>

            {/* 2. Pill label in all capital letters */}
            <div className={`inline-flex items-center justify-center px-3.5 py-1.5 rounded-full text-[11px] sm:text-xs font-bold uppercase tracking-wider border ${pillTheme}`}>
                <span>{pillText}</span>
            </div>

            {/* 3. Heading (increased font size 24px–28px bold, centered) */}
            {headingText === 'Cannot proceed with this photo' ? (
                <h2 className={`text-2xl sm:text-[28px] font-bold leading-tight tracking-tight max-w-[340px] mx-auto ${
                    isDark ? 'text-white' : 'text-slate-900'
                }`}>
                    Cannot proceed with this<br />photo
                </h2>
            ) : (
                <h2 className={`text-2xl sm:text-[28px] font-bold leading-tight tracking-tight max-w-sm mx-auto [text-wrap:balance] ${
                    isDark ? 'text-white' : 'text-slate-900'
                }`}>
                    {headingText}
                </h2>
            )}

            {/* 4. Short explanation (16px, high contrast and fully readable in both dark and light modes) */}
            <p className={`text-base max-w-sm leading-relaxed font-medium ${
                isDark ? 'text-slate-200' : 'text-slate-700'
            }`}>
                {explanationText}
            </p>

            {/* 5. Full-width solid orange action button (52px tall, 16px semibold) */}
            <div className="w-full pt-1 space-y-3">
                <button
                    type="button"
                    onClick={onPrimaryAction}
                    className="w-full h-[52px] min-h-[52px] rounded-xl bg-[#ff6b00] hover:bg-[#e05e00] text-white font-semibold text-base flex items-center justify-center gap-2.5 transition-all shadow-md active:scale-[0.99] cursor-pointer focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[#ff6b00]"
                >
                    <RefreshCw size={18} strokeWidth={2.25} className="shrink-0 text-white" />
                    <span>{buttonLabel}</span>
                </button>

                {/* Secondary action link (e.g. choose photo from gallery or override referral) */}
                {onSecondaryAction && secondaryButtonText && (
                    <button
                        type="button"
                        onClick={onSecondaryAction}
                        className={`min-h-11 px-4 rounded-xl text-sm font-semibold underline underline-offset-4 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-blue-500 ${
                            isDark ? 'text-slate-200 hover:text-white hover:bg-white/5' : 'text-slate-700 hover:text-slate-900 hover:bg-slate-100'
                        }`}
                    >
                        {secondaryButtonText}
                    </button>
                )}
            </div>
        </div>
    );
}

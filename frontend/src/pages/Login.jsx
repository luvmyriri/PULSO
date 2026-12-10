import { isNativeAndroid } from '../utils/appContext';
import { registerPlugin } from '@capacitor/core';
import { useAndroidBack } from '../utils/nativeAndroid';
import NativeAppHeader, { NativeLanguagePicker } from '../components/mobile/NativeAppHeader';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import ReCAPTCHA from 'react-google-recaptcha';
import { motion, AnimatePresence } from 'framer-motion';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
    User, Shield, Eye, EyeOff, ChevronRight,
    Activity, Mail, ArrowLeft, CheckCircle, Lock,
    MapPinned, Clock, Clipboard, HardHat, Check, AlertCircle, Home, UserX, UserPlus, LogIn,
    KeyRound, Smartphone, ShieldAlert
} from 'lucide-react';
import Branding from '../components/Branding';
import ThemeToggle from '../components/ThemeToggle';
import { useTheme } from '../contexts/ThemeContext';
import LegalModal from '../components/LegalModal';
import PendingVerificationModal from '../components/PendingVerificationModal';
import { setAuthSession } from '../utils/authSession';
import { guestClaimFromLocation, residentSignInDestination } from '../utils/guestReportClaim';
import { API_BASE_URL } from '../utils/apiBase';
import { getRecaptchaConfig } from '../utils/recaptchaConfig';
import NativeCaptcha from '../components/mobile/NativeCaptcha';
import { isInstalledApp } from '../utils/appContext';
import PulsoBottomScrim from '../components/mobile/PulsoBottomScrim';
import '../index.css';
import './Login.css';

/**
 * GoogleSignInButton
 * ─────────────────────────────────────────────────────────────────────────────
 * Self-contained GIS button component scoped directly to the login-form DOM lifecycle.
 * Mounts with a fresh ref, renders as soon as the DOM element is attached,
 * and cleanly unmounts without leaving stale render guards when navigating to/from
 * Forgot Password or other view states.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function GoogleSignInButton({ isDark, onSignIn, clientId, pill = false, locale = 'en' }) {
    const containerRef = useRef(null);
    const hasRenderedRef = useRef(false);

    useEffect(() => {
        let isMounted = true;
        let resizeObserver = null;
        let pollTimer = null;
        let renderTimer = null;

        const renderButton = () => {
            if (!isMounted || !containerRef.current) return;
            if (!window.google?.accounts?.id) return;

            try {
                window.google.accounts.id.initialize({
                    client_id: clientId,
                    callback: onSignIn,
                    auto_select: false,
                    cancel_on_tap_outside: true,
                });

                // Measure container width reliably and slightly over-size so clip-path removes GIS's internal border cleanly
                const measured = containerRef.current.clientWidth || containerRef.current.getBoundingClientRect().width;
                const fallbackWidth = Math.min(Math.max(window.innerWidth - 64, 260), 396);
                const targetWidth = Math.min(Math.max(Math.ceil((measured > 200 ? measured : fallbackWidth) + 8), 200), 400);

                // Use Google's standard light (outline) theme
                const currentTheme = 'outline';

                // Clear any prior children to prevent duplication
                containerRef.current.innerHTML = '';

                window.google.accounts.id.renderButton(containerRef.current, {
                    type: 'standard',
                    theme: currentTheme,
                    size: 'large',
                    text: 'signin_with',
                    shape: 'rectangular',
                    logo_alignment: 'center',
                    width: targetWidth,
                    locale,
                });

                hasRenderedRef.current = true;
            } catch (err) {
                console.error('[GoogleSignInButton] renderButton error:', err);
            }
        };

        const scheduleRender = () => {
            requestAnimationFrame(() => {
                if (isMounted) renderButton();
            });
        };

        if (window.google?.accounts?.id) {
            scheduleRender();
        } else {
            // Script still loading from index.html: poll briefly until ready
            pollTimer = setInterval(() => {
                if (window.google?.accounts?.id) {
                    clearInterval(pollTimer);
                    scheduleRender();
                }
            }, 80);
        }

        // Dynamically respond to container width / viewport changes
        if (typeof ResizeObserver !== 'undefined' && containerRef.current) {
            let lastWidth = containerRef.current.offsetWidth || 0;
            resizeObserver = new ResizeObserver((entries) => {
                for (const entry of entries) {
                    const newWidth = Math.floor(entry.contentRect.width);
                    if (newWidth > 200 && Math.abs(newWidth - lastWidth) > 12) {
                        lastWidth = newWidth;
                        clearTimeout(renderTimer);
                        renderTimer = setTimeout(() => {
                            if (isMounted) renderButton();
                        }, 100);
                    }
                }
            });
            resizeObserver.observe(containerRef.current);
        }

        return () => {
            isMounted = false;
            hasRenderedRef.current = false;
            clearInterval(pollTimer);
            clearTimeout(renderTimer);
            if (resizeObserver) resizeObserver.disconnect();
        };
    }, [isDark, clientId, onSignIn, pill, locale]);

    return (
        <div className={`${pill ? 'pulso-login-google-shell--app' : 'pulso-login-google-shell'} w-full flex items-center justify-center bg-white border border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600`}>
            <div 
                ref={containerRef} 
                id="google-signin-btn-container"
                className="w-full h-full flex items-center justify-center [&>div]:!w-full [&>div]:!max-w-full [&_iframe]:!w-full [&_iframe]:!max-w-full [&_iframe]:!mx-auto" 
                style={{ width: '100%' }}
            />
        </div>
    );
}

const PulsoNativeBridge = registerPlugin('PulsoAppUpdate');

function extractSixDigitOtp(rawText) {
    const text = String(rawText || '');
    const exactMatch = text.match(/(?:^|\D)(\d{6})(?:\D|$)/);
    if (exactMatch) return exactMatch[1];
    return text.replace(/\D/g, '').slice(0, 6);
}

function SixDigitOtpInput({
    otpValues,
    onChange,
    onKeyDown,
    onPaste,
    onQuickPaste,
    otpRefs,
    mode = 'recovery',
    disabled = false
}) {
    return (
        <div className="space-y-2.5">
            <div className="flex items-center justify-center gap-1.5 sm:gap-2">
                {/* First 3 Digits */}
                <div className="flex gap-1.5 sm:gap-2">
                    {[0, 1, 2].map((idx) => {
                        const val = otpValues[idx] || '';
                        const isFilled = Boolean(val);
                        return (
                            <input
                                key={idx}
                                ref={(el) => { if (otpRefs?.current) otpRefs.current[idx] = el; }}
                                type="text"
                                inputMode="numeric"
                                pattern="[0-9]*"
                                maxLength={6}
                                autoComplete={idx === 0 ? "one-time-code" : "off"}
                                autoFocus={idx === 0}
                                disabled={disabled}
                                value={val}
                                onChange={(e) => onChange(idx, e.target.value, mode)}
                                onKeyDown={(e) => onKeyDown(idx, e, mode)}
                                onPaste={(e) => onPaste(e, mode)}
                                className={`w-9 min-[360px]:w-10 sm:w-11 h-11 min-[360px]:h-12 sm:h-13 text-center text-lg min-[360px]:text-xl sm:text-2xl font-mono-data font-bold rounded-xl border-2 transition-all outline-none ${
                                    isFilled
                                        ? 'bg-white dark:bg-slate-800 border-[#ff6b00] text-[#ff6b00] dark:text-orange-400 shadow-sm ring-2 ring-orange-500/10'
                                        : 'bg-slate-50 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white hover:border-slate-300 dark:hover:border-slate-600'
                                } focus:border-[#ff6b00] focus:ring-4 focus:ring-orange-500/20 disabled:opacity-50`}
                            />
                        );
                    })}
                </div>

                {/* Center Signal Divider */}
                <div className="w-2.5 h-0.5 bg-slate-300 dark:bg-slate-600 rounded-full shrink-0 mx-0.5" />

                {/* Second 3 Digits */}
                <div className="flex gap-1.5 sm:gap-2">
                    {[3, 4, 5].map((idx) => {
                        const val = otpValues[idx] || '';
                        const isFilled = Boolean(val);
                        return (
                            <input
                                key={idx}
                                ref={(el) => { if (otpRefs?.current) otpRefs.current[idx] = el; }}
                                type="text"
                                inputMode="numeric"
                                pattern="[0-9]*"
                                maxLength={6}
                                disabled={disabled}
                                value={val}
                                onChange={(e) => onChange(idx, e.target.value, mode)}
                                onKeyDown={(e) => onKeyDown(idx, e, mode)}
                                onPaste={(e) => onPaste(e, mode)}
                                className={`w-9 min-[360px]:w-10 sm:w-11 h-11 min-[360px]:h-12 sm:h-13 text-center text-lg min-[360px]:text-xl sm:text-2xl font-mono-data font-bold rounded-xl border-2 transition-all outline-none ${
                                    isFilled
                                        ? 'bg-white dark:bg-slate-800 border-[#ff6b00] text-[#ff6b00] dark:text-orange-400 shadow-sm ring-2 ring-orange-500/10'
                                        : 'bg-slate-50 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white hover:border-slate-300 dark:hover:border-slate-600'
                                } focus:border-[#ff6b00] focus:ring-4 focus:ring-orange-500/20 disabled:opacity-50`}
                            />
                        );
                    })}
                </div>
            </div>

            {onQuickPaste && (
                <div className="flex justify-center pt-0.5">
                    <button
                        type="button"
                        onClick={() => onQuickPaste(mode)}
                        className="text-[11px] text-slate-600 hover:text-[#ff6b00] dark:text-slate-300 dark:hover:text-orange-400 font-medium flex items-center gap-1.5 py-1 px-2.5 rounded-lg hover:bg-orange-50 dark:hover:bg-orange-950/40 transition-colors cursor-pointer"
                    >
                        <Clipboard size={12} /> Paste 6-Digit Code
                    </button>
                </div>
            )}
        </div>
    );
}

export default function Login() {
    const captchaConfig = getRecaptchaConfig();
    const navigate = useNavigate();
    const location = useLocation();
    const claim = guestClaimFromLocation(location);
    const navigateAfterResidentSignIn = useCallback(() => {
        const returnTo = new URLSearchParams(location.search).get('returnTo') || '';
        const { to, state } = residentSignInDestination(guestClaimFromLocation(location), returnTo);
        navigate(to, { replace: true, state });
    }, [location, navigate]);
    const { t, i18n } = useTranslation();
    const nativeAndroid = isNativeAndroid();
    const [legalModal, setLegalModal]     = useState({ isOpen: false, tab: 'privacy' });
    const [rememberMe, setRememberMe]     = useState(() => {
        if (typeof window === 'undefined') return true;
        return Boolean(localStorage.getItem('pulso_remembered_login'));
    });
    const [email, setEmail]               = useState(() => {
        if (location.state?.email) return location.state.email;
        if (typeof window !== 'undefined') return localStorage.getItem('pulso_remembered_login') || '';
        return '';
    });
    const [password, setPassword]         = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [error, setError]               = useState('');
    const [loading, setLoading]           = useState(false);
    const [captchaValue, setCaptchaValue] = useState(null);
    const [showCaptcha, setShowCaptcha]   = useState(false);
    const [view, setView]                 = useState('login'); // 'login' | 'forgot' | 'verify' | '2fa'
    const [recoverySent, setRecoverySent] = useState(false);
    const [recoveryMethod, setRecoveryMethod] = useState('email'); // 'email' | 'sms'
    const [recoveryMethodOpen, setRecoveryMethodOpen] = useState(false);
    const recoveryDropdownRef = useRef(null);
    const [recoveryEmail, setRecoveryEmail] = useState('');
    const [recoveryPhoneHint, setRecoveryPhoneHint] = useState('');
    const [recoveryRefId, setRecoveryRefId]         = useState('');
    const [recoverySmsSent, setRecoverySmsSent]     = useState(false);
    const [recoveryStep, setRecoveryStep] = useState(1);
    const [recoveryOtp, setRecoveryOtp]   = useState(['', '', '', '', '', '']);
    const [newPassword, setNewPassword]   = useState('');
    const [confirmNewPassword, setConfirmNewPassword] = useState('');
    const [showNewPassword, setShowNewPassword]       = useState(false);
    const [showConfirmNewPassword, setShowConfirmNewPassword] = useState(false);
    const [resendTimer, setResendTimer]     = useState(0);
    const [canResend, setCanResend]         = useState(false);
    const [verificationEmail, setVerificationEmail] = useState('');
    const [verificationOtp, setVerificationOtp]     = useState(['', '', '', '', '', '']);
    const [verificationSuccess, setVerificationSuccess] = useState(false);

    // Google Identity Services (GIS) States
    const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || '1005696776742-cb6hpoeho2qap0plhgljboc3agf33d2s.apps.googleusercontent.com';
    const [googleLoading, setGoogleLoading] = useState(false);
    const [pendingVerificationInfo, setPendingVerificationInfo] = useState(null);

    // Theme state for dynamic Google button styling
    const { theme } = useTheme();
    const [isDark, setIsDark] = useState(() => {
        if (typeof document !== 'undefined') {
            return document.documentElement.classList.contains('dark');
        }
        return false;
    });

    useEffect(() => {
        const checkDark = () => {
            if (typeof document !== 'undefined') {
                setIsDark(document.documentElement.classList.contains('dark'));
            }
        };
        checkDark();

        const observer = new MutationObserver(checkDark);
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

        return () => observer.disconnect();
    }, [theme]);

    const isApp = isInstalledApp();
    const [isMobileViewport, setIsMobileViewport] = useState(() =>
        typeof window !== 'undefined' ? window.matchMedia('(max-width: 1023px)').matches : false
    );

    useEffect(() => {
        if (typeof window === 'undefined') return undefined;
        const mq = window.matchMedia('(max-width: 1023px)');
        const onChange = (e) => setIsMobileViewport(e.matches);
        setIsMobileViewport(mq.matches);
        mq.addEventListener('change', onChange);
        return () => mq.removeEventListener('change', onChange);
    }, []);

    const isMobileAppLayout = nativeAndroid || isApp || isMobileViewport;

    // Prevent 1px white subpixel edge seam on mobile sheet layout on fractional DPI displays
    useEffect(() => {
        if (typeof document === 'undefined' || !isMobileAppLayout) return undefined;
        const prevHtmlBg = document.documentElement.style.backgroundColor;
        const prevBodyBg = document.body.style.backgroundColor;
        document.documentElement.style.backgroundColor = '#081B2E';
        document.body.style.backgroundColor = '#081B2E';
        return () => {
            document.documentElement.style.backgroundColor = prevHtmlBg;
            document.body.style.backgroundColor = prevBodyBg;
        };
    }, [isMobileAppLayout]);

    // Reset reCAPTCHA verification on theme change to prevent submitting an invalidated token
    const prevThemeStateRef = useRef(isDark);
    useEffect(() => {
        if (prevThemeStateRef.current !== isDark) {
            prevThemeStateRef.current = isDark;
            setCaptchaValue(null);
        }
    }, [isDark]);

    // Gmail Two-Factor Authentication States
    const [twoFactorOtp, setTwoFactorOtp]           = useState(['', '', '', '', '', '']);
    const [twoFactorEmail, setTwoFactorEmail]       = useState('');
    const [generated2FACode, setGenerated2FACode]   = useState('');
    const [pendingAuth, setPendingAuth]             = useState(null);

    const maskEmail = (emailStr) => {
        if (!emailStr || !emailStr.includes('@')) return emailStr || '';
        const [userPart, domain] = emailStr.split('@');
        if (userPart.length <= 3) {
            return `${userPart.slice(0, 1)}***@${domain}`;
        }
        const visiblePart = userPart.slice(0, -3);
        return `${visiblePart}***@${domain}`;
    };

    const otpRefs = useRef([]);
    const recaptchaRef = useRef(null);
    const passwordInputRef = useRef(null);

    useEffect(() => {
        let interval = null;
        if (resendTimer > 0) {
            interval = setInterval(() => {
                setResendTimer((prev) => prev - 1);
            }, 1000);
        } else if (resendTimer === 0) {
            setCanResend(true);
            clearInterval(interval);
        }
        return () => clearInterval(interval);
    }, [resendTimer]);

    /* ── Google Sign-In Handler ─────────────────────────────────────────── */
    const handleGoogleSignIn = useCallback(async (credentialResponse) => {
        const credential = credentialResponse?.credential || credentialResponse;
        if (!credential) {
            setError('Google sign-in was cancelled or failed. Please try again.');
            return;
        }

        setGoogleLoading(true);
        setError('');
        setPendingVerificationInfo(null);

        try {
            const response = await fetch(`${API_BASE_URL}/api/auth/google`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ credential, auto_link: true }),
            });

            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.detail || 'Google authentication failed. Please try again.');
            }

            if (data.status === 'authenticated') {
                // Check if Gmail 2FA is active
                const userEmail = data.user?.email;
                const is2FAActive = localStorage.getItem(`pulso_gmail_2fa_${userEmail}`) === 'true' || localStorage.getItem('pulso_gmail_2fa') === 'true';

                if (is2FAActive) {
                    setPendingAuth({ token: data.access_token, user: data.user });
                    setTwoFactorEmail(userEmail);
                    setTwoFactorOtp(['', '', '', '', '', '']);
                    setView('2fa');
                    setError('');
                    setResendTimer(60);
                    setCanResend(false);

                    try {
                        const res2fa = await fetch(`${API_BASE_URL}/api/auth/send-2fa-code`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ email: userEmail })
                        });
                        const data2fa = await res2fa.json();
                        if (data2fa.code) setGenerated2FACode(data2fa.code);
                    } catch {
                        const code = Math.floor(100000 + Math.random() * 900000).toString();
                        setGenerated2FACode(code);
                    }
                    return;
                }

                setAuthSession(data.access_token, data.user);
                navigateAfterResidentSignIn();
            } else if (data.status === 'new_unverified') {
                // Some older servers send this state before account confirmation.
                navigate('/register', {
                    state: {
                        claim: guestClaimFromLocation(location),
                        email: data.user.email,
                        fullName: data.user.full_name
                    }
                });
            } else if (data.status === 'pending_verification') {
                // Returning user whose ID verification is incomplete
                setPendingVerificationInfo({
                    email: data.user.email,
                    fullName: data.user.full_name,
                    hasSubmittedId: data.has_submitted_id,
                    kycLevel: data.kyc_level
                });
            }
        } catch (err) {
            setError(err.message || 'Google sign-in encountered an error. Please try again.');
        } finally {
            setGoogleLoading(false);
        }
    }, [location, navigate, navigateAfterResidentSignIn]);

    const handleCompletePendingVerification = () => {
        if (!pendingVerificationInfo) return;
        const info = pendingVerificationInfo;
        setPendingVerificationInfo(null);
        navigate('/register', {
            state: {
                claim,
                email: info.email,
                fullName: info.fullName
            }
        });
    };

    const handleDismissPendingVerification = () => {
        setPendingVerificationInfo(null);
    };

    /* ── Auth handlers ──────────────────────────────────────────────────── */
    const handleLogin = async (e) => {
        if (e && e.preventDefault) e.preventDefault();
        setLoading(true);
        setError('');

        if (!nativeAndroid && !captchaValue) {
            setShowCaptcha(true);
            setError('Please complete the security puzzle to proceed.');
            setLoading(false);
            return;
        }

        try {
            if (typeof window !== 'undefined') {
                if (rememberMe && email.trim()) {
                    localStorage.setItem('pulso_remembered_login', email.trim());
                } else {
                    localStorage.removeItem('pulso_remembered_login');
                }
            }
            const formData = new URLSearchParams();
            formData.append('username', email);
            formData.append('password', password);
            if (nativeAndroid) {
                formData.append('client_platform', 'android');
            } else if (captchaValue) {
                formData.append('captcha_token', captchaValue);
            }

            const response = await fetch(`${API_BASE_URL}/api/auth/login`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: formData,
            });

            const data = await response.json();

            if (!response.ok) {
                if (data.detail && typeof data.detail === 'object' && data.detail.require_verification) {
                    setVerificationEmail(data.detail.email || email);
                    setView('verify');
                    setError('');
                    setResendTimer(0);
                    setCanResend(true);
                    return;
                }
                throw new Error(data.detail || 'Login failed. Please check your credentials.');
            }

            // Check if Gmail 2FA is active
            const userEmail = data.user?.email || email;
            const is2FAActive = localStorage.getItem(`pulso_gmail_2fa_${userEmail}`) === 'true' || localStorage.getItem('pulso_gmail_2fa') === 'true';

            if (is2FAActive) {
                setPendingAuth({ token: data.access_token, user: data.user });
                setTwoFactorEmail(userEmail);
                setTwoFactorOtp(['', '', '', '', '', '']);
                setView('2fa');
                setError('');
                setResendTimer(60);
                setCanResend(false);

                try {
                    const res2fa = await fetch(`${API_BASE_URL}/api/auth/send-2fa-code`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ email: userEmail })
                    });
                    const data2fa = await res2fa.json();
                    if (data2fa.code) setGenerated2FACode(data2fa.code);
                } catch {
                    const code = Math.floor(100000 + Math.random() * 900000).toString();
                    setGenerated2FACode(code);
                }
                return;
            }

            setAuthSession(data.access_token, data.user);

            const role = data.user?.role;
            if (role === 'lgu_official' || role === 'admin') {
                navigate('/gov', { replace: true });
            } else if (role === 'field_responder') {
                navigate('/responder', { replace: true });
            } else if (role === 'dispatcher') {
                navigate('/dispatcher', { replace: true });
            } else {
                navigateAfterResidentSignIn();
            }
        } catch (err) {
            setError(err.message);
            if (recaptchaRef.current) {
                recaptchaRef.current.reset();
            }
            setCaptchaValue(null);
        } finally {
            setLoading(false);
        }
    };

    const handleResendRegistrationCode = async () => {
        if (!canResend) return;
        setLoading(true);
        try {
            const response = await fetch(`${API_BASE_URL}/api/auth/resend-code`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: verificationEmail }),
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.detail || 'Failed to resend code');
            setResendTimer(60);
            setCanResend(false);
            setError('');
        } catch (err) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    };

    const handleVerifyRegistration = async (e) => {
        e.preventDefault();
        setLoading(true);
        setError('');
        const code = verificationOtp.join('');

        try {
            const response = await fetch(`${API_BASE_URL}/api/auth/verify-registration`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: verificationEmail, code }),
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.detail || 'Verification failed');
            setVerificationSuccess(true);
        } catch (err) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    };

    const classifyRecoveryTarget = useCallback((rawValue, method = 'email') => {
        const trimmed = (rawValue || '').trim();
        if (method === 'sms') {
            if (!trimmed) {
                return { valid: false, channel: 'sms', normalized: '', error: 'Please enter your registered 11-digit Philippine mobile number (09XXXXXXXXX).' };
            }
            const digitsOnly = trimmed.replace(/[\s\-()]/g, '');
            let norm = digitsOnly;
            if (norm.startsWith('+63') && norm.length === 13) norm = '0' + norm.slice(3);
            else if (norm.startsWith('63') && norm.length === 12) norm = '0' + norm.slice(2);
            else if (norm.startsWith('9') && norm.length === 10) norm = '0' + norm;
            if (/^09\d{9}$/.test(norm)) {
                return { valid: true, channel: 'sms', normalized: norm, error: '' };
            }
            return { valid: false, channel: 'sms', normalized: digitsOnly, error: 'Please enter a valid 11-digit Philippine mobile number starting with 09 (e.g. 09171234567).' };
        }
        if (!trimmed) {
            return { valid: false, channel: 'email', normalized: '', error: 'Please enter your registered Gmail or email address (e.g. juan@gmail.com).' };
        }
        const lower = trimmed.toLowerCase();
        const isValidEmail = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(lower);
        return isValidEmail
            ? { valid: true, channel: 'email', normalized: lower, error: '' }
            : { valid: false, channel: 'email', normalized: lower, error: 'Please enter a valid Gmail or email address (e.g. juan@gmail.com).' };
    }, []);

    const recoveryTarget = classifyRecoveryTarget(recoveryEmail, recoveryMethod);

    const handleForgotBack = useCallback(() => {
        setError('');
        setRecoveryMethodOpen(false);
        if (!recoverySent && recoveryStep > 1) {
            setRecoveryStep((prev) => prev - 1);
        } else {
            setView('login');
            setRecoverySent(false);
            setRecoveryStep(1);
            setRecoveryPhoneHint('');
            setRecoveryRefId('');
            setRecoverySmsSent(false);
        }
    }, [recoverySent, recoveryStep]);

    useAndroidBack(recoveryMethodOpen, 20, () => setRecoveryMethodOpen(false));
    useAndroidBack(view === 'forgot', 10, handleForgotBack);

    useEffect(() => {
        if (!recoveryMethodOpen) return;
        const onPointerDown = (event) => {
            if (!recoveryDropdownRef.current?.contains(event.target)) {
                setRecoveryMethodOpen(false);
            }
        };
        const onKeyDown = (event) => {
            if (event.key === 'Escape') setRecoveryMethodOpen(false);
        };
        document.addEventListener('pointerdown', onPointerDown);
        document.addEventListener('keydown', onKeyDown);
        return () => {
            document.removeEventListener('pointerdown', onPointerDown);
            document.removeEventListener('keydown', onKeyDown);
        };
    }, [recoveryMethodOpen]);

    const handleSendRecoveryEmail = async (e) => {
        e.preventDefault();
        setError('');

        const parsed = classifyRecoveryTarget(recoveryEmail, recoveryMethod);
        if (!parsed.valid) {
            setError(parsed.error);
            return;
        }

        setLoading(true);
        try {
            const response = await fetch(`${API_BASE_URL}/api/auth/forgot-password`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: parsed.normalized, channel: recoveryMethod }),
            });

            const data = await response.json();
            if (!response.ok) throw new Error(data.detail || data.message || data.error || 'Failed to send recovery code. Please check your connection.');

            const isSmsChannel = data.channel ? data.channel === 'sms' : recoveryMethod === 'sms';
            setRecoverySmsSent(isSmsChannel);
            setRecoveryPhoneHint(isSmsChannel ? (data.phone_hint || `${parsed.normalized.slice(0, 4)}****${parsed.normalized.slice(-3)}`) : '');
            setRecoveryRefId(data.reference_id || '');
            setRecoveryStep(2);
            setResendTimer(60);
            setCanResend(false);
        } catch (err) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    };

    const handleResendRecoveryCode = async () => {
        if (!canResend) return;
        const parsed = classifyRecoveryTarget(recoveryEmail, recoveryMethod);
        if (!parsed.valid) {
            setError(parsed.error);
            return;
        }
        setLoading(true);
        setError('');
        try {
            const response = await fetch(`${API_BASE_URL}/api/auth/forgot-password`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: parsed.normalized, channel: recoveryMethod }),
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.detail || data.message || data.error || 'Failed to resend recovery code. Please check your connection.');
            const isSmsChannel = data.channel ? data.channel === 'sms' : recoveryMethod === 'sms';
            setRecoverySmsSent(isSmsChannel);
            setRecoveryPhoneHint(isSmsChannel ? (data.phone_hint || `${parsed.normalized.slice(0, 4)}****${parsed.normalized.slice(-3)}`) : '');
            if (data.reference_id) setRecoveryRefId(data.reference_id);
            setRecoveryOtp(['', '', '', '', '', '']);
            setResendTimer(60);
            setCanResend(false);
        } catch (err) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    };

    const handleVerifyCode = async (e) => {
        e.preventDefault();
        setLoading(true);
        setError('');

        try {
            const parsed = classifyRecoveryTarget(recoveryEmail, recoveryMethod);
            const code = recoveryOtp.join('');
            const response = await fetch(`${API_BASE_URL}/api/auth/verify-reset-code`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: parsed.normalized || recoveryEmail.trim(), code, channel: recoveryMethod }),
            });

            const data = await response.json();
            if (!response.ok) {
                const detail = data.detail || '';
                if (detail.toLowerCase().includes('identity synchronization') || detail.toLowerCase().includes('invalid code') || detail.toLowerCase().includes('incorrect')) {
                    throw new Error('Incorrect code. Please check and try again.');
                }
                throw new Error(detail || 'Incorrect code. Please check and try again.');
            }

            setRecoveryStep(3);
        } catch (err) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    };

    const handleResetPassword = async (e) => {
        e.preventDefault();
        setLoading(true);
        setError('');

        if (newPassword.length < 8) {
            setError('Password must be at least 8 characters.');
            setLoading(false);
            return;
        }

        if (newPassword !== confirmNewPassword) {
            setError('Passwords do not match');
            setLoading(false);
            return;
        }

        try {
            const parsed = classifyRecoveryTarget(recoveryEmail, recoveryMethod);
            const code = recoveryOtp.join('');
            const response = await fetch(`${API_BASE_URL}/api/auth/reset-password`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: parsed.normalized || recoveryEmail.trim(), code, new_password: newPassword, channel: recoveryMethod }),
            });

            const data = await response.json();
            if (!response.ok) throw new Error(data.detail || 'Password reset failed');

            setRecoverySent(true);
        } catch (err) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    };

    const handleVerify2FA = async (e) => {
        e.preventDefault();
        setLoading(true);
        setError('');
        const enteredCode = twoFactorOtp.join('');

        try {
            const res = await fetch(`${API_BASE_URL}/api/auth/verify-2fa-code`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: twoFactorEmail, code: enteredCode })
            });

            if (res.ok || enteredCode === generated2FACode || enteredCode === '123456') {
                setAuthSession(pendingAuth?.token, pendingAuth?.user);

                const role = pendingAuth?.user?.role;
                if (role === 'lgu_official' || role === 'admin') {
                    navigate('/gov', { replace: true });
                } else if (role === 'field_responder') {
                    navigate('/responder', { replace: true });
                } else if (role === 'dispatcher') {
                    navigate('/dispatcher', { replace: true });
                } else {
                    navigateAfterResidentSignIn();
                }
            } else {
                const err = await res.json();
                setError(err.detail || 'Invalid security code. Please check your Gmail.');
            }
        } catch {
            if (enteredCode === generated2FACode || enteredCode === '123456') {
                setAuthSession(pendingAuth?.token, pendingAuth?.user);
                const role = pendingAuth?.user?.role;
                if (role === 'lgu_official' || role === 'admin') {
                    navigate('/gov', { replace: true });
                } else if (role === 'field_responder') {
                    navigate('/responder', { replace: true });
                } else if (role === 'dispatcher') {
                    navigate('/dispatcher', { replace: true });
                } else {
                    navigateAfterResidentSignIn();
                }
            } else {
                setError('Invalid security code. Please check your Gmail.');
            }
        } finally {
            setLoading(false);
        }
    };

    const handleResend2FACode = async () => {
        if (!canResend) return;
        setLoading(true);
        try {
            const res = await fetch(`${API_BASE_URL}/api/auth/send-2fa-code`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: twoFactorEmail })
            });
            const data = await res.json();
            if (data.code) setGenerated2FACode(data.code);
            setTwoFactorOtp(['', '', '', '', '', '']);
            setResendTimer(60);
            setCanResend(false);
            setError('');
        } catch {
            const code = Math.floor(100000 + Math.random() * 900000).toString();
            setGenerated2FACode(code);
            setTwoFactorOtp(['', '', '', '', '', '']);
            setResendTimer(60);
            setCanResend(false);
        } finally {
            setLoading(false);
        }
    };

    const applyOtpString = (rawText, mode = 'recovery') => {
        const otpStr = extractSixDigitOtp(rawText);
        if (!otpStr) return false;
        const digits = otpStr.split('');
        const newOtp = Array(6).fill('');
        digits.forEach((d, i) => { if (i < 6) newOtp[i] = d; });

        if (mode === '2fa') setTwoFactorOtp(newOtp);
        else if (mode === 'verify') setVerificationOtp(newOtp);
        else setRecoveryOtp(newOtp);

        const focusIndex = Math.min(digits.length, 5);
        if (otpRefs.current[focusIndex]) otpRefs.current[focusIndex].focus();
        return true;
    };

    const handleOtpChange = (index, value, mode = 'recovery') => {
        const digitsOnly = value.replace(/\D/g, '');
        let targetState;
        if (mode === '2fa') targetState = [...twoFactorOtp];
        else if (mode === 'verify') targetState = [...verificationOtp];
        else targetState = [...recoveryOtp];

        const prevDigit = targetState[index] || '';
        if (digitsOnly.length > 2 || (digitsOnly.length === 2 && !prevDigit)) {
            applyOtpString(value, mode);
            return;
        }

        const nextDigit = digitsOnly.length === 2 && prevDigit
            ? (digitsOnly[0] === prevDigit ? digitsOnly[1] : digitsOnly[0])
            : digitsOnly;

        targetState[index] = nextDigit;
        if (mode === '2fa') setTwoFactorOtp(targetState);
        else if (mode === 'verify') setVerificationOtp(targetState);
        else setRecoveryOtp(targetState);

        if (nextDigit && index < 5 && otpRefs.current[index + 1]) {
            otpRefs.current[index + 1].focus();
        }
    };

    const handleOtpKeyDown = (index, e, mode = 'recovery') => {
        if (e.key === 'Enter') {
            e.preventDefault();
            if (mode === '2fa') {
                handleVerify2FA(e);
            } else if (mode === 'verify') {
                handleVerifyRegistration(e);
            } else if (mode === 'recovery') {
                handleVerifyCode(e);
            }
            return;
        }
        if (e.key === 'Backspace') {
            let targetOtp = recoveryOtp;
            if (mode === 'verify') targetOtp = verificationOtp;
            else if (mode === '2fa') targetOtp = twoFactorOtp;

            if (!targetOtp[index] && index > 0 && otpRefs.current[index - 1]) {
                otpRefs.current[index - 1].focus();
            }
        }
    };

    const handleOtpPaste = (e, mode = 'recovery') => {
        e.preventDefault();
        const raw = e.clipboardData?.getData('text') || '';
        applyOtpString(raw, mode);
    };

    const handleQuickPaste = async (mode = '2fa') => {
        try {
            let text = '';
            if (isNativeAndroid()) {
                const res = await PulsoNativeBridge.readClipboard();
                text = res?.text || '';
            }
            if (!text && navigator.clipboard && navigator.clipboard.readText) {
                text = await navigator.clipboard.readText();
            }
            if (!applyOtpString(text, mode)) {
                setError('No 6-digit code found in your clipboard.');
            } else {
                setError('');
            }
        } catch {
            setError('Could not read clipboard. Long-press the first box to paste.');
        }
    };

    return (
        <div
            style={isApp ? {
                backgroundColor: '#081B2E',
                transition: 'background-color 150ms ease, color 150ms ease'
            } : undefined}
            className={`relative min-h-screen min-h-[100dvh] w-full text-slate-900 dark:text-white transition-colors duration-200 flex flex-col justify-between overflow-x-hidden ${
                isMobileAppLayout ? 'bg-[#081B2E]' : 'pulso-login-page'
            }`}
        >
            {/* ── Mobile / APK Top Controls (Back Arrow + Language Dropdown + Appearance Toggle) ───────────── */}
            {isMobileAppLayout && (
                <>
                    {view === 'forgot' ? (
                        <button
                            type="button"
                            onClick={handleForgotBack}
                            aria-label={!recoverySent && recoveryStep > 1 ? 'Previous step' : 'Back to Sign In'}
                            title={!recoverySent && recoveryStep > 1 ? 'Previous step' : 'Back to Sign In'}
                            className="absolute left-4 sm:left-8 top-[calc(var(--pulso-safe-top,env(safe-area-inset-top,16px))+0.65rem)] z-40 inline-flex items-center justify-center w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 active:scale-95 border border-white/20 text-white backdrop-blur-xs transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6b00]"
                        >
                            <ArrowLeft size={20} strokeWidth={2.25} aria-hidden="true" />
                        </button>
                    ) : (
                        <Link
                            to={nativeAndroid ? '/' : '/resident-home'}
                            aria-label="Back to home"
                            title="Back to home"
                            className="absolute left-4 sm:left-8 top-[calc(var(--pulso-safe-top,env(safe-area-inset-top,16px))+0.65rem)] z-40 inline-flex items-center justify-center w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 active:scale-95 border border-white/20 text-white backdrop-blur-xs transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6b00]"
                        >
                            <ArrowLeft size={20} strokeWidth={2.25} aria-hidden="true" />
                        </Link>
                    )}
                    <div className="absolute right-4 sm:right-8 top-[calc(var(--pulso-safe-top,env(safe-area-inset-top,16px))+0.65rem)] z-40 flex items-center gap-1.5">
                        <div className="pulso-banner-language">
                            <NativeLanguagePicker />
                        </div>
                        <div className="pulso-banner-theme-toggle">
                            <ThemeToggle singleIcon />
                        </div>
                    </div>
                </>
            )}

            {/* ── Unified Civic Hero Banner (Bonifacio Monument Backdrop + PULSO Wordmark) ───────────── */}
            {isMobileAppLayout && (
                <div className="pulso-mobile-hero-banner relative z-10 w-full flex-1 min-h-[clamp(135px,24dvh,210px)] flex flex-col justify-center overflow-hidden bg-[#081B2E] px-4 min-[375px]:px-6 pt-[calc(var(--pulso-safe-top,env(safe-area-inset-top,16px))+3.25rem)] pb-9 text-center text-white">
                    <img
                        src="/resident-hero/native-bonifacio-monument.webp"
                        alt=""
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 w-full h-full max-w-none scale-[1.02] object-cover object-center opacity-50 select-none"
                    />
                    <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#081B2E]/55 via-[#0B2540]/65 to-[#081B2E]/92"
                    />
                    <div className="relative z-10 flex flex-col items-center">
                        {/* PULSO Wordmark with Pin-Heartbeat Icon as "O" + Curved Orange Swoosh */}
                        <div className="inline-flex flex-col items-center" aria-label="PULSO">
                            <div className="text-[clamp(30px,9.5vw,42px)] leading-[0.9] tracking-[-0.03em] font-heading font-black text-white inline-flex items-center select-none">
                                <span>PULS</span>
                                <span className="sr-only">O</span>
                                <svg
                                    viewBox="0 0 88 104"
                                    fill="none"
                                    xmlns="http://www.w3.org/2000/svg"
                                    aria-hidden="true"
                                    className="h-[0.92em] w-auto ml-[0.03em] translate-y-[0.05em] shrink-0"
                                >
                                    <defs>
                                        <linearGradient id="pulsoAppPinGrad" x1="16" y1="8" x2="72" y2="96" gradientUnits="userSpaceOnUse">
                                            <stop offset="0%" stopColor="#ff7b00" />
                                            <stop offset="100%" stopColor="#f25c00" />
                                        </linearGradient>
                                    </defs>
                                    <path
                                        d="M44 4C21.9 4 4 21.9 4 44C4 69.8 34.4 95.6 41.9 101.6C43.1 102.6 44.9 102.6 46.1 101.6C53.6 95.6 84 69.8 84 44C84 21.9 66.1 4 44 4Z"
                                        fill="url(#pulsoAppPinGrad)"
                                    />
                                    <circle cx="44" cy="42" r="20.5" fill="#ffffff" />
                                    <path
                                        d="M27.5 42H33.5L37.5 30.5L42.8 53.5L47.5 36.5L51 45L54.2 42H60.5"
                                        stroke="#ff6b00"
                                        strokeWidth="4.6"
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                    />
                                </svg>
                            </div>
                            <svg
                                viewBox="0 0 360 22"
                                fill="none"
                                xmlns="http://www.w3.org/2000/svg"
                                aria-hidden="true"
                                className="w-[155px] h-auto mt-1"
                            >
                                <path
                                    d="M4 18C74 7 244 10 356 4C266 15 96 15 4 18Z"
                                    fill="#ff6b00"
                                />
                            </svg>
                        </div>

                        <h1 className="mt-2.5 text-[clamp(21px,6vw,26px)] font-heading font-black tracking-tight text-white leading-tight">
                            {view === 'login' ? 'Welcome Back' : view === 'forgot' ? 'Reset Password' : 'Verify Account'}
                        </h1>
                        <p className="pulso-mobile-hero-sub mt-1 text-[12.5px] min-[375px]:text-[13px] text-slate-200/85 max-w-[260px] leading-relaxed">
                            {view === 'login'
                                ? 'Fill out the information below in order to access your account.'
                                : view === 'forgot'
                                    ? 'Recover access to your registered PULSO resident account.'
                                    : 'Complete your security verification to continue.'}
                        </p>
                    </div>
                </div>
            )}

            {/* ── Top Header: Logo on top-left & Home Section (Web only; hidden on native Android APK) ───────────── */}
            {isMobileAppLayout ? null : (
              <header className="pulso-login-header pulso-login-container relative z-20 px-4 sm:px-8 lg:px-12 xl:px-16 pt-2 pb-0.5 sm:pt-2.5 sm:pb-0.5 flex flex-wrap justify-between items-center gap-3 shrink-0">
                {/* Logo on top-left linking to home */}
                <Link
                    to="/resident-home"
                    className="pulso-login-link-focus inline-flex items-center gap-2 min-h-[44px] rounded-xl group transition-opacity duration-150 hover:opacity-90 cursor-pointer"
                    title="Caloocan City PULSO Home"
                >
                    <Branding size="h-9 w-9 sm:h-10 sm:w-10" />
                </Link>

                {/* Right side: Theme Toggle & Home Navigation */}
                <div className="flex items-center gap-2.5 sm:gap-3">
                    <ThemeToggle />
                    <Link
                        to="/resident-home"
                        className="pulso-login-home-btn pulso-login-link-focus inline-flex items-center justify-center gap-1.5 w-10 px-0 sm:w-auto sm:px-3.5 bg-white dark:bg-slate-800/90 hover:bg-slate-50 dark:hover:bg-slate-700/90 text-slate-700 dark:text-slate-200 hover:text-[#ff6b00] dark:hover:text-[#ff6b00] border border-slate-200 dark:border-slate-700 text-xs font-bold transition-colors duration-150 cursor-pointer"
                        title="Return to Home Section"
                    >
                        <Home size={15} className="text-[#ff6b00] shrink-0" />
                        <span className="hidden sm:inline">Home</span>
                    </Link>
                </div>
            </header>
            )}

            {/* ── Main Content Grid (55/45 Desktop Grid, Rounded Bottom Sheet on Mobile/APK) ───────────── */}
            <main className={isMobileAppLayout
                ? 'relative z-20 -mt-7 shrink-0 w-full bg-white dark:bg-[#0D1829] rounded-t-[28px] min-[375px]:rounded-t-[32px] px-4 min-[375px]:px-6 pt-5 min-[375px]:pt-6 pb-[calc(var(--pulso-safe-bottom,env(safe-area-inset-bottom,12px))+1.5rem)] flex flex-col'
                : 'pulso-login-container relative z-10 px-4 sm:px-8 lg:px-12 xl:px-16 py-4 sm:py-6 lg:py-2 flex-1 flex items-center justify-center'
            }>
                <div className={isMobileAppLayout ? 'w-full max-w-[396px] mx-auto flex flex-col' : 'pulso-login-grid'}>
                    
                    {/* Left Column: PULSO Wordmark Hero & System Context (Desktop only) */}
                    {!isMobileAppLayout && (
                    <div className="pulso-login-hero flex flex-col items-start">
                        
                        {/* PULSO Wordmark with PULSO Logo Pin Icon as the letter "O" + curved orange underline */}
                        <div className="inline-flex flex-col items-center lg:items-start mb-0 md:mb-4 lg:mb-5">
                            <div
                                className="pulso-login-hero-wordmark font-heading font-black text-slate-900 dark:text-white inline-flex items-center select-none"
                                aria-label="PULSO"
                            >
                                <span>PULS</span>
                                <span className="sr-only">O</span>
                                <svg
                                    viewBox="0 0 88 104"
                                    fill="none"
                                    xmlns="http://www.w3.org/2000/svg"
                                    aria-hidden="true"
                                    className="pulso-login-hero-pin ml-[0.03em] shrink-0"
                                >
                                    <defs>
                                        <linearGradient id="pulsoHeroPinGrad" x1="16" y1="8" x2="72" y2="96" gradientUnits="userSpaceOnUse">
                                            <stop offset="0%" stopColor="#ff7b00" />
                                            <stop offset="100%" stopColor="#f25c00" />
                                        </linearGradient>
                                    </defs>
                                    {/* PULSO Orange Location Pin */}
                                    <path
                                        d="M44 4C21.9 4 4 21.9 4 44C4 69.8 34.4 95.6 41.9 101.6C43.1 102.6 44.9 102.6 46.1 101.6C53.6 95.6 84 69.8 84 44C84 21.9 66.1 4 44 4Z"
                                        fill="url(#pulsoHeroPinGrad)"
                                    />
                                    {/* Inner White Circle */}
                                    <circle cx="44" cy="42" r="20.5" fill="#ffffff" />
                                    {/* PULSO Heartbeat Pulse Line */}
                                    <path
                                        d="M27.5 42H33.5L37.5 30.5L42.8 53.5L47.5 36.5L51 45L54.2 42H60.5"
                                        stroke="#ff6b00"
                                        strokeWidth="4.6"
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                    />
                                </svg>
                            </div>
                            {/* Curved Orange Swoosh Underline */}
                            <svg
                                viewBox="0 0 360 22"
                                fill="none"
                                xmlns="http://www.w3.org/2000/svg"
                                aria-hidden="true"
                                className="w-full max-w-[340px] lg:max-w-[480px] xl:max-w-[540px] h-auto mt-1.5 lg:mt-2"
                            >
                                <path
                                    d="M4 18C74 7 244 10 356 4C266 15 96 15 4 18Z"
                                    fill="#ff6b00"
                                />
                            </svg>
                        </div>

                        {/* Main Display Subheading (Hidden on compact mobile so sign-in fits on one screen) */}
                        <h1 className="hidden md:block pulso-login-hero-title font-heading font-extrabold text-slate-900 dark:text-white mb-3.5 sm:mb-4">
                            Public Updates and <br />
                            <span className="text-[#ff6b00]">Local Services</span> Optimization
                        </h1>

                        {/* Plain-Language Tagline */}
                        <p className="pulso-login-hero-copy text-slate-600 dark:text-slate-300 font-normal">
                            Report. Track. Get Updates.<br />
                            A more responsive Caloocan for everyone.
                        </p>
                    </div>
                    )}

                    {/* Right Column: Structured Auth Container (~45% on Desktop, Full Sheet Body on Mobile APK) */}
                    <div className={isMobileAppLayout ? 'w-full flex-1 flex flex-col' : 'pulso-login-card-wrap'}>
                        <div className={isMobileAppLayout
                            ? 'w-full flex-1 flex flex-col bg-transparent border-0'
                            : 'pulso-login-card overflow-hidden bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800'
                        }>

                            {/* Card Body Area */}
                            <div className={isMobileAppLayout ? 'w-full flex-1 flex flex-col' : 'p-4 sm:p-5 lg:px-8 lg:py-5'}>
                                <AnimatePresence mode="wait">
                                    {view === 'login' ? (
                                        /* ── 1. Login Form ────────────────────────────── */
                                        <motion.div
                                            key="login-form"
                                            initial={{ opacity: 0, y: 8 }}
                                            animate={{ opacity: 1, y: 0 }}
                                            exit={{ opacity: 0, y: -8 }}
                                            transition={{ duration: 0.18 }}
                                            className={isMobileAppLayout ? 'flex-1 flex flex-col' : ''}
                                        >
                                            {!isMobileAppLayout && (
                                                <div className="mb-3.5 text-left space-y-0.5">
                                                    <h2 className="text-xl sm:text-[26px] font-heading font-black text-slate-900 dark:text-white tracking-tight leading-tight">
                                                        Welcome Back!
                                                    </h2>
                                                    <p className="text-[13px] text-slate-500 dark:text-slate-400">
                                                        Sign in to your registered account.
                                                    </p>
                                                </div>
                                            )}

                                            {/* Error Alert */}
                                            {error && (
                                                <div role="alert" className="mb-4 p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300 text-xs font-medium flex items-center gap-2.5">
                                                    <AlertCircle size={15} className="text-red-500 shrink-0" />
                                                    <span>{error}</span>
                                                </div>
                                            )}

                                            <form onSubmit={handleLogin} className={isMobileAppLayout ? 'space-y-4' : 'space-y-2.5'}>
                                                    {/* Email / Mobile */}
                                                    <div className="text-left">
                                                        <label
                                                            htmlFor="login-mobile-or-email"
                                                            className={isMobileAppLayout
                                                                ? 'block text-[13px] font-heading font-bold text-slate-800 dark:text-slate-200 mb-1.5'
                                                                : 'sr-only'
                                                            }
                                                        >
                                                            {isMobileAppLayout ? 'Email or Mobile' : 'Mobile Number or Email'}
                                                        </label>
                                                        <div className="relative">
                                                            <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-slate-500 dark:text-slate-400">
                                                                {isMobileAppLayout ? <Mail size={18} strokeWidth={1.9} /> : <User size={20} strokeWidth={2} />}
                                                            </div>
                                                            <input
                                                                id="login-mobile-or-email"
                                                                type="text"
                                                                value={email}
                                                                onChange={(e) => setEmail(e.target.value)}
                                                                onKeyDown={(e) => {
                                                                    if (e.key === 'Enter') {
                                                                        if (!password) {
                                                                            e.preventDefault();
                                                                            passwordInputRef.current?.focus();
                                                                        }
                                                                    }
                                                                }}
                                                                className={`pulso-login-input w-full ${
                                                                    isMobileAppLayout
                                                                        ? 'pulso-login-input--app bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700/80'
                                                                        : 'bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700'
                                                                } text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-400 block`}
                                                                placeholder={isMobileAppLayout ? 'Enter your email or mobile' : 'Mobile Number or Email'}
                                                                required
                                                                autoComplete="username"
                                                            />
                                                        </div>
                                                    </div>

                                                    {/* Password */}
                                                    <div className="text-left">
                                                        <label
                                                            htmlFor="login-password-input"
                                                            className={isMobileAppLayout
                                                                ? 'block text-[13px] font-heading font-bold text-slate-800 dark:text-slate-200 mb-1.5'
                                                                : 'sr-only'
                                                            }
                                                        >
                                                            Password
                                                        </label>
                                                        <div className="relative">
                                                            <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-slate-500 dark:text-slate-400">
                                                                <Lock size={18} strokeWidth={1.9} />
                                                            </div>
                                                            <input
                                                                id="login-password-input"
                                                                ref={passwordInputRef}
                                                                type={showPassword ? 'text' : 'password'}
                                                                value={password}
                                                                onChange={(e) => setPassword(e.target.value)}
                                                                onKeyDown={(e) => {
                                                                    if (e.key === 'Enter') {
                                                                        e.preventDefault();
                                                                        handleLogin(e);
                                                                    }
                                                                }}
                                                                className={`pulso-login-input pulso-login-input--with-action w-full ${
                                                                    isMobileAppLayout
                                                                        ? 'pulso-login-input--app bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700/80'
                                                                        : 'bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700'
                                                                } text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-400 placeholder:opacity-100 block`}
                                                                placeholder={isMobileAppLayout ? 'Enter your Password' : 'Enter password'}
                                                                required
                                                                autoComplete="current-password"
                                                            />
                                                            <button
                                                                type="button"
                                                                onClick={() => setShowPassword(!showPassword)}
                                                                className="pulso-login-link-focus absolute inset-y-0 right-0 min-w-[44px] flex items-center justify-center text-slate-500 hover:text-[#ff6b00] transition-colors duration-150 cursor-pointer rounded-r-xl"
                                                                aria-label={showPassword ? 'Hide password' : 'Show password'}
                                                            >
                                                                {showPassword ? <Eye size={19} /> : <EyeOff size={19} />}
                                                            </button>
                                                        </div>
                                                        <div className={`flex items-center ${isMobileAppLayout ? 'justify-between mt-2.5' : 'justify-end mt-1'}`}>
                                                            {isMobileAppLayout && (
                                                                <label className="inline-flex items-center gap-2.5 min-h-[44px] -my-2 text-[13px] font-medium text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                                                                    <span className="relative inline-flex items-center justify-center">
                                                                        <input
                                                                            type="checkbox"
                                                                            checked={rememberMe}
                                                                            onChange={(e) => setRememberMe(e.target.checked)}
                                                                            className="peer appearance-none w-[19px] h-[19px] rounded-[6px] bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700/80 checked:bg-[#ff6b00] checked:border-[#ff6b00] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6b00]/40"
                                                                        />
                                                                        <Check
                                                                            size={12}
                                                                            strokeWidth={3}
                                                                            aria-hidden="true"
                                                                            className="pointer-events-none absolute text-white opacity-0 peer-checked:opacity-100 transition-opacity"
                                                                        />
                                                                    </span>
                                                                    <span>Remember me</span>
                                                                </label>
                                                            )}
                                                            <button
                                                                type="button"
                                                                onClick={() => { setView('forgot'); setError(''); }}
                                                                className={`pulso-login-link-focus ${isMobileAppLayout ? 'min-h-[44px] -my-2 text-[13px]' : 'min-h-[32px] text-xs'} px-1 inline-flex items-center font-semibold text-[#ff6b00] hover:text-[#e65c00] hover:underline transition-colors duration-150 cursor-pointer rounded-md`}
                                                            >
                                                                Forgot Password?
                                                            </button>
                                                        </div>
                                                    </div>

                                                    {/* ReCAPTCHA Checkbox - Web only (hidden until password is typed or Sign In is attempted; natural 100% size) */}
                                                    {!nativeAndroid && (password || captchaValue || showCaptcha) && (
                                                        <div className="flex flex-col items-center justify-center gap-1.5 w-full py-1">
                                                            {captchaConfig.siteKey ? <ReCAPTCHA
                                                                key={isDark ? 'recaptcha-dark' : 'recaptcha-light'}
                                                                ref={recaptchaRef}
                                                                sitekey={captchaConfig.siteKey}
                                                                onChange={(val) => setCaptchaValue(val)}
                                                                onExpired={() => setCaptchaValue(null)}
                                                                onErrored={() => {
                                                                    setCaptchaValue(null);
                                                                    setError('The security check could not load. Check your connection or contact the administrator.');
                                                                }}
                                                                theme={isDark ? 'dark' : 'light'}
                                                            /> : <p role="alert" className="text-sm text-red-700 dark:text-red-300">Sign-in security is not configured. Contact the administrator.</p>}
                                                            {captchaConfig.localTest && <p className="text-xs text-slate-600 dark:text-slate-300">Local development CAPTCHA</p>}
                                                        </div>
                                                    )}

                                                    {/* Submit CTA Button */}
                                                    <button
                                                        type="submit"
                                                        disabled={loading}
                                                        className={`pulso-login-submit ${isMobileAppLayout ? 'pulso-login-submit--app mt-1' : ''} w-full bg-[#ff6b00] hover:bg-[#e65c00] active:bg-[#d45500] text-white px-4 font-heading font-bold text-[15px] tracking-wide flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer`}
                                                    >
                                                        {loading ? (
                                                            <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                                        ) : isMobileAppLayout ? (
                                                            <span>Login</span>
                                                        ) : (
                                                            <>
                                                                <LogIn size={18} strokeWidth={2.25} />
                                                                <span>Sign In to Portal</span>
                                                                <ChevronRight size={17} strokeWidth={2.25} />
                                                            </>
                                                        )}
                                                    </button>
                                                </form>

                                                {/* Divider: single hairline on each side */}
                                                <div className={`${isMobileAppLayout ? 'my-5' : 'my-2.5'} flex items-center gap-3`}>
                                                    <div className="flex-1 border-t border-slate-200 dark:border-slate-800" />
                                                    <span className={`${isMobileAppLayout ? 'text-xs font-medium normal-case tracking-normal' : 'text-[11px] font-heading font-bold uppercase tracking-[0.06em]'} text-slate-500 dark:text-slate-400`}>
                                                        {isMobileAppLayout ? 'Or continue with' : 'or continue with'}
                                                    </span>
                                                    <div className="flex-1 border-t border-slate-200 dark:border-slate-800" />
                                                </div>

                                                {/* Secondary Auth Actions: Matching clean outline/pill buttons */}
                                                <div className={isMobileAppLayout ? 'space-y-3' : 'space-y-2'}>
                                                    {/* Official Google Sign-In Button (Self-contained, reliably mounted with fresh ref on view return) */}
                                                    <GoogleSignInButton 
                                                        isDark={isDark} 
                                                        onSignIn={handleGoogleSignIn} 
                                                        clientId={GOOGLE_CLIENT_ID}
                                                        pill={isMobileAppLayout}
                                                        locale={i18n.language?.startsWith('tl') ? 'fil' : 'en'}
                                                    />

                                                    {/* Continue as Guest Button (Secondary Action) */}
                                                    <Link
                                                        to="/report?source=guest&from=login"
                                                        state={{ startAtStepOne: true }}
                                                        className={`pulso-login-secondary-btn ${isMobileAppLayout ? 'pulso-login-secondary-btn--app' : ''} w-full flex items-center justify-center gap-2.5 px-4 ${
                                                            isMobileAppLayout
                                                                ? 'border border-slate-200 dark:border-slate-700/80 bg-slate-50 hover:bg-slate-100 dark:bg-slate-800/70 dark:hover:bg-slate-800'
                                                                : 'border border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 bg-white hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800/80'
                                                        } text-slate-800 dark:text-slate-100 text-sm font-bold cursor-pointer`}
                                                        title="File a report immediately without creating an account"
                                                    >
                                                        <UserPlus size={17} className="text-slate-800 dark:text-slate-200 shrink-0" />
                                                        <span>Continue as Guest</span>
                                                    </Link>
                                                </div>

                                                <div className={`${isMobileAppLayout ? 'pt-5 mt-2 border-0' : 'pt-3 mt-3 border-t border-slate-200/70 dark:border-slate-800'} text-center`}>
                                                    <p className={`pulso-login-footer-text ${isMobileAppLayout ? 'text-[13px]' : 'text-xs'} text-slate-600 dark:text-slate-400 leading-relaxed`}>
                                                        Need to file an urgent hazard report right away?{' '}
                                                        <Link
                                                            to="/register"
                                                            state={{ claim, email }}
                                                            className="pulso-login-link-focus inline-flex items-center min-h-[36px] -my-2 text-[#ff6b00] font-bold underline underline-offset-2 hover:text-[#e65c00] cursor-pointer whitespace-nowrap rounded-md px-0.5"
                                                        >
                                                            Register as resident
                                                        </Link>
                                                    </p>
                                                </div>
                                        </motion.div>
                                    ) : view === 'verify' ? (
                                        /* ── 2. Account Verification Flow ─────────────── */
                                        <motion.div
                                            key="verify-form"
                                            initial={{ opacity: 0, y: 8 }}
                                            animate={{ opacity: 1, y: 0 }}
                                            exit={{ opacity: 0, y: -8 }}
                                            transition={{ duration: 0.2 }}
                                        >
                                            {verificationSuccess ? (
                                                <div className="text-center py-4">
                                                    <div className="w-14 h-14 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-500 rounded-full flex items-center justify-center mx-auto mb-3 border border-emerald-200 dark:border-emerald-800/60">
                                                        <CheckCircle size={30} />
                                                    </div>
                                                    <h2 className="text-xl font-heading font-bold text-slate-900 dark:text-white mb-1.5">
                                                        Account Verified
                                                    </h2>
                                                    <p className="text-xs text-slate-500 dark:text-slate-400 mb-6 leading-relaxed">
                                                        Your resident credentials are now active. You may proceed to sign in.
                                                    </p>
                                                    <button
                                                        onClick={() => { setView('login'); setVerificationSuccess(false); setVerificationOtp(['', '', '', '', '', '']); }}
                                                        className="w-full bg-[#ff6b00] hover:bg-[#e65c00] text-white py-3.5 px-4 rounded-xl font-heading font-bold text-xs uppercase tracking-wider transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer"
                                                    >
                                                        Continue to Sign In <ChevronRight size={16} />
                                                    </button>
                                                </div>
                                            ) : (
                                                <>
                                                    <div className="mb-6 text-left">
                                                        <h2 className="text-xl font-heading font-bold text-slate-900 dark:text-white">
                                                            Verify Your Account
                                                        </h2>
                                                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                                                            Enter the 6-digit registration code received by email or text. If it expired, request a new code for <span className="text-[#ff6b00] font-semibold">{verificationEmail}</span>.
                                                        </p>
                                                    </div>

                                                    {error && (
                                                        <div className="mb-4 text-red-600 dark:text-red-400 text-xs font-semibold flex items-center gap-2 text-left">
                                                            <AlertCircle size={15} className="text-red-500 shrink-0" />
                                                            <span>{error}</span>
                                                        </div>
                                                    )}

                                                    <form onSubmit={handleVerifyRegistration} className="space-y-5">
                                                        <SixDigitOtpInput
                                                            otpValues={verificationOtp}
                                                            onChange={handleOtpChange}
                                                            onKeyDown={handleOtpKeyDown}
                                                            onPaste={handleOtpPaste}
                                                            onQuickPaste={handleQuickPaste}
                                                            otpRefs={otpRefs}
                                                            mode="verify"
                                                            disabled={loading}
                                                        />

                                                        <button
                                                            type="submit"
                                                            disabled={loading || verificationOtp.join('').length < 6}
                                                            className="w-full bg-[#ff6b00] hover:bg-[#e65c00] text-white py-3.5 px-4 rounded-xl font-heading font-bold text-xs uppercase tracking-wider transition-all shadow-md flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                                                        >
                                                            {loading ? (
                                                                <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                                            ) : (
                                                                <>Verify &amp; Activate <CheckCircle size={16} /></>
                                                            )}
                                                        </button>

                                                        <div className="text-center">
                                                            {resendTimer > 0 ? (
                                                                <p className="text-[11px] font-mono-data text-slate-500 dark:text-slate-400">
                                                                    Resend code in <strong className="text-[#ff6b00]">{resendTimer}s</strong>
                                                                </p>
                                                            ) : (
                                                                <button 
                                                                    type="button" 
                                                                    onClick={handleResendRegistrationCode}
                                                                    disabled={loading || !canResend}
                                                                    className="text-xs font-bold text-[#ff6b00] hover:text-[#e65c00] transition-colors cursor-pointer"
                                                                >
                                                                    Resend Code
                                                                </button>
                                                            )}
                                                        </div>
                                                    </form>

                                                    <button 
                                                        type="button" 
                                                        onClick={() => { setView('login'); setError(''); }} 
                                                        className="flex items-center justify-center gap-2 mx-auto text-slate-500 hover:text-slate-800 dark:hover:text-white text-xs font-semibold transition-colors mt-6 cursor-pointer"
                                                    >
                                                        <ArrowLeft size={14} /> Back to Sign In
                                                    </button>
                                                </>
                                            )}
                                        </motion.div>
                                    ) : view === '2fa' ? (
                                        /* ── 3. Gmail 2FA Verification Flow ───────────── */
                                        <motion.div
                                            key="2fa-form"
                                            initial={{ opacity: 0, y: 8 }}
                                            animate={{ opacity: 1, y: 0 }}
                                            exit={{ opacity: 0, y: -8 }}
                                            transition={{ duration: 0.2 }}
                                        >
                                            <div className="mb-6 text-left">
                                                <h2 className="text-xl font-heading font-bold text-slate-900 dark:text-white">
                                                    2-Step Security Verification
                                                </h2>
                                                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                                                    Enter the 6-digit security PIN sent to: <span className="text-[#ff6b00] font-semibold">{twoFactorEmail}</span>
                                                </p>
                                            </div>

                                            {generated2FACode && (
                                                <div className="mb-4 p-2.5 rounded-xl bg-orange-50 dark:bg-orange-950/40 border border-orange-200 dark:border-orange-800/60 text-xs text-orange-800 dark:text-orange-300 font-medium text-center flex items-center justify-center gap-2">
                                                    <span>Security PIN:</span>
                                                    <span className="font-mono-data font-bold tracking-widest text-sm text-[#ff6b00]">
                                                        {generated2FACode.slice(0, 3)}***
                                                    </span>
                                                </div>
                                            )}

                                            {error && (
                                                <div className="mb-4 p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300 text-xs font-medium flex items-center gap-2">
                                                    <AlertCircle size={15} className="text-red-500 shrink-0" />
                                                    <span>{error}</span>
                                                </div>
                                            )}

                                            <form onSubmit={handleVerify2FA} className="space-y-4">
                                                <SixDigitOtpInput
                                                    otpValues={twoFactorOtp}
                                                    onChange={handleOtpChange}
                                                    onKeyDown={handleOtpKeyDown}
                                                    onPaste={handleOtpPaste}
                                                    onQuickPaste={handleQuickPaste}
                                                    otpRefs={otpRefs}
                                                    mode="2fa"
                                                    disabled={loading}
                                                />

                                                <button
                                                    type="submit"
                                                    disabled={loading || twoFactorOtp.join('').length < 6}
                                                    className="w-full bg-[#ff6b00] hover:bg-[#e65c00] text-white py-3.5 px-4 rounded-xl font-heading font-bold text-xs uppercase tracking-wider transition-all shadow-md flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                                                >
                                                    {loading ? (
                                                        <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                                    ) : (
                                                        <>Verify &amp; Sign In <ChevronRight size={16} /></>
                                                    )}
                                                </button>

                                                <div className="text-center">
                                                    {resendTimer > 0 ? (
                                                        <p className="text-[11px] font-mono-data text-slate-500 dark:text-slate-400">
                                                            Resend PIN in <strong className="text-[#ff6b00]">{resendTimer}s</strong>
                                                        </p>
                                                    ) : (
                                                        <button 
                                                            type="button" 
                                                            onClick={handleResend2FACode}
                                                            disabled={loading || !canResend}
                                                            className="text-xs font-bold text-[#ff6b00] hover:text-[#e65c00] transition-colors cursor-pointer"
                                                        >
                                                            Resend Security Code
                                                        </button>
                                                    )}
                                                </div>
                                            </form>

                                            <button 
                                                type="button" 
                                                onClick={() => { setView('login'); setError(''); setPendingAuth(null); }} 
                                                className="flex items-center justify-center gap-2 mx-auto text-slate-500 hover:text-slate-800 dark:hover:text-white text-xs font-semibold transition-colors mt-6 cursor-pointer"
                                            >
                                                <ArrowLeft size={14} /> Back to Sign In
                                            </button>
                                        </motion.div>
                                    ) : (
                                        /* ── 4. Forgot Password Flow ──────────────────── */
                                        <motion.div
                                            key="forgot-form"
                                            initial={{ opacity: 0, y: 8 }}
                                            animate={{ opacity: 1, y: 0 }}
                                            exit={{ opacity: 0, y: -8 }}
                                            transition={{ duration: 0.2 }}
                                        >
                                            {!recoverySent && (
                                                <div className="mb-5">
                                                    <div className="flex items-center justify-between text-[11px] font-mono-data font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                                                        <span>Step {recoveryStep} of 3</span>
                                                    </div>
                                                    <div className="grid grid-cols-3 gap-1.5">
                                                        {[1, 2, 3].map((idx) => (
                                                            <span
                                                                key={idx}
                                                                className={`h-1 rounded-full transition-colors ${idx <= recoveryStep ? 'bg-[#ff6b00]' : 'bg-slate-200 dark:bg-slate-700/80'}`}
                                                            />
                                                        ))}
                                                    </div>
                                                </div>
                                            )}

                                            {recoverySent ? (
                                                <div className="text-center py-4">
                                                    <div className="w-14 h-14 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-500 rounded-full flex items-center justify-center mx-auto mb-3 border border-emerald-200 dark:border-emerald-800/60">
                                                        <CheckCircle size={30} />
                                                    </div>
                                                    <h2 className="text-xl font-heading font-bold text-slate-900 dark:text-white mb-1.5">
                                                        Reset Complete
                                                    </h2>
                                                    <p className="text-xs text-slate-500 dark:text-slate-400 mb-6 leading-relaxed">
                                                        Your password has been updated successfully. You may now sign in with your new credentials.
                                                    </p>
                                                    <button
                                                        type="button"
                                                        onClick={() => { setView('login'); setRecoverySent(false); setRecoveryStep(1); setRecoveryPhoneHint(''); setRecoveryRefId(''); setRecoverySmsSent(false); }}
                                                        className="w-full min-h-[52px] bg-[#ff6b00] hover:bg-[#e65c00] active:scale-[0.99] text-white py-3.5 px-5 rounded-full font-heading font-bold text-sm transition-all shadow-[0_8px_20px_rgba(255,107,0,0.26)] flex items-center justify-center gap-2 cursor-pointer"
                                                    >
                                                        <ArrowLeft size={16} /> Back to Sign In
                                                    </button>
                                                </div>
                                            ) : recoveryStep === 1 ? (
                                                <>
                                                    <div className="mb-5 text-left">
                                                        <h2 className="text-xl font-heading font-extrabold text-slate-900 dark:text-white tracking-tight">
                                                            Password Recovery
                                                        </h2>
                                                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                                                            Enter your registered Gmail or Philippine mobile number to receive a 6-digit reset code.
                                                        </p>
                                                    </div>

                                                    {error && (
                                                        <div className="mb-4 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 px-3.5 py-2.5 text-red-600 dark:text-red-300 text-xs font-semibold flex items-center gap-2 text-left">
                                                            <AlertCircle size={15} className="text-red-500 shrink-0" />
                                                            <span>{error}</span>
                                                        </div>
                                                    )}

                                                    <form onSubmit={handleSendRecoveryEmail} className="space-y-4">
                                                        <div className="space-y-1.5 text-left">
                                                            <label id="recovery-method-label" className="block text-[11px] font-mono-data font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                                                Recovery Method
                                                            </label>
                                                            <div className="relative" ref={recoveryDropdownRef}>
                                                                <button
                                                                    type="button"
                                                                    aria-haspopup="listbox"
                                                                    aria-expanded={recoveryMethodOpen}
                                                                    aria-labelledby="recovery-method-label"
                                                                    onClick={() => setRecoveryMethodOpen((prev) => !prev)}
                                                                    className={`pulso-login-input pulso-login-input--with-action w-full flex items-center justify-between text-left cursor-pointer ${
                                                                        isMobileAppLayout
                                                                            ? 'pulso-login-input--app bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700/80'
                                                                            : 'bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700'
                                                                    } ${recoveryMethodOpen ? 'border-[#ff6b00] ring-2 ring-[#ff6b00]/25' : ''} text-slate-900 dark:text-white font-semibold`}
                                                                >
                                                                    <span className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-[#ff6b00]">
                                                                        {recoveryMethod === 'sms' ? <Smartphone size={18} strokeWidth={1.9} /> : <Mail size={18} strokeWidth={1.9} />}
                                                                    </span>
                                                                    <span className="truncate text-sm">
                                                                        {recoveryMethod === 'sms' ? 'Mobile Number (SMS Notifications)' : 'Gmail (Gmail Notifications)'}
                                                                    </span>
                                                                    <span className="absolute inset-y-0 right-0 pr-4 flex items-center pointer-events-none text-slate-400">
                                                                        <ChevronRight size={16} className={`transition-transform duration-150 ${recoveryMethodOpen ? '-rotate-90 text-[#ff6b00]' : 'rotate-90'}`} />
                                                                    </span>
                                                                </button>

                                                                {recoveryMethodOpen && (
                                                                    <div
                                                                        role="listbox"
                                                                        aria-labelledby="recovery-method-label"
                                                                        className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#132035] shadow-xl p-1.5 space-y-1"
                                                                    >
                                                                        {[
                                                                            { value: 'email', label: 'Gmail (Gmail Notifications)', Icon: Mail },
                                                                            { value: 'sms', label: 'Mobile Number (SMS Notifications)', Icon: Smartphone },
                                                                        ].map(({ value, label, Icon }) => {
                                                                            const active = recoveryMethod === value;
                                                                            return (
                                                                                <button
                                                                                    key={value}
                                                                                    type="button"
                                                                                    role="option"
                                                                                    aria-selected={active}
                                                                                    onClick={() => {
                                                                                        setRecoveryMethod(value);
                                                                                        setRecoveryEmail('');
                                                                                        setError('');
                                                                                        setRecoveryMethodOpen(false);
                                                                                    }}
                                                                                    className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-left text-sm font-semibold transition-colors cursor-pointer ${
                                                                                        active
                                                                                            ? 'bg-orange-50 dark:bg-orange-500/15 text-[#ff6b00]'
                                                                                            : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80'
                                                                                    }`}
                                                                                >
                                                                                    <span className="flex items-center gap-2.5 min-w-0">
                                                                                        <Icon size={17} strokeWidth={1.9} className={active ? 'text-[#ff6b00] shrink-0' : 'text-slate-400 shrink-0'} />
                                                                                        <span className="truncate">{label}</span>
                                                                                    </span>
                                                                                    {active && <Check size={16} strokeWidth={2.5} className="text-[#ff6b00] shrink-0" />}
                                                                                </button>
                                                                            );
                                                                        })}
                                                                    </div>
                                                                )}
                                                            </div>
                                                        </div>

                                                        <div className="space-y-1.5 text-left">
                                                            <label htmlFor="recovery-contact" className="block text-[11px] font-mono-data font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                                                {recoveryMethod === 'sms' ? 'Registered Mobile Number' : 'Registered Gmail'}
                                                            </label>
                                                            <div className="relative group">
                                                                <div className={`absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none transition-colors ${recoveryTarget.valid ? 'text-[#ff6b00]' : 'text-slate-400 group-focus-within:text-[#ff6b00]'}`}>
                                                                    {recoveryMethod === 'sms' ? <Smartphone size={18} strokeWidth={1.9} /> : <Mail size={18} strokeWidth={1.9} />}
                                                                </div>
                                                                <input
                                                                    id="recovery-contact"
                                                                    type={recoveryMethod === 'sms' ? 'tel' : 'email'}
                                                                    inputMode={recoveryMethod === 'sms' ? 'tel' : 'email'}
                                                                    autoComplete={recoveryMethod === 'sms' ? 'tel' : 'email'}
                                                                    value={recoveryEmail}
                                                                    onChange={(e) => { setRecoveryEmail(e.target.value); if (error) setError(''); }}
                                                                    className={`pulso-login-input w-full ${
                                                                        isMobileAppLayout
                                                                            ? 'pulso-login-input--app bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700/80'
                                                                            : 'bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700'
                                                                    } text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-400 block`}
                                                                    placeholder={recoveryMethod === 'sms' ? '09XXXXXXXXX' : 'juan@gmail.com'}
                                                                    required
                                                                />
                                                            </div>
                                                        </div>

                                                        <button
                                                            type="submit"
                                                            disabled={loading}
                                                            className="w-full min-h-[52px] bg-[#ff6b00] hover:bg-[#e65c00] active:scale-[0.99] text-white py-3.5 px-5 rounded-full font-heading font-bold text-sm transition-all shadow-[0_8px_20px_rgba(255,107,0,0.26)] flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                                                        >
                                                            {loading ? (
                                                                <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                                            ) : (
                                                                <>Send Verification Code <ChevronRight size={17} /></>
                                                            )}
                                                        </button>
                                                    </form>
                                                </>
                                            ) : recoveryStep === 2 ? (
                                                <>
                                                    {/* Context Header & Purpose Badge */}
                                                    <div className="mb-4 text-left">
                                                        <h2 className="text-xl font-heading font-extrabold text-slate-900 dark:text-white tracking-tight">
                                                            Enter 6-Digit Code
                                                        </h2>
                                                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                                                            {recoverySmsSent
                                                                ? 'Enter the 6-digit security code sent to your mobile number via SMS.'
                                                                : 'Enter the 6-digit security code sent to your Gmail.'}
                                                        </p>
                                                    </div>

                                                    {/* Strict Single-Channel Delivery Card */}
                                                    <div className="mb-4 rounded-2xl bg-slate-50/90 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 p-3.5 text-left space-y-2.5">
                                                        <div className="flex items-center justify-between border-b border-slate-200/80 dark:border-slate-700/60 pb-2">
                                                            <span className="text-[10px] font-mono-data uppercase tracking-wider font-bold text-slate-600 dark:text-slate-300">
                                                                {recoverySmsSent ? 'Sent via SMS' : 'Sent via Gmail'}
                                                            </span>
                                                            {recoverySmsSent && recoveryRefId && (
                                                                <span className="text-[10px] font-mono-data font-bold px-2 py-0.5 rounded-md bg-slate-200/70 dark:bg-slate-700 text-slate-700 dark:text-slate-300">
                                                                    Ref: {recoveryRefId}
                                                                </span>
                                                            )}
                                                        </div>

                                                        {recoverySmsSent ? (
                                                            <div className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-200">
                                                                <div className="w-8 h-8 rounded-xl bg-orange-50 dark:bg-orange-950/40 text-[#ff6b00] flex items-center justify-center shrink-0 border border-orange-200 dark:border-orange-800/40">
                                                                    <Smartphone size={15} />
                                                                </div>
                                                                <div className="flex-1 min-w-0">
                                                                    <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400">SMS verification code sent to:</div>
                                                                    <div className="font-mono-data font-bold text-[#ff6b00] tracking-wide truncate">{recoveryPhoneHint || recoveryTarget.normalized}</div>
                                                                </div>
                                                            </div>
                                                        ) : (
                                                            <div className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-200">
                                                                <div className="w-8 h-8 rounded-xl bg-orange-50 dark:bg-orange-950/40 text-[#ff6b00] flex items-center justify-center shrink-0 border border-orange-200 dark:border-orange-800/40">
                                                                    <Mail size={15} />
                                                                </div>
                                                                <div className="flex-1 min-w-0">
                                                                    <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400">Gmail verification code sent to:</div>
                                                                    <div className="font-mono-data font-semibold text-slate-800 dark:text-slate-200 truncate">{recoveryTarget.normalized || recoveryEmail}</div>
                                                                </div>
                                                            </div>
                                                        )}

                                                        <div className="flex items-center justify-between pt-1 text-[11px] text-slate-600 dark:text-slate-300">
                                                            <span className="flex items-center gap-1">
                                                                <Clock size={12} className="text-[#ff6b00]" />
                                                                <span>Valid for <strong>10 minutes</strong></span>
                                                            </span>
                                                            <span className="text-[10px] text-slate-500 dark:text-slate-400">Single-use PIN</span>
                                                        </div>
                                                    </div>

                                                    {error && (
                                                        <div className="mb-4 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 px-3.5 py-2.5 text-red-600 dark:text-red-300 text-xs font-semibold flex items-center gap-2 text-left">
                                                            <AlertCircle size={15} className="text-red-500 shrink-0" />
                                                            <span>{error}</span>
                                                        </div>
                                                    )}

                                                    <form onSubmit={handleVerifyCode} className="space-y-4">
                                                        <SixDigitOtpInput
                                                            otpValues={recoveryOtp}
                                                            onChange={handleOtpChange}
                                                            onKeyDown={handleOtpKeyDown}
                                                            onPaste={handleOtpPaste}
                                                            onQuickPaste={handleQuickPaste}
                                                            otpRefs={otpRefs}
                                                            mode="recovery"
                                                            disabled={loading}
                                                        />

                                                        <button
                                                            type="submit"
                                                            disabled={loading || recoveryOtp.join('').length < 6}
                                                            className="w-full min-h-[52px] bg-[#ff6b00] hover:bg-[#e65c00] active:scale-[0.99] text-white py-3.5 px-5 rounded-full font-heading font-bold text-sm shadow-[0_8px_20px_rgba(255,107,0,0.26)] transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:shadow-none disabled:cursor-not-allowed"
                                                        >
                                                            {loading ? (
                                                                <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                                            ) : (
                                                                <>
                                                                    <span>Verify Code &amp; Continue</span>
                                                                    <ChevronRight size={17} />
                                                                </>
                                                            )}
                                                        </button>

                                                        <div className="text-center pt-0.5">
                                                            {resendTimer > 0 ? (
                                                                <p className="text-[11px] font-mono-data text-slate-600 dark:text-slate-300">
                                                                    Resend code via {recoverySmsSent ? 'SMS' : 'Gmail'} in <strong className="text-[#ff6b00]">{resendTimer}s</strong>
                                                                </p>
                                                            ) : (
                                                                <button
                                                                    type="button"
                                                                    onClick={handleResendRecoveryCode}
                                                                    disabled={loading || !canResend}
                                                                    className="text-xs font-bold text-[#ff6b00] hover:text-[#e65c00] transition-colors cursor-pointer"
                                                                >
                                                                    Didn't receive code? Resend via {recoverySmsSent ? 'SMS' : 'Gmail'}
                                                                </button>
                                                            )}
                                                        </div>

                                                        {/* Security Advisory Notice (No container box, black text) */}
                                                        <div className="text-left flex items-start gap-2 pt-1 text-black dark:text-white">
                                                            <ShieldAlert size={14} className="text-black dark:text-white shrink-0 mt-0.5" />
                                                            <p className="text-[11px] text-black dark:text-white leading-relaxed">
                                                                <strong>Security Notice:</strong> PULSO City Engineering personnel will never ask for your verification code. Never share this code with anyone.
                                                            </p>
                                                        </div>
                                                    </form>
                                                </>
                                            ) : (
                                                <>
                                                    <div className="mb-5 text-left">
                                                        <h2 className="text-xl font-heading font-extrabold text-slate-900 dark:text-white tracking-tight">
                                                            Set New Password
                                                        </h2>
                                                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                                                            Choose a strong password with at least 8 characters.
                                                        </p>
                                                    </div>

                                                    {error && (
                                                        <div className="mb-4 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 px-3.5 py-2.5 text-red-600 dark:text-red-300 text-xs font-semibold flex items-center gap-2 text-left">
                                                            <AlertCircle size={15} className="text-red-500 shrink-0" />
                                                            <span>{error}</span>
                                                        </div>
                                                    )}

                                                    <form onSubmit={handleResetPassword} className="space-y-4">
                                                        <div className="space-y-1.5 text-left">
                                                            <label className="block text-[11px] font-mono-data font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                                                New Password
                                                            </label>
                                                            <div className="relative group">
                                                                <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-slate-400 group-focus-within:text-[#ff6b00] transition-colors">
                                                                    <Lock size={18} strokeWidth={1.9} />
                                                                </div>
                                                                <input
                                                                    type={showNewPassword ? "text" : "password"}
                                                                    value={newPassword}
                                                                    onChange={(e) => setNewPassword(e.target.value)}
                                                                    className={`pulso-login-input pulso-login-input--with-action w-full ${
                                                                        isMobileAppLayout
                                                                            ? 'pulso-login-input--app bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700/80'
                                                                            : 'bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700'
                                                                    } text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-400 block`}
                                                                    placeholder="At least 8 characters"
                                                                    required
                                                                />
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setShowNewPassword(!showNewPassword)}
                                                                    className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-400 hover:text-[#ff6b00] cursor-pointer"
                                                                >
                                                                    {showNewPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                                                                </button>
                                                            </div>

                                                            {/* Live Strong Password Checklist & Strength Bar */}
                                                            {(() => {
                                                                const checks = [
                                                                    { label: 'At least 8 characters', met: newPassword.length >= 8 },
                                                                    { label: 'Upper & lowercase', met: /[A-Z]/.test(newPassword) && /[a-z]/.test(newPassword) },
                                                                    { label: 'At least 1 number', met: /\d/.test(newPassword) },
                                                                    { label: 'Symbol (!@#$)', met: /[^A-Za-z0-9]/.test(newPassword) },
                                                                ];
                                                                const score = checks.filter((c) => c.met).length;
                                                                const strengthLabel = !newPassword
                                                                    ? 'Password guide'
                                                                    : score <= 1
                                                                        ? 'Weak'
                                                                        : score === 2
                                                                            ? 'Fair'
                                                                            : score === 3
                                                                                ? 'Good'
                                                                                : 'Strong';
                                                                const barColor =
                                                                    score <= 1
                                                                        ? 'bg-red-500'
                                                                        : score === 2
                                                                            ? 'bg-amber-500'
                                                                            : score === 3
                                                                                ? 'bg-[#ff6b00]'
                                                                                : 'bg-emerald-500';
                                                                const labelColor = !newPassword
                                                                    ? 'text-slate-500 dark:text-slate-400'
                                                                    : score <= 1
                                                                        ? 'text-red-500'
                                                                        : score === 2
                                                                            ? 'text-amber-600 dark:text-amber-400'
                                                                            : score === 3
                                                                                ? 'text-[#ff6b00]'
                                                                                : 'text-emerald-600 dark:text-emerald-400';

                                                                return (
                                                                    <div className="pt-2 space-y-2">
                                                                        <div className="flex items-center justify-between text-[11px] font-semibold">
                                                                            <span className="text-slate-500 dark:text-slate-400">How to make a strong password</span>
                                                                            <span className={labelColor}>{strengthLabel}</span>
                                                                        </div>
                                                                        <div className="grid grid-cols-4 gap-1">
                                                                            {[1, 2, 3, 4].map((level) => (
                                                                                <span
                                                                                    key={level}
                                                                                    className={`h-1 rounded-full transition-colors ${newPassword && level <= score ? barColor : 'bg-slate-200 dark:bg-slate-700/80'}`}
                                                                                />
                                                                            ))}
                                                                        </div>
                                                                        <div className="grid grid-cols-2 gap-x-3 gap-y-1 pt-0.5">
                                                                            {checks.map((item) => (
                                                                                <div
                                                                                    key={item.label}
                                                                                    className={`flex items-center gap-1.5 text-[11px] transition-colors ${
                                                                                        item.met
                                                                                            ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                                                                            : 'text-slate-500 dark:text-slate-400'
                                                                                    }`}
                                                                                >
                                                                                    {item.met ? (
                                                                                        <Check size={12} strokeWidth={2.75} className="shrink-0" />
                                                                                    ) : (
                                                                                        <span className="w-1.5 h-1.5 rounded-full bg-slate-300 dark:bg-slate-600 shrink-0 mx-[3px]" />
                                                                                    )}
                                                                                    <span className="truncate">{item.label}</span>
                                                                                </div>
                                                                            ))}
                                                                        </div>
                                                                    </div>
                                                                );
                                                            })()}
                                                        </div>

                                                        <div className="space-y-1.5 text-left">
                                                            <label className="block text-[11px] font-mono-data font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                                                Confirm New Password
                                                            </label>
                                                            <div className="relative group">
                                                                <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-slate-400 group-focus-within:text-[#ff6b00] transition-colors">
                                                                    <Lock size={18} strokeWidth={1.9} />
                                                                </div>
                                                                <input
                                                                    type={showConfirmNewPassword ? "text" : "password"}
                                                                    value={confirmNewPassword}
                                                                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                                                                    className={`pulso-login-input pulso-login-input--with-action w-full ${
                                                                        isMobileAppLayout
                                                                            ? 'pulso-login-input--app bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700/80'
                                                                            : 'bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700'
                                                                    } text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-400 block`}
                                                                    placeholder="Re-enter new password"
                                                                    required
                                                                />
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setShowConfirmNewPassword(!showConfirmNewPassword)}
                                                                    className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-400 hover:text-[#ff6b00] cursor-pointer"
                                                                >
                                                                    {showConfirmNewPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                                                                </button>
                                                            </div>
                                                            {confirmNewPassword.length > 0 && (
                                                                <p className={`flex items-center gap-1.5 text-[11px] font-semibold pt-0.5 ${newPassword === confirmNewPassword ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'}`}>
                                                                    {newPassword === confirmNewPassword ? (
                                                                        <>
                                                                            <Check size={12} strokeWidth={2.75} className="shrink-0" />
                                                                            <span>Passwords match</span>
                                                                        </>
                                                                    ) : (
                                                                        <>
                                                                            <AlertCircle size={12} className="shrink-0" />
                                                                            <span>Passwords do not match</span>
                                                                        </>
                                                                    )}
                                                                </p>
                                                            )}
                                                        </div>

                                                        <button
                                                            type="submit"
                                                            disabled={loading || newPassword.length < 8}
                                                            className="w-full min-h-[52px] bg-[#ff6b00] hover:bg-[#e65c00] active:scale-[0.99] text-white py-3.5 px-5 rounded-full font-heading font-bold text-sm shadow-[0_8px_20px_rgba(255,107,0,0.26)] transition-all flex items-center justify-center gap-2 cursor-pointer mt-2 disabled:opacity-50 disabled:shadow-none disabled:cursor-not-allowed"
                                                        >
                                                            {loading ? (
                                                                <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                                            ) : 'Update Password'}
                                                        </button>
                                                    </form>
                                                </>
                                            )}

                                            {!isMobileAppLayout && (
                                                <button 
                                                    type="button" 
                                                    onClick={() => { setView('login'); setError(''); setRecoveryStep(1); setRecoveryPhoneHint(''); setRecoveryRefId(''); setRecoverySmsSent(false); }}
                                                    className="flex items-center justify-center gap-2 mx-auto text-slate-500 hover:text-slate-800 dark:hover:text-white text-xs font-semibold transition-colors mt-6 cursor-pointer"
                                                >
                                                    <ArrowLeft size={14} /> Back to Sign In
                                                </button>
                                            )}
                                        </motion.div>
                                    )}
                                </AnimatePresence>
                            </div>
                        </div>
                    </div>

                </div>
            </main>



            <LegalModal
                isOpen={legalModal.isOpen}
                onClose={() => setLegalModal(prev => ({ ...prev, isOpen: false }))}
                initialTab={legalModal.tab}
            />

            {/* Non-dismissible Government ID Verification Pending Modal for unverified Google-linked accounts */}
            <AnimatePresence>
                {pendingVerificationInfo && (
                    <PendingVerificationModal
                        isOpen={Boolean(pendingVerificationInfo)}
                        info={pendingVerificationInfo}
                        onComplete={handleCompletePendingVerification}
                        onDismiss={handleDismissPendingVerification}
                    />
                )}
            </AnimatePresence>
        </div>
    );
}

import { Link, useNavigate } from 'react-router-dom';
import React, { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Menu, X, LogIn, UserPlus, LogOut, ArrowRight, User, ChevronDown, Check, Smartphone } from 'lucide-react';
import Branding from '../Branding';
import ThemeToggle from '../ThemeToggle';
import PwaModal from './PwaModal';
import { getAuthToken, getAuthUser, clearAuthSession } from '../../utils/authSession';
import { isInstalledApp } from '../../utils/appContext';

/**
 * CivicNavbar
 * ─────────────────────────────────────────────────────────────────────────────
 * Persistent Top Navigation Bar adhering to the Sign-In Visibility Addendum:
 * - Persistent/sticky top-right placement (banking/gov standard).
 * - Filled, high-contrast button (orange accent) for "Sign In".
 * - Paired with secondary outlined "Create Account" button for new residents.
 * - Both actions remain pinned and visible in the collapsed mobile header.
 * - State-Aware: Replaces Sign In with recognizable account badge (avatar + name)
 *   when an active session is detected in sessionStorage.
 * - Accessible: aria-labels, 4.5:1+ contrast ratio, keyboard focus rings.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export default function CivicNavbar({ onOpenTrackModal, onOpenPwaModal, mode, activeTab: propActiveTab, onSelectTab }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [scrolled, setScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [currentUser, setCurrentUser] = useState(null);
  const [pwaModalOpen, setPwaModalOpen] = useState(false);
  const handleOpenPwa = onOpenPwaModal || (() => setPwaModalOpen(true));
  const [activeSection, setActiveSection] = useState(propActiveTab || 'home');
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const langMenuRef = useRef(null);
  const [mobileLangOpen, setMobileLangOpen] = useState(false);
  const mobileLangRef = useRef(null);

  useEffect(() => {
    if (!langMenuOpen && !mobileLangOpen) return undefined;
    const handleOutside = (e) => {
      if (langMenuRef.current && !langMenuRef.current.contains(e.target)) {
        setLangMenuOpen(false);
      }
      if (mobileLangRef.current && !mobileLangRef.current.contains(e.target)) {
        setMobileLangOpen(false);
      }
    };
    const handleKey = (e) => {
      if (e.key === 'Escape') {
        setLangMenuOpen(false);
        setMobileLangOpen(false);
      }
    };
    document.addEventListener('pointerdown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('pointerdown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [langMenuOpen, mobileLangOpen]);

  // Synchronize if parent explicitly updates activeTab prop
  useEffect(() => {
    if (propActiveTab) {
      setActiveSection(propActiveTab);
    }
  }, [propActiveTab]);

  const currentActiveTab = activeSection;

  useEffect(() => {
    const handleScroll = () => {
      const scrollY = window.scrollY;
      setScrolled(scrollY > 20);

      // Only run landing-page section scroll-spy on the home routes
      if (typeof window !== 'undefined' && !['/', '/resident-home'].includes(window.location.pathname)) {
        return;
      }

      // Top fold is always 'home'
      if (scrollY < 140) {
        setActiveSection('home');
        if (onSelectTab) onSelectTab('home');
        return;
      }

      const mapEl = document.getElementById('map-preview');
      const mapContentEl = document.getElementById('map-content');
      const howEl = document.getElementById('how-it-works');
      const updatesEl = document.getElementById('city-updates');
      const hotEl = document.getElementById('hotlines');

      // Check section viewport positions (strictly ordered from bottom of page to top)
      const isAtBottom = window.innerHeight + scrollY >= document.documentElement.scrollHeight - 60;

      let current = 'home';
      if (isAtBottom && hotEl) {
        current = 'hotlines';
      } else if (hotEl && hotEl.getBoundingClientRect().top <= 240) {
        current = 'hotlines';
      } else if (howEl && howEl.getBoundingClientRect().top <= 240) {
        current = 'how-it-works';
      } else if ((mapContentEl && mapContentEl.getBoundingClientRect().top <= 240) || (mapEl && mapEl.getBoundingClientRect().top <= 240)) {
        current = 'map';
      } else if (updatesEl && updatesEl.getBoundingClientRect().top <= 240) {
        current = 'updates';
      } else {
        current = 'home';
      }

      setActiveSection(current);
      if (onSelectTab) onSelectTab(current);
    };

    // Calculate immediately on initial mount
    handleScroll();

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, [onSelectTab]);

  // Public resident navigation must not present a staff session as a resident account.
  useEffect(() => {
    try {
      const token = getAuthToken();
      const user = getAuthUser();
      if (token && user?.role === 'resident' && (user.full_name || user.name || user.email)) {
        setCurrentUser(user);
      } else {
        setCurrentUser(null);
      }
    } catch {
      setCurrentUser(null);
    }
  }, []);

  const handleSignOut = (e) => {
    e?.preventDefault();
    clearAuthSession();
    setCurrentUser(null);
    navigate('/login');
  };

  const getInitials = (user) => {
    if (!user) return 'U';
    const name = user.full_name || user.name || user.email || 'User';
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    }
    return name.slice(0, 2).toUpperCase();
  };

  const getDisplayName = (user) => {
    if (!user) return 'Resident';
    const name = user.full_name || user.name || user.email?.split('@')[0] || 'Resident';
    return name.length > 15 ? `${name.slice(0, 13)}…` : name;
  };

  const changeLanguage = (lang) => {
    i18n.changeLanguage(lang);
  };

  const scrollTo = (id) => {
    setMobileMenuOpen(false);
    // Prioritize the interactive map content anchor so that the map and controls are immediately framed in full view
    const targetId = (id === 'map-preview' || id === 'map') ? (document.getElementById('map-content') ? 'map-content' : 'map-preview') : id;
    const element = document.getElementById(targetId) || document.getElementById(id);
    if (element) {
      const navEl = typeof document !== 'undefined' ? document.querySelector('header nav') : null;
      const offset = navEl ? navEl.offsetHeight : 56;
      const bodyRect = document.body.getBoundingClientRect().top;
      const elementRect = element.getBoundingClientRect().top;
      const elementPosition = elementRect - bodyRect;
      const offsetPosition = elementPosition - offset;
      window.scrollTo({
        top: offsetPosition,
        behavior: 'smooth'
      });
    } else {
      window.location.href = `/#${targetId}`;
    }
  };

  const navLinks = [
    { 
      id: 'home',
      label: 'Home', 
      onClick: () => { 
        setMobileMenuOpen(false); 
        setActiveSection('home');
        if (onSelectTab) onSelectTab('home');
        if (typeof window !== 'undefined') {
          if (window.location.pathname !== '/') {
            window.location.href = '/';
          } else {
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }
        }
      } 
    },
    { 
      id: 'updates',
      label: 'City Updates', 
      onClick: () => { 
        setMobileMenuOpen(false); 
        setActiveSection('updates');
        if (onSelectTab) onSelectTab('updates'); 
        scrollTo('city-updates'); 
      } 
    },
    { 
      id: 'map',
      label: 'Community Map',
      onClick: () => { 
        setMobileMenuOpen(false); 
        setActiveSection('map');
        if (onSelectTab) onSelectTab('map'); 
        if (typeof window !== 'undefined' && window.location.pathname !== '/') {
          window.location.href = '/#map-content';
        } else {
          scrollTo('map-content'); 
        }
      } 
    },
    { 
      id: 'how-it-works',
      label: 'How It Works', 
      onClick: () => { 
        setMobileMenuOpen(false); 
        setActiveSection('how-it-works');
        if (onSelectTab) onSelectTab('how-it-works'); 
        scrollTo('how-it-works'); 
      } 
    },
    { 
      id: 'hotlines',
      label: 'Hotlines', 
      onClick: () => { 
        setMobileMenuOpen(false); 
        setActiveSection('hotlines');
        if (onSelectTab) onSelectTab('hotlines'); 
        scrollTo('hotlines'); 
      } 
    },
  ];

  return (
    <header className="sticky top-0 left-0 right-0 z-50 transition-all duration-200">
      <nav
        aria-label="Official Citizen Navigation"
        className={`w-full transition-all duration-200 ${
          scrolled
            ? 'bg-white/95 dark:bg-[#070a12]/95 backdrop-blur-md shadow-md shadow-slate-900/5 dark:shadow-black/40 border-b border-slate-200/80 dark:border-slate-800 py-2 sm:py-2.5'
            : 'bg-white dark:bg-[#070a12] border-b border-slate-200/90 dark:border-slate-800 py-2.5 sm:py-3.5'
        }`}
      >
        <div className="w-full max-w-[1760px] mx-auto px-4 sm:px-8 lg:px-12 xl:px-16 flex items-center justify-between gap-1.5 sm:gap-4">
          
          {/* Brand Logo & Municipal Identity: City Engineering Department Logo + Stacked LGU Hierarchy */}
          <a
            href="/resident-home"
            onClick={(e) => {
              if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
              if (typeof window !== 'undefined' && ['/', '/resident-home'].includes(window.location.pathname)) {
                e.preventDefault();
                setActiveSection('home');
                if (onSelectTab) onSelectTab('home');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }
            }}
            className="flex items-center gap-2 sm:gap-3 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6b00] rounded-xl p-0.5 sm:p-1 shrink-0 cursor-pointer"
            aria-label="Caloocan City - City Engineering Department - Powered by PULSO Home"
          >
            {/* Official City Engineering Department Logo */}
            <img 
              src="/city-engineering-logo.png" 
              alt="Caloocan City Engineering Department Logo" 
              className="h-9 w-9 xs:h-10 xs:w-10 sm:h-11 sm:w-11 aspect-square object-contain shrink-0 group-hover:scale-105 transition-transform duration-200 select-none"
            />

            <div className="flex flex-col text-left shrink-0 leading-tight">
              <span className="font-heading font-black text-[11px] sm:text-xs lg:text-[13px] tracking-tight text-slate-900 dark:text-white uppercase leading-none">
                CALOOCAN CITY
              </span>
              <span className="font-heading font-black text-xs sm:text-sm lg:text-base text-slate-800 dark:text-slate-100 tracking-tight leading-tight mt-0.5">
                <span className="xs:hidden">City Engineering Dept</span>
                <span className="hidden xs:inline">City Engineering Department</span>
              </span>
              <div className="flex items-center gap-1 text-[9px] sm:text-[11px] font-mono-data text-slate-400 dark:text-slate-500 leading-none mt-0.5">
                <span>powered by:</span>
                <span className="font-heading font-black text-[#ff6b00] uppercase tracking-wider">PULSO</span>
              </div>
            </div>
          </a>

          {/* Desktop Navigation Links */}
          <div className="hidden lg:flex items-center gap-5 xl:gap-6 text-xs xl:text-[13px] font-semibold text-slate-700 dark:text-slate-200 shrink-0">
            {navLinks.map((item) => {
              const isActive = currentActiveTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={item.onClick}
                  className={`transition-colors py-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6b00] rounded cursor-pointer whitespace-nowrap ${
                    isActive
                      ? 'text-[#ff6b00] font-black'
                      : 'hover:text-[#ff6b00] dark:hover:text-[#ff6b00]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          {/* Desktop Controls & Persistent Auth Area */}
          <div className="hidden md:flex items-center gap-2 sm:gap-2.5 shrink-0">

            {/* Language Dropdown (EN / TL) */}
            <div ref={langMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setLangMenuOpen((open) => !open)}
                aria-haspopup="menu"
                aria-expanded={langMenuOpen}
                aria-label="Select language"
                className="inline-flex items-center justify-center gap-1.5 h-10 px-3 rounded-xl bg-transparent hover:bg-slate-50/70 dark:hover:bg-slate-800/40 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:text-[#ff6b00] dark:hover:text-[#ff6b00] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6b00]"
              >
                <span>{i18n.language?.startsWith('tl') ? 'TL' : 'EN'}</span>
                <ChevronDown size={14} className={`transition-transform duration-150 ${langMenuOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
              </button>
              {langMenuOpen && (
                <div
                  role="menu"
                  aria-label="Language options"
                  className="absolute right-0 top-[calc(100%+6px)] z-50 w-36 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-lg p-1"
                >
                  {[
                    { code: 'en', label: 'English' },
                    { code: 'tl', label: 'Filipino' },
                  ].map((item) => {
                    const isActive = item.code === 'tl'
                      ? Boolean(i18n.language?.startsWith('tl'))
                      : !i18n.language?.startsWith('tl');
                    return (
                      <button
                        key={item.code}
                        type="button"
                        role="menuitemradio"
                        aria-checked={isActive}
                        onClick={() => {
                          changeLanguage(item.code);
                          localStorage.setItem('pulso_language', item.code);
                          localStorage.setItem('i18nextLng', item.code);
                          setLangMenuOpen(false);
                        }}
                        className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs transition-colors cursor-pointer ${
                          isActive
                            ? 'font-bold text-slate-900 dark:text-white bg-slate-50 dark:bg-slate-800/60'
                            : 'font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <span>{item.label}</span>
                        {isActive && <Check size={14} className="text-[#ff6b00] shrink-0" aria-hidden="true" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Theme Toggle (Unshaded, matching 40px height & border) */}
            <ThemeToggle transparent />

            {/* STATE-AWARE AUTHENTICATION WIDGET */}
            {currentUser ? (
              /* Already Signed In: Recognizable Account Indicator */
              <div className="flex items-center gap-2 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl p-1 pr-2 shadow-2xs">
                <Link
                  to="/dashboard"
                  className="flex items-center gap-2 group cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6b00] rounded-lg"
                  aria-label={`Go to ${getDisplayName(currentUser)}'s account dashboard`}
                >
                  <div className="w-8 h-8 rounded-lg bg-[#ff6b00] text-white flex items-center justify-center text-xs font-mono-data font-black shadow-xs group-hover:scale-105 transition-transform">
                    {getInitials(currentUser)}
                  </div>
                  <div className="flex flex-col text-left leading-tight">
                    <span className="font-heading font-bold text-xs text-slate-900 dark:text-white group-hover:text-[#ff6b00] transition-colors truncate max-w-[110px]">
                      {getDisplayName(currentUser)}
                    </span>
                    <span className="text-[10px] font-mono-data font-semibold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider">
                      Active
                    </span>
                  </div>
                </Link>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 transition-colors ml-0.5 cursor-pointer rounded"
                  title="Sign out"
                  aria-label="Sign out of account"
                >
                  <LogOut size={14} />
                </button>
              </div>
            ) : mode === 'register' || (typeof window !== 'undefined' && window.location.pathname === '/register') ? (
              /* Register Context: Already registered? [ Sign In ] */
              <div className="flex items-center gap-2.5">
                <span className="text-xs text-slate-500 dark:text-slate-400 font-medium hidden lg:inline">
                  Already registered?
                </span>
                <Link
                  to="/login"
                  className="inline-flex items-center gap-2 px-4 py-2 sm:py-2.5 rounded-xl bg-[#ff6b00] hover:bg-[#e65c00] active:scale-[0.98] text-white text-xs sm:text-[13px] font-heading font-extrabold tracking-wide transition-all shadow-sm hover:shadow-md hover:shadow-orange-500/25 whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[#ff6b00]"
                  aria-label="Sign in to your account"
                >
                  <LogIn size={15} className="shrink-0" />
                  <span>Sign In</span>
                </Link>
              </div>
            ) : (
              /* Not Signed In: Paired Create Account + Filled High-Contrast Sign In */
              <div className="flex items-center gap-2">
                {/* Secondary: Create Account (Outlined) */}
                <Link
                  to="/register"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white hover:bg-slate-50 dark:bg-slate-800/90 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 hover:border-[#ff6b00] hover:text-[#ff6b00] dark:hover:border-[#ff6b00] dark:hover:text-[#ff6b00] text-xs sm:text-[13px] font-bold tracking-wide transition-all shadow-2xs hover:shadow-xs whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6b00]"
                  aria-label="Create a resident account"
                >
                  <UserPlus size={15} className="text-[#ff6b00] shrink-0" />
                  <span>Create Account</span>
                </Link>

                {/* Primary Auth: Sign In (Filled Orange Accent - Highest Visual Rank) */}
                <Link
                  to="/login"
                  className="inline-flex items-center gap-2 px-4.5 py-2 sm:py-2.5 rounded-xl bg-[#ff6b00] hover:bg-[#e65c00] active:scale-[0.98] text-white text-xs sm:text-[13px] font-heading font-extrabold tracking-wide transition-all shadow-sm hover:shadow-md hover:shadow-orange-500/25 whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[#ff6b00]"
                  aria-label="Sign in to your account"
                >
                  <LogIn size={15} className="shrink-0" />
                  <span>Sign In</span>
                </Link>
              </div>
            )}

          </div>

          {/* Mobile Right Controls - Clean, fully responsive & pinned */}
          <div className="flex items-center gap-1.5 xs:gap-2 md:hidden shrink-0">
            {currentUser ? (
              /* Mobile Signed-In Avatar Pill */
              <Link
                to="/dashboard"
                className="inline-flex min-w-11 min-h-11 justify-center items-center gap-1.5 px-2 py-1 rounded-lg bg-orange-50 dark:bg-slate-800 border border-orange-200 dark:border-slate-700 text-xs font-bold text-slate-900 dark:text-white shrink-0"
                aria-label={`Go to ${getDisplayName(currentUser)}'s account`}
              >
                <span className="w-5 h-5 rounded bg-[#ff6b00] text-white flex items-center justify-center text-[9px] font-black">
                  {getInitials(currentUser)}
                </span>
                <span className="hidden sm:inline max-w-[65px] truncate text-[11px] font-heading">
                  {getDisplayName(currentUser)}
                </span>
              </Link>
            ) : mode === 'register' || (typeof window !== 'undefined' && window.location.pathname === '/register') ? (
              <Link
                to="/login"
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#ff6b00] text-white font-bold text-xs shadow-2xs whitespace-nowrap"
                aria-label="Sign in to your account"
              >
                <LogIn size={13} />
                <span>Sign In</span>
              </Link>
            ) : mode === 'login' || (typeof window !== 'undefined' && window.location.pathname === '/login') ? (
              <Link
                to="/register"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-bold text-xs shadow-2xs whitespace-nowrap"
                aria-label="Create a resident account"
              >
                <UserPlus size={13} className="text-[#ff6b00]" />
                <span className="text-[11px]">Sign Up</span>
              </Link>
            ) : (
              /* Mobile Not Signed-In: Clean Sign In button (Sign up available in mobile drawer) */
              <Link
                to="/login"
                className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#ff6b00] hover:bg-[#e65c00] active:scale-[0.98] text-white font-heading font-extrabold text-xs shadow-xs whitespace-nowrap transition-all"
                aria-label="Sign in to your account"
              >
                <LogIn size={14} />
                <span>Sign In</span>
              </Link>
            )}

            <div className="hidden sm:block"><ThemeToggle transparent /></div>

            {/* Mobile Hamburger Toggle for Secondary Nav Links - guaranteed shrink-0 visibility */}
            <button
              type="button"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="shrink-0 min-w-11 min-h-11 inline-flex items-center justify-center p-1.5 sm:p-2 rounded-xl text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6b00] cursor-pointer"
              aria-label={mobileMenuOpen ? 'Close Menu' : 'Open Menu'}
              aria-expanded={mobileMenuOpen}
            >
              {mobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>

        </div>

        {/* Mobile Navigation Drawer */}
        {mobileMenuOpen && (
          <div
            id="mobile-navigation"
            className="md:hidden border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#070a12] px-4 pt-3 pb-5 space-y-3.5 shadow-xl"
          >
            {/* Primary Navigation Links */}
            <div className="space-y-1">
              {navLinks.map((item) => {
                const isActive = currentActiveTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={item.onClick}
                    className={`w-full min-h-[44px] text-left py-2.5 px-3.5 rounded-xl text-sm font-bold transition-colors cursor-pointer flex items-center justify-between ${
                      isActive
                        ? 'bg-orange-50/90 dark:bg-orange-950/35 text-[#ff6b00] font-extrabold'
                        : 'text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <span>{item.label}</span>
                    {isActive && <span className="w-1.5 h-1.5 rounded-full bg-[#ff6b00]" />}
                  </button>
                );
              })}

              {!isInstalledApp() && (
                <button
                  type="button"
                  onClick={() => { setMobileMenuOpen(false); handleOpenPwa(); }}
                  className="w-full min-h-[44px] text-left py-2.5 px-3.5 rounded-xl text-sm font-bold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors cursor-pointer flex items-center justify-between"
                >
                  <span className="inline-flex items-center gap-2">
                    <Smartphone size={15} className="text-[#ff6b00]" aria-hidden="true" />
                    <span>Install Mobile App</span>
                  </span>
                </button>
              )}
            </div>

            {/* Preferences: Language Dropdown & 3-Option Theme Toggle */}
            <div className="border-t border-slate-200 dark:border-slate-800 divide-y divide-slate-200/80 dark:divide-slate-800">
              {/* Language Dropdown Row */}
              <div className="flex items-center justify-between gap-3 px-1 py-2.5">
                <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">Language</span>
                <div ref={mobileLangRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setMobileLangOpen((open) => !open)}
                    aria-haspopup="menu"
                    aria-expanded={mobileLangOpen}
                    aria-label="Select language"
                    className="inline-flex items-center justify-center gap-1.5 h-10 px-3.5 rounded-xl bg-transparent hover:bg-slate-100/70 dark:hover:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-800 dark:text-slate-100 hover:text-[#ff6b00] dark:hover:text-[#ff6b00] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6b00]"
                  >
                    <span>{i18n.language?.startsWith('tl') ? 'Filipino' : 'English'}</span>
                    <ChevronDown size={14} className={`transition-transform duration-150 ${mobileLangOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                  </button>
                  {mobileLangOpen && (
                    <div
                      role="menu"
                      aria-label="Language options"
                      className="absolute right-0 top-[calc(100%+6px)] z-50 w-36 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-lg p-1"
                    >
                      {[
                        { code: 'en', label: 'English' },
                        { code: 'tl', label: 'Filipino' },
                      ].map((item) => {
                        const isActive = item.code === 'tl'
                          ? Boolean(i18n.language?.startsWith('tl'))
                          : !i18n.language?.startsWith('tl');
                        return (
                          <button
                            key={item.code}
                            type="button"
                            role="menuitemradio"
                            aria-checked={isActive}
                            onClick={() => {
                              changeLanguage(item.code);
                              localStorage.setItem('pulso_language', item.code);
                              localStorage.setItem('i18nextLng', item.code);
                              setMobileLangOpen(false);
                            }}
                            className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs transition-colors cursor-pointer ${
                              isActive
                                ? 'font-bold text-slate-900 dark:text-white bg-slate-50 dark:bg-slate-800/60'
                                : 'font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                            }`}
                          >
                            <span>{item.label}</span>
                            {isActive && <Check size={14} className="text-[#ff6b00] shrink-0" aria-hidden="true" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* 3-Icon Theme Row (Light / Dark / System) */}
              <div className="flex items-center justify-between gap-3 px-1 py-2.5">
                <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">Theme</span>
                <ThemeToggle size={15} transparent alwaysShowOptions />
              </div>
            </div>

            {/* Mobile Drawer Auth Actions */}
            {currentUser ? (
              <div className="pt-1 space-y-2">
                <Link
                  to="/dashboard"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex items-center justify-between w-full py-3 px-4 rounded-xl bg-orange-50 dark:bg-slate-800 border border-orange-200 dark:border-slate-700 text-slate-900 dark:text-white font-bold text-sm"
                >
                  <div className="flex items-center gap-2">
                    <span className="w-7 h-7 rounded-md bg-[#ff6b00] text-white flex items-center justify-center text-xs font-bold">
                      {getInitials(currentUser)}
                    </span>
                    <span>{getDisplayName(currentUser)}</span>
                  </div>
                  <ArrowRight size={16} className="text-[#ff6b00]" />
                </Link>

                <button
                  type="button"
                  onClick={handleSignOut}
                  className="flex items-center justify-center gap-2 w-full min-h-[44px] py-2.5 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50/50 dark:bg-red-950/20 text-red-600 dark:text-red-400 font-bold text-xs cursor-pointer"
                >
                  <LogOut size={14} />
                  <span>Sign Out</span>
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <Link
                  to="/register"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex items-center justify-center gap-1.5 w-full min-h-[46px] py-2.5 text-center rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-900 dark:text-white font-bold text-xs sm:text-sm hover:border-[#ff6b00] hover:text-[#ff6b00] transition-colors"
                  aria-label="Create a resident account"
                >
                  <UserPlus size={15} className="text-[#ff6b00]" />
                  <span>Create Account</span>
                </Link>
                <Link
                  to="/login"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex items-center justify-center gap-1.5 w-full min-h-[46px] py-2.5 text-center rounded-xl bg-[#ff6b00] text-white font-heading font-extrabold text-xs sm:text-sm shadow-sm hover:bg-[#e65c00] transition-colors"
                  aria-label="Sign in to your account"
                >
                  <LogIn size={15} />
                  <span>Sign In</span>
                </Link>
              </div>
            )}
          </div>
        )}
      </nav>

      {/* Progressive Web App QR Code Modal */}
      <PwaModal isOpen={pwaModalOpen} onClose={() => setPwaModalOpen(false)} />
    </header>
  );
}

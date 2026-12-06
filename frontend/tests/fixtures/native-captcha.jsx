// SAMPLE provider responses, never accepted by or submitted to a real backend.
import React, { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/i18n';
import '../../src/index.css';
import { ThemeProvider } from '../../src/contexts/ThemeContext';
import NativeCaptcha from '../../src/components/mobile/NativeCaptcha';
import NativeSecurityCheckPage from '../../src/pages/NativeSecurityCheckPage';
import Login from '../../src/pages/Login';
import { MemoryRouter } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
Capacitor.isNativePlatform = () => true;
Capacitor.getPlatform = () => 'android';
function Review() {
  const [token, setToken] = useState(null);
  const [error, setError] = useState(false);
  const captcha = useRef(null);
  return <ThemeProvider><NativeCaptcha ref={captcha} onChange={setToken} onErrored={() => setError(true)} theme="light" />
    <output data-token>{token || 'none'}</output><output data-error>{String(error)}</output>
    <button onClick={() => captcha.current.reset()}>SAMPLE reset</button></ThemeProvider>;
}
createRoot(document.getElementById('root')).render(location.pathname === '/mobile/security-check' ? <NativeSecurityCheckPage />
  : new URLSearchParams(location.search).has('login') ? <ThemeProvider><MemoryRouter><Login /></MemoryRouter></ThemeProvider> : <Review />);

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { API_BASE_URL } from '../../utils/apiBase';
import NativeBottomSheet from './NativeBottomSheet';

// Run the web challenge at the website origin, never the bundled localhost origin.
const NativeCaptcha = forwardRef(function NativeCaptcha({ onChange, onErrored, theme }, ref) {
  const { t, i18n } = useTranslation();
  const frame = useRef(null);
  const [session, setSession] = useState(null);
  const [verified, setVerified] = useState(false);
  const [failed, setFailed] = useState(false);
  let origin = null;
  try {
    const url = new URL(API_BASE_URL);
    if (url.protocol === 'https:' && url.origin !== window.location.origin) origin = url.origin;
  } catch { /* Show the existing recovery action if no public origin is configured. */ }

  const reset = useCallback(() => { setSession(null); setVerified(false); onChange(null); }, [onChange]);
  useImperativeHandle(ref, () => ({ reset }));
  useEffect(() => {
    if (!session || !origin) return;
    const timer = setTimeout(() => { setFailed(true); onErrored(); }, 30000);
    function receive(event) {
      if (event.origin !== origin || event.source !== frame.current?.contentWindow ||
          event.data?.type !== 'pulso-native-captcha' || event.data.nonce !== session) return;
      if (event.data.status === 'ready') { clearTimeout(timer); return; }
      if (event.data.status === 'verified' && typeof event.data.token === 'string' &&
          event.data.token.length > 0 && event.data.token.length <= 8192) {
        setVerified(true); setSession(null); onChange(event.data.token);
      } else if (['error', 'expired'].includes(event.data.status)) {
        setFailed(true); onChange(null); onErrored();
      }
    }
    window.addEventListener('message', receive);
    return () => { clearTimeout(timer); window.removeEventListener('message', receive); };
  }, [session, origin, onChange, onErrored]);
  useEffect(() => {
    if (!verified) return;
    const timer = setTimeout(reset, 110000);
    return () => clearTimeout(timer);
  }, [verified, reset]); // Token is kept in memory only and expires before Google's two-minute limit.

  const params = new URLSearchParams({ nonce: session || '', lang: i18n.language.startsWith('tl') ? 'tl' : 'en', theme });
  return <>
    <button type="button" className="min-h-11 px-3 py-2 text-sm font-semibold underline focus-visible:outline-3 focus-visible:outline-blue-600"
      onClick={() => {
        reset(); setFailed(false);
        if (origin) setSession(crypto.randomUUID()); else { setFailed(true); onErrored(); }
      }}>{t(verified ? 'nativeCaptcha.complete' : 'nativeCaptcha.open')}</button>
    {failed && <p role="alert" className="text-sm">{t('nativeCaptcha.unavailable')}</p>}
    {session && <NativeBottomSheet title={t('nativeCaptcha.title')} description={t('nativeCaptcha.description')}
      closeLabel={t('nativeCaptcha.close')} onDismiss={() => setSession(null)}>
      <iframe ref={frame} title={t('nativeCaptcha.title')} src={`${origin}/mobile/security-check?${params}`}
        className="border-0" style={{ width: 'calc(100% + 2.25rem)', marginInline: '-1.125rem', height: 'min(560px, 65dvh)' }} referrerPolicy="no-referrer"
        onError={() => { setFailed(true); onErrored(); }} />
      {failed && <button type="button" className="min-h-11 px-3 underline" onClick={() => { setFailed(false); setSession(crypto.randomUUID()); }}>{t('nativeCaptcha.retry')}</button>}
    </NativeBottomSheet>}
  </>;
});
export default NativeCaptcha;

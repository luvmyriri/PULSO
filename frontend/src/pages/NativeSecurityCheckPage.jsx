import { useEffect } from 'react';
import ReCAPTCHA from 'react-google-recaptcha';
import { getRecaptchaConfig } from '../utils/recaptchaConfig';

export default function NativeSecurityCheckPage() {
  const params = new URLSearchParams(window.location.search);
  const nonce = params.get('nonce') || '';
  const filipino = params.get('lang') === 'tl';
  const dark = params.get('theme') === 'dark';
  const { siteKey } = getRecaptchaConfig();
  const valid = window.parent !== window && /^[a-f0-9-]{36}$/i.test(nonce);
  function send(status, token) {
    if (valid) window.parent.postMessage({ type: 'pulso-native-captcha', nonce, status, token }, 'https://localhost');
  }
  useEffect(() => {
    document.documentElement.lang = filipino ? 'tl' : 'en';
    document.getElementById('pulso-initial-splash')?.remove();
  }, [filipino]);
  return <main className={`min-h-dvh flex justify-center items-start py-4 ${dark ? 'bg-slate-900 text-white' : 'bg-white text-slate-900'}`}>
    {valid && siteKey ? <ReCAPTCHA sitekey={siteKey} theme={dark ? 'dark' : 'light'} hl={filipino ? 'fil' : 'en'}
      asyncScriptOnLoad={state => send(state.errored ? 'error' : 'ready')} onChange={token => send(token ? 'verified' : 'expired', token)}
      onExpired={() => send('expired')} onErrored={() => send('error')} />
      : <p role="alert">{filipino ? 'Hindi ma-load ang security check. Bumalik at subukan muli.' : 'The security check could not load. Go back and try again.'}</p>}
  </main>;
}

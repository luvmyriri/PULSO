import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import NativeAppHeader, { NativeAppBrand } from '../components/mobile/NativeAppHeader';
import { API_BASE_URL } from '../utils/apiBase';
import { guestClaimFromLocation } from '../utils/guestReportClaim';

const focus = 'focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-orange-700 dark:focus-visible:outline-orange-300';
const inputStyles = `mt-1.5 w-full min-h-12 rounded-lg border border-slate-400 bg-white px-3 text-base text-slate-950 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-50 ${focus}`;
const primary = `inline-flex min-h-12 w-full items-center justify-center rounded-lg bg-orange-700 px-4 py-2 font-semibold text-white hover:bg-orange-800 disabled:opacity-60 ${focus}`;
const linkStyles = `inline-flex min-h-11 items-center rounded-sm py-2 font-semibold text-orange-800 underline underline-offset-4 dark:text-orange-300 ${focus}`;

async function requestAccount(action, payload) {
  const response = await fetch(`${API_BASE_URL}/api/auth/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(18000)
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, ok: response.ok, detail: data.detail };
}

export default function AccountRegistration() {
  const { t } = useTranslation();
  const location = useLocation();
  const claim = guestClaimFromLocation(location);
  const [name, setName] = useState(location.state?.fullName || '');
  const [email, setEmail] = useState(location.state?.email || '');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [phase, setPhase] = useState('create');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [resendAt, setResendAt] = useState(0);
  const heading = useRef(null);

  useEffect(() => {
    if (phase !== 'create') heading.current?.focus();
  }, [phase]);

  useEffect(() => {
    if (!resendAt) return undefined;
    const timer = window.setTimeout(() => setResendAt(0), Math.max(0, resendAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [resendAt]);

  async function submit(event, action) {
    event.preventDefault();
    if (busy) return;
    setNotice('');
    setError('');
    const normalizedEmail = email.trim().toLowerCase();
    if (action === 'register' && (!name.trim() || new TextEncoder().encode(password).length > 72)) {
      setError(!name.trim() ? 'nameRequired' : 'passwordTooLong');
      return;
    }

    setBusy(action);
    try {
      const payload = { email: normalizedEmail };
      if (action === 'register') Object.assign(payload, { full_name: name.trim(), password });
      if (action === 'verify-registration') payload.code = code;
      const result = await requestAccount(action, payload);
      const { ok, status, detail } = result;
      if (action === 'register' && (ok || (status === 503 && typeof detail === 'string' && detail.startsWith('Registration saved')))) {
        setEmail(normalizedEmail);
        setPassword('');
        setResendAt(Date.now() + 60000);
        setPhase('confirm');
        if (!ok) setError('deliveryFailed');
      } else if (action === 'verify-registration' && ok) {
        setCode('');
        setPhase('confirmed');
      } else if (action === 'resend-code' && ok) {
        setResendAt(Date.now() + 60000);
        setCode('');
        setNotice('codeRequested');
      } else if (status === 429) {
        if (action === 'resend-code') setResendAt(Date.now() + 60000);
        setError('tryLater');
      } else if (status === 409) {
        setError('accountExists');
      } else if (action === 'verify-registration' && status === 400) {
        setError('codeInvalid');
      } else if (action === 'resend-code' && status === 503) {
        setResendAt(Date.now() + 60000);
        setError('deliveryFailed');
      } else {
        setError(status === 422 ? 'invalidDetails' : 'requestFailed');
      }
    } catch {
      setError(navigator.onLine ? 'requestFailed' : 'offline');
    } finally {
      setBusy('');
    }
  }

  const loginState = { claim, email: email.trim() };
  const submitText = (action, label) => t(`onboarding.${busy === action ? 'working' : label}`);

  return (
    <div className="min-h-screen bg-[#f7f9fc] text-slate-950 dark:bg-[#0c1421] dark:text-slate-50">
      <NativeAppHeader brand={<NativeAppBrand compact />} />
      <main className="mx-auto max-w-lg px-4 py-8 sm:px-6 sm:py-14">
        <h1 ref={heading} tabIndex={-1} className="font-heading text-3xl font-bold tracking-tight sm:text-4xl">
          {t(`onboarding.${phase}Title`)}
        </h1>
        <p className="mt-3 break-words text-sm leading-relaxed text-slate-700 dark:text-slate-300">
          {t(`onboarding.${phase}Intro`, { email })}
        </p>

        {error && <p role="alert" className="mt-4 text-sm font-medium text-red-800 dark:text-red-300">{t(`onboarding.${error}`)}</p>}
        {notice && <p role="status" className="mt-4 text-sm text-slate-700 dark:text-slate-300">{t(`onboarding.${notice}`)}</p>}

        {phase === 'create' && (
          <form className="mt-6 space-y-4" onSubmit={event => submit(event, 'register')}>
            <label className="block text-sm font-semibold">
              {t('onboarding.name')}
              <input className={inputStyles} autoComplete="name" maxLength={120} required value={name} onChange={event => setName(event.target.value)} />
            </label>
            <label className="block text-sm font-semibold">
              {t('onboarding.email')}
              <input className={inputStyles} type="email" autoComplete="email" maxLength={254} required value={email} onChange={event => setEmail(event.target.value)} />
            </label>
            <label className="block text-sm font-semibold">
              {t('onboarding.password')}
              <input className={inputStyles} type="password" autoComplete="new-password" minLength={8} maxLength={72} required
                aria-describedby="account-password-hint" value={password} onChange={event => setPassword(event.target.value)} />
            </label>
            <p id="account-password-hint" className="text-sm text-slate-700 dark:text-slate-300">{t('onboarding.passwordHint')}</p>
            <button className={primary} disabled={Boolean(busy)}>{submitText('register', 'createTitle')}</button>
          </form>
        )}

        {phase === 'confirm' && (
          <>
            <form className="mt-6 space-y-4" onSubmit={event => submit(event, 'verify-registration')}>
              <label className="block text-sm font-semibold">
                {t('onboarding.code')}
                <input className={inputStyles} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required
                  value={code} onChange={event => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} />
              </label>
              <button className={primary} disabled={Boolean(busy)}>{submitText('verify-registration', 'confirmAction')}</button>
              <button type="button" className={`${linkStyles} disabled:opacity-60`} disabled={Boolean(busy) || Boolean(resendAt)}
                onClick={event => submit(event, 'resend-code')}>
                {submitText('resend-code', resendAt ? 'resendWait' : 'resend')}
              </button>
            </form>
            <button type="button" className={`${linkStyles} disabled:opacity-60`} disabled={Boolean(busy)} onClick={() => {
              setCode('');
              setError('');
              setNotice('');
              setPhase('create');
            }}>{t('onboarding.changeEmail')}</button>
          </>
        )}

        <div className={phase === 'confirmed' ? 'mt-6' : 'mt-5 flex flex-wrap gap-x-5 border-t border-slate-300 pt-2 dark:border-slate-700'}>
          <Link to="/login" state={loginState} className={phase === 'confirmed' ? primary : linkStyles}>{t('onboarding.signIn')}</Link>
          {phase !== 'confirmed' && !claim && <Link to="/report?source=guest" className={linkStyles}>{t('onboarding.reportAsGuest')}</Link>}
        </div>
      </main>
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  ArrowRight,
  ArrowUpCircle,
  BellRing,
  CheckCircle2,
  Download,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { App } from '@capacitor/app';
import { registerPlugin } from '@capacitor/core';
import { API_BASE_URL } from '../../utils/apiBase';
import { isNativeAndroid } from '../../utils/appContext';
import { updateState } from '../../utils/appUpdates';
import { useAndroidBack } from '../../utils/nativeAndroid';
import NativeBottomSheet from './NativeBottomSheet';
import './native-app-update.css';

const Updater = registerPlugin('PulsoAppUpdate');

export function UpdateSheet({ onDismiss }) {
  const { t } = useTranslation();
  const text = key => t(`nativeAndroid.appUpdate.${key}`);
  const [state, setState] = useState('checking');
  const [installed, setInstalled] = useState(null);
  const [release, setRelease] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [opening, setOpening] = useState(false);
  const [downloadError, setDownloadError] = useState(false);
  const [batteryUnrestricted, setBatteryUnrestricted] = useState(null);
  const cancelRef = useRef(null);
  const downloadRef = useRef(null);
  const backToAvailable = () => { setState('available'); requestAnimationFrame(() => downloadRef.current?.focus()); };
  useAndroidBack(state === 'confirm', 40, backToAvailable);
  useEffect(() => { if (state === 'confirm') cancelRef.current?.focus(); }, [state]);

  useEffect(() => {
    let active = true;
    const refreshBattery = async () => {
      try {
        const res = await Updater.isBatteryUnrestricted();
        if (active) setBatteryUnrestricted(Boolean(res?.unrestricted));
      } catch {
        if (active) setBatteryUnrestricted(null);
      }
    };
    void refreshBattery();
    const listener = App.addListener('appStateChange', ({ isActive }) => {
      if (isActive) {
        void refreshBattery();
        void Updater.checkNotifications().catch(() => {});
      }
    });
    return () => {
      active = false;
      void listener.then(handle => handle.remove());
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    let active = true;
    async function check() {
      try {
        const info = await App.getInfo();
        if (active) setInstalled(info);
        const response = await fetch(`${API_BASE_URL}/api/mobile/app-updates/latest`, { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error('Update service unavailable');
        const latest = await response.json();
        const result = updateState(latest, info);
        if (active) { setRelease(latest); setState(result); }
      } catch {
        if (active) setState('error');
      } finally { clearTimeout(timer); }
    }
    void check();
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [attempt]);

  async function download() {
    setOpening(true);
    setDownloadError(false);
    try {
      await Updater.download({ versionCode: release.versionCode });
      setState('downloadOpened');
    } catch { setDownloadError(true); }
    finally { setOpening(false); }
  }

  const hasAvailableRelease = Boolean(release && ['available', 'downloadOpened', 'confirm'].includes(state));
  const statusTone =
    state === 'error'
      ? 'error'
      : state === 'upToDate' || state === 'current'
        ? 'success'
        : hasAvailableRelease
          ? 'available'
          : 'checking';

  const StatusIcon =
    statusTone === 'error'
      ? AlertCircle
      : statusTone === 'success'
        ? CheckCircle2
        : statusTone === 'available'
          ? ArrowUpCircle
          : Loader2;

  return (
    <NativeBottomSheet
      title={text(state === 'confirm' ? 'confirmTitle' : 'title')}
      description={text(state === 'confirm' ? 'confirmDescription' : 'description')}
      closeLabel={text('close')}
      onDismiss={onDismiss}
    >
      <div className="native-app-update">
        {/* Status Pill */}
        <div
          role="status"
          aria-live="polite"
          className={`native-app-update__status native-app-update__status--${statusTone}`}
        >
          <StatusIcon
            size={16}
            aria-hidden="true"
            className={statusTone === 'checking' ? 'native-app-update__spin' : undefined}
          />
          <span>{text(state)}</span>
        </div>

        {/* Version Comparison Card */}
        {(installed || hasAvailableRelease) && (
          <div className={`native-app-update__versions${hasAvailableRelease ? ' native-app-update__versions--compare' : ''}`}>
            {installed && (
              <div className="native-app-update__ver-col">
                <span className="native-app-update__ver-label">Installed</span>
                <strong className="native-app-update__ver-num">v{installed.version}</strong>
                <span className="native-app-update__ver-build">Build {installed.build}</span>
              </div>
            )}

            {installed && hasAvailableRelease && (
              <div className="native-app-update__ver-arrow" aria-hidden="true">
                <ArrowRight size={16} />
              </div>
            )}

            {hasAvailableRelease && (
              <div className="native-app-update__ver-col native-app-update__ver-col--new">
                <span className="native-app-update__ver-label">Available</span>
                <strong className="native-app-update__ver-num">v{release.versionName}</strong>
                <span className="native-app-update__ver-build">Build {release.versionCode}</span>
              </div>
            )}
          </div>
        )}

        {/* Closed-App Background Alerts Helper */}
        {batteryUnrestricted === false && state !== 'confirm' && (
          <div className="native-app-update__bg-banner">
            <div className="native-app-update__bg-copy">
              <BellRing size={16} aria-hidden="true" className="native-app-update__bg-icon" />
              <div>
                <strong>Enable closed-app alerts</strong>
                <span>Allow PULSO to run unrestricted so updates notify even when closed.</span>
              </div>
            </div>
            <button
              type="button"
              className="native-app-update__bg-btn"
              onClick={() => void Updater.requestBatteryExemption().catch(() => {})}
            >
              Allow
            </button>
          </div>
        )}

        {downloadError && (
          <div role="alert" className="native-app-update__alert">
            <AlertCircle size={16} aria-hidden="true" />
            <span>{text('downloadError')}</span>
          </div>
        )}

        {(state === 'available' || state === 'downloadOpened') && (
          <button
            ref={downloadRef}
            type="button"
            className="native-app-update__download"
            onClick={() => { setDownloadError(false); setState('confirm'); }}
          >
            <Download size={18} strokeWidth={2.25} aria-hidden="true" />
            <span>{text('download')}</span>
          </button>
        )}

        {state === 'confirm' && (
          <div className="native-app-update__confirmation">
            <button
              ref={cancelRef}
              type="button"
              className="native-app-update__retry"
              disabled={opening}
              onClick={backToAvailable}
            >
              {text('notNow')}
            </button>
            <button
              type="button"
              className="native-app-update__download"
              disabled={opening}
              onClick={download}
            >
              {opening && <Loader2 size={16} className="native-app-update__spin" aria-hidden="true" />}
              <span>{text(opening ? 'opening' : 'confirmAction')}</span>
            </button>
          </div>
        )}

        {state === 'error' && (
          <button
            type="button"
            className="native-app-update__retry"
            onClick={() => { setState('checking'); setAttempt(value => value + 1); }}
          >
            <RefreshCw size={16} aria-hidden="true" />
            <span>{text('retry')}</span>
          </button>
        )}
      </div>
    </NativeBottomSheet>
  );
}

export default function NativeAppUpdateButton({ prominent = false }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (!isNativeAndroid()) return null;
  return <>
    <button type="button" className={`native-app-update-trigger${prominent ? ' native-app-update-trigger--prominent' : ''}`} aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <RefreshCw size={16} aria-hidden="true" />{t(`nativeAndroid.appUpdate.${prominent ? 'shortLabel' : 'check'}`)}
    </button>
    {open && <UpdateSheet onDismiss={() => setOpen(false)} />}
  </>;
}

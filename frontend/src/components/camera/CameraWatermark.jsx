import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { captureWatermark, cameraFrameProvenance } from '../../utils/captureLocation';
import { formatWatermarkAddress } from '../../utils/locationPrivacy';
import { formatWatermarkCoordinates } from '../../utils/watermark';

export default function CameraWatermark({ capture, liveStatus, metadata }) {
    const { t } = useTranslation();
    const live = Boolean(liveStatus);
    const [now, setNow] = useState(Date.now);
    const overlay = useRef(null);
    useEffect(() => {
        if (!live) return;
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, [live]);

    useLayoutEffect(() => {
        const node = overlay.current;
        const frame = node?.parentElement;
        const deck = live ? frame?.closest('[role="dialog"]')?.querySelector('footer') : null;
        if (live && frame && deck) {
            const position = () => {
                const overlap = frame.getBoundingClientRect().bottom - deck.getBoundingClientRect().top;
                node.style.bottom = `${Math.max(0, overlap) + 6}px`;
            };
            position();
            const observer = new ResizeObserver(position);
            observer.observe(frame);
            observer.observe(deck);
            window.addEventListener('resize', position);
            return () => { observer.disconnect(); window.removeEventListener('resize', position); };
        }
        const image = node?.parentElement?.querySelector('img');
        if (!image) return;
        const alignToPhoto = () => {
            const { naturalWidth, naturalHeight, clientWidth, clientHeight } = image;
            if (!naturalWidth || !naturalHeight) return;
            const visibleWidth = Math.min(clientWidth, clientHeight * naturalWidth / naturalHeight);
            node.style.insetInline = `${(clientWidth - visibleWidth) / 2}px`;
        };
        alignToPhoto();
        const observer = new ResizeObserver(alignToPhoto);
        observer.observe(image);
        image.addEventListener('load', alignToPhoto);
        return () => {
            observer.disconnect();
            image.removeEventListener('load', alignToPhoto);
        };
    }, [live]);

    const frame = live ? cameraFrameProvenance([liveStatus.fix], now) : capture;
    const watermark = captureWatermark(frame);
    if (!watermark) return null;

    const selectedPoint = live ? metadata?.location || metadata?.reportLocation || metadata?.coordinates : null;
    const selectedCoordinates = selectedPoint && formatWatermarkCoordinates({ location: selectedPoint });
    const coordinates = selectedCoordinates || watermark.coordinates;
    const livePoint = selectedCoordinates ? selectedPoint : frame.deviceFix && {
        lat: frame.deviceFix.latitude, lng: frame.deviceFix.longitude,
    };
    const address = live && livePoint ? formatWatermarkAddress(selectedCoordinates
        ? metadata.structuredAddress || selectedPoint.structuredAddress || metadata.locationAddress || selectedPoint.address
        : null, livePoint) : '';

    return <div ref={overlay} className="pulso-camera-watermark" data-camera-watermark>
        <div className="pulso-camera-watermark__heading">
            <strong><span className="pulso-camera-watermark__brand">PULSO</span> · Caloocan City</strong>
            <time dateTime={frame.capturedAt}>{watermark.timestamp}</time>
        </div>
        <div role="group" aria-label={t(selectedCoordinates ? 'captureLocation.watermarkSelected' : 'captureLocation.watermarkDevice')}>
            {address && <p className="pulso-camera-watermark__address">{address}</p>}
            <p>{coordinates || t('captureLocation.watermarkGpsUnavailable')}</p>
        </div>
    </div>;
}

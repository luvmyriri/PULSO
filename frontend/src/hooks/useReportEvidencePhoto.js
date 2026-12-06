import { useEffect, useState } from 'react';
import { API_BASE_URL } from '../utils/apiBase';
import { getAuthToken } from '../utils/authSession';
import { resolveReportMediaUrl } from '../utils/reportMedia';

export default function useReportEvidencePhoto(reportId, source) {
    const [photo, setPhoto] = useState(null);
    const token = getAuthToken();
    const localReport = /^\/(?:api\/)?uploads\/reports\//.test(source || '');
    const id = Number(reportId);

    useEffect(() => {
        if (!localReport || !Number.isSafeInteger(id) || id <= 0 || !token) return;
        const controller = new AbortController();
        let objectUrl;
        async function load() {
            const response = await fetch(`${API_BASE_URL}/api/reports/${id}/photo`, {
                headers: { Authorization: `Bearer ${token}` }, signal: controller.signal,
            });
            if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) return;
            const blob = await response.blob();
            if (controller.signal.aborted) return;
            objectUrl = URL.createObjectURL(blob);
            setPhoto({ id, source, token, objectUrl });
        }
        void load().catch(() => {});
        return () => {
            controller.abort();
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [id, localReport, source, token]);

    return photo?.id === id && photo.source === source && photo.token === token
        ? photo.objectUrl : resolveReportMediaUrl(source);
}

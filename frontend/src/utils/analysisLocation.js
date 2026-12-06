import { hasReportLocation, locationEvidence } from './reportIntake';

export function appendAnalysisLocation(body, location, photo) {
  if (!hasReportLocation(location)) return;
  body.append('lat', String(location.lat));
  body.append('lng', String(location.lng));
  body.append('location_metadata', JSON.stringify(locationEvidence(location, photo || {})));
}

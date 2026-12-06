"""Bounded public-only intake suggestions; proximity never establishes a duplicate."""
from sqlalchemy import func
import models
from public_reports import PUBLIC_REPORT_STATUSES, safe_public_category, safe_public_area


def suggestions(db, latitude, longitude, categories=()):
    if latitude is None or longitude is None or not categories:
        return []
    distance = func.ST_DistanceSphere(func.ST_MakePoint(models.Report.location_lng, models.Report.location_lat),
                                    func.ST_MakePoint(longitude, latitude))
    # JSON category containment is handled after bounded spatial retrieval as a secondary filter.
    rows = db.query(models.Report, distance.label('distance')).filter(
        models.Report.status.in_([value for value in PUBLIC_REPORT_STATUSES if value != 'resolved']),
        models.Report.location_lat.isnot(None), models.Report.location_lng.isnot(None),
        distance <= 150).order_by(distance, models.Report.id).limit(50).all()
    return [dict(report_id=row.id, ticket_id=row.ticket_id, category=safe_public_category(row.category),
                 area=safe_public_area(row.location_barangay), distance_m=round(metres), status=row.status,
                 relationship='possible_same_concern', verified_duplicate=False)
            for row, metres in rows if set(categories) & set(row.categories or [row.category])][:3]

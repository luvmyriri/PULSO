"""Small search projections backed by the same access rules as record pages."""
from urllib.parse import quote, urlencode

from sqlalchemy import case, func, or_

import gov_models as gm
import models
from government_access import scoped, scoped_assets, scoped_reports
from legacy_operations import financial_query, project_query, work_query
from records_workspace import documents_query


RESULT_LIMIT = 8


def _results(query, term, key, reference, title, *keywords):
    for part in term.split():
        matches = [column.icontains(part, autoescape=True) for column in (reference, title, *keywords)]
        if key.type.python_type is int and part.isascii() and part.isdigit() and len(part) <= 9:
            matches.append(key == int(part))
        query = query.filter(or_(*matches))
    return query.with_entities(key, reference, title).order_by(
        case((func.lower(reference) == term.lower(), 0), (func.lower(title) == term.lower(), 1), else_=2),
        key.desc(),
    ).limit(RESULT_LIMIT + 1).all()


def search(db, user, term, modules, *, field_self, legacy_role):
    groups = []
    term = ' '.join(term.split())
    if len(term) < 2:
        return {'groups': groups}

    def add(group, query, url, key, reference, title, *keywords):
        rows = _results(query, term, key, reference, title, *keywords)
        if rows:
            groups.append({
                'module': group,
                'has_more': len(rows) > RESULT_LIMIT,
                'items': [
                    {'reference': ref or str(record_id), 'title': (name or '')[:180], 'url': url(record_id)}
                    for record_id, ref, name in rows[:RESULT_LIMIT]
                ],
            })

    if 'reports' in modules:
        report = models.Report
        query = scoped_reports(db.query(report), user)
        if field_self:
            assigned = db.query(gm.WorkOrder.report_id).filter(gm.WorkOrder.assigned_to_id == user.id)
            query = query.filter(report.id.in_(assigned))
        add('reports', query, lambda key: f'/gov/reports/{key}',
            report.id, report.ticket_id, report.category, report.location_barangay, report.ai_category, report.description)
    if 'work-orders' in modules and legacy_role:
            work = gm.WorkOrder
            add('work-orders', work_query(db, user), lambda key: f'/gov/work-orders?wo={key}',
            work.id, work.wo_number, work.title, work.category, work.description)
    if 'projects' in modules:
        project = gm.ProjectRequest
        add('projects', project_query(db, user), lambda key: f'/gov/projects?project={key}',
            project.id, project.proj_number, project.title, project.barangay, project.description)
    if 'assets' in modules and legacy_role:
        asset = gm.InfrastructureAsset
        add('assets', scoped_assets(db.query(asset), user), lambda key: f'/gov/assets/{quote(key, safe="")}',
            asset.asset_id, asset.asset_id, asset.asset_name, asset.category, asset.barangay)
    if 'records' in modules:
        doc = gm.SystemDocument
        add('records', documents_query(db, user),
            lambda key: '/gov/records-workspace?' + urlencode({'view': 'documents', 'document': key, 'selected': key}),
            doc.id, doc.file_name, doc.document_type)
    if 'announcements' in modules:
        update = gm.Announcement
        add('announcements', scoped(db.query(update), update.district_id, user), lambda key: f'/gov/announcements?selected={key}',
            update.id, update.announcement_id, update.title_en, update.title_fil)
    if 'obo' in modules and legacy_role:
        inspection = gm.OBOInspection
        add('obo', scoped(db.query(inspection), inspection.district_id, user), lambda key: f'/gov/obo?obo={key}',
            inspection.id, inspection.obo_number, inspection.inspection_type, inspection.barangay)
    if 'financial-history' in modules:
        procurement = gm.ProcurementRequest
        add('financial-history', financial_query(db, user), lambda key: f'/gov/financial-history?record={key}',
            procurement.id, procurement.pr_number, procurement.title)
    return {'groups': groups}

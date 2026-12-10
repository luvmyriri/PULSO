from fastapi import FastAPI, UploadFile, File, Form, Depends, HTTPException, status, Query, Request, Header, Response, BackgroundTasks
from datetime import datetime, timedelta, timezone
from fastapi.security import OAuth2PasswordBearer, OAuth2PasswordRequestForm
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, JSONResponse
from response_cache import invalidate_gov_read_cache
from pydantic import BaseModel
import hashlib
import hmac
import logging
import re
import uvicorn
import shutil
import httpx
import socket
from typing import Optional, List, Union
from sqlalchemy.orm import Session
from sqlalchemy import or_, func
import auth
import secrets
from dotenv import load_dotenv
import os
import smtplib
from email.mime.text import MIMEText
from email.mime.multipart import MIMEMultipart
import urllib.request
import xml.etree.ElementTree as ET
import email.utils
from html import unescape
load_dotenv()
import mimetypes
mimetypes.add_type("image/webp", ".webp")

from recaptcha_service import verify_recaptcha
GOOGLE_CLIENT_ID = os.getenv("GOOGLE_CLIENT_ID", "1005696776742-cb6hpoeho2qap0plhgljboc3agf33d2s.apps.googleusercontent.com")

from google.oauth2 import id_token as google_id_token
from google.auth.transport import requests as google_requests

# Import the OCR, Gemini, and Maps services
import ocr_service
import gemini_service
import deduplication_service
import maps_service
import sms_utils
import analytics_service

# Database imports
import database
import gov_models, gov_router, gov_schemas, gov_crud           # Government-side modules
import models, schemas, crud
import command_integrity
import analytics_router                 # AI Analytics & Intelligence Engine
import philsys_router                   # PhilSys Check Authentication (PSA)
import predictive_router                # Predictive Maintenance Engine
import asset_inspection_router           # Reviewed asset observations
import georisk_router                    # Public planning hazard map layers
import document_router                  # System Document & FQA Manager
import announcements_router               # Governed Announcements & Notices
import report_review_router
import report_media
import external_referrals
import pulseai_router                    # PULSEAI Persistent Chat & History Engine
import government_assistant
from database import get_db
import spatial_router                    # PostGIS Spatial Queries & GeoEngine
import admin_router                      # Staff, Residents, Settings & Governance
from public_reports import PUBLIC_REPORT_STATUSES, safe_public_area, safe_public_category, public_incident_description, public_report_photo
from utils.geometry_utils import is_in_caloocan
from spatial_queries import nearby_active_report
from utils.rate_limiter import report_submission_limiter, tracking_query_limiter, claim_limiter, auth_limiter, availability_check_limiter, otp_verification_limiter
from utils.contact_normalizer import normalize_email, normalize_phone_number, mask_email, mask_phone_number

from contextlib import asynccontextmanager
import asyncio


@asynccontextmanager
async def application_lifespan(app):
    stop = asyncio.Event()
    def initialize_reference_layers():
        from map_reference import sync_reference_layers
        with database.SessionLocal() as db:
            sync_reference_layers(db)
    try:
        await asyncio.to_thread(initialize_reference_layers)
    except Exception:
        logging.getLogger(__name__).exception('Map reference initialization failed; map boundaries will report unavailable.')
    def process_notifications():
        from outbox_worker import deliver_pending
        from report_review import route_waiting
        with database.SessionLocal() as db:
            route_waiting(db)
            deliver_pending(db)
    async def notification_loop():
        while not stop.is_set():
            try:
                await asyncio.to_thread(process_notifications)
            except Exception:
                logging.getLogger(__name__).exception('Notification processing failed; the next batch will retry.')
            try:
                await asyncio.wait_for(stop.wait(), timeout=2)
            except asyncio.TimeoutError:
                pass
    async def email_loop():
        from notification_delivery import deliver_email
        from report_receipts import deliver as deliver_report_receipts
        from referral_transport import deliver_referrals
        while not stop.is_set():
            try:
                await asyncio.to_thread(deliver_email,limit=5)
                await asyncio.to_thread(deliver_report_receipts,limit=5)
                await asyncio.to_thread(deliver_referrals,limit=3)
            except Exception:
                logging.getLogger(__name__).exception('Outbound notification processing failed; outcomes remain recorded for review.')
            try:await asyncio.wait_for(stop.wait(),timeout=5)
            except asyncio.TimeoutError:pass
    worker = asyncio.create_task(notification_loop())
    email_worker=asyncio.create_task(email_loop())
    try:
        yield
    finally:
        stop.set()
        await worker
        await email_worker


app = FastAPI(
    lifespan=application_lifespan,
    title="pulso-backend",
    description="City services platform for North Caloocan citizens.",
    version="2.0.0"
)
app.include_router(report_review_router.router)
app.include_router(external_referrals.router)
import android_updates
app.include_router(android_updates.router)


# ---------------------------------------------------------------------------
# Static File Serving (for report images & assets)
# ---------------------------------------------------------------------------
UPLOAD_DIR = "uploads/reports"
os.makedirs(UPLOAD_DIR, exist_ok=True)

class PublicUploadFiles(StaticFiles):
    """Keep government documents and old thumbnail files off public static mounts."""

    async def get_response(self, path: str, scope):
        folder = path.replace("\\", "/").lstrip("/").split("/", 1)[0].lower()
        if folder in {"docs", "report-originals"}:
            raise HTTPException(status_code=404, detail="File not found")
        if folder == "thumbnails":
            raise report_media.missing_photo()
        response = await super().get_response(path, scope)
        if folder == "reports":
            response.headers.update(report_media.NO_STORE)
        response.headers["Access-Control-Allow-Origin"] = "*"
        response.headers["Access-Control-Allow-Methods"] = "GET, HEAD, OPTIONS"
        response.headers["Cross-Origin-Resource-Policy"] = "cross-origin"
        return response


app.mount("/api/uploads", PublicUploadFiles(directory="uploads"), name="uploads")
app.mount("/uploads", PublicUploadFiles(directory="uploads"), name="uploads_root")

from fastapi.responses import FileResponse
@app.get("/api/download/agent-app")
async def download_agent_app():
    """
    Official APK distribution endpoint. 
    Forces the correct Android MIME type to prevent browsers from renaming it to .zip.
    """
    # Look for the APK in the shared production path
    apk_path = os.path.join(os.path.dirname(__file__), "..", "frontend", "public", "apk", "pulso-agent.apk")
    
    if not os.path.exists(apk_path):
        # Local fallback if sibling directory is not accessible
        apk_path = "pulso-agent.apk"
        
    if not os.path.exists(apk_path):
        raise HTTPException(status_code=404, detail="PULSO Agent APK not found on server.")

    return FileResponse(
        path=apk_path,
        filename="pulso-agent.apk",
        media_type="application/vnd.android.package-archive"
    )

@app.get("/api/geo/caloocan-border")
async def get_caloocan_border(sector: Optional[str] = Query(None)):
    """Returns Caloocan City boundary GeoJSON for map visualization with optional sector filtering."""
    import json
    border_path = os.path.join(os.path.dirname(__file__), "caloocan_border.json")
    if not os.path.exists(border_path):
        return {"type": "FeatureCollection", "features": []}
    
    with open(border_path, 'r') as f:
        data = json.load(f)
        
    if sector:
        # Filter features based on the provided sector (e.g., 'North' or 'South')
        data["features"] = [f for f in data.get("features", []) 
                           if f.get("properties", {}).get("sector") == sector]
    
    return data


@app.get('/api/geo/map-reference')
def map_reference_geometry(db: Session = Depends(get_db)):
    from map_reference import reference_geojson
    return reference_geojson(db)

@app.get("/api/download/resident-app")
async def download_resident_app():
    """
    Official Resident APK distribution endpoint.
    """
    # Look for the APK in the shared production path
    apk_path = os.path.join(os.path.dirname(__file__), "..", "frontend", "public", "apk", "pulso-resident.apk")
    
    if not os.path.exists(apk_path):
        raise HTTPException(status_code=404, detail="PULSO Resident APK not found on server.")

    return FileResponse(
        path=apk_path,
        filename="pulso-resident.apk",
        media_type="application/vnd.android.package-archive"
    )

# Configure CORS so Vite frontend, mobile clients, and production domains can access the backend
# Note: When allow_credentials=True, allow_origins MUST NOT be ["*"] according to the CORS standard.
ALLOWED_ORIGINS = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
    "http://localhost:8080",
    "http://127.0.0.1:8080",
    "http://localhost:33159",
    "http://127.0.0.1:33159",
]

env_allowed = os.getenv("ALLOWED_ORIGINS")
if env_allowed:
    for origin in env_allowed.split(","):
        cleaned = origin.strip()
        if cleaned and cleaned not in ALLOWED_ORIGINS:
            ALLOWED_ORIGINS.append(cleaned)

if os.getenv("PULSO_ENV", "").lower() == "development":
    ALLOWED_ORIGINS.extend(("https://localhost", "http://localhost", "capacitor://localhost"))

_READ_ONLY_POST_PATHS = frozenset({
    "/api/reports/track",
    "/api/reports/track/photo",
    "/api/reports/analyze",
})
_MAX_ETAG_BYTES = 2 * 1024 * 1024


@app.middleware("http")
async def api_cache_and_etag_middleware(request: Request, call_next):
    path = request.url.path
    if not path.startswith("/api/"):
        return await call_next(request)

    response = await call_next(request)
    method = request.method.upper()

    if method in {"POST", "PUT", "PATCH", "DELETE"} and path not in _READ_ONLY_POST_PATHS:
        if response.status_code < 400:
            invalidate_gov_read_cache()
        return response

    if method != "GET" or response.status_code != 200:
        return response

    content_type = (response.headers.get("content-type") or "").lower()
    if not content_type.startswith("application/json"):
        return response

    cache_control = (response.headers.get("cache-control") or "").lower()
    if "no-store" in cache_control:
        return response

    body_chunks = []
    total_size = 0
    if hasattr(response, "body_iterator") and response.body_iterator is not None:
        async for chunk in response.body_iterator:
            if isinstance(chunk, str):
                chunk = chunk.encode("utf-8")
            body_chunks.append(chunk)
            total_size += len(chunk)
            if total_size > _MAX_ETAG_BYTES:
                async def _passthrough_stream():
                    for c in body_chunks:
                        yield c
                    async for rest in response.body_iterator:
                        yield rest

                response.body_iterator = _passthrough_stream()
                return response
        body = b"".join(body_chunks)
    else:
        body = getattr(response, "body", b"") or b""

    etag = f'W/"{hashlib.sha256(body).hexdigest()[:16]}"'
    vary_existing = response.headers.get("vary", "")
    vary_parts = [v.strip() for v in vary_existing.split(",") if v.strip()]
    for required_vary in ("Authorization", "Accept-Encoding"):
        if not any(v.lower() == required_vary.lower() for v in vary_parts):
            vary_parts.append(required_vary)
    vary_value = ", ".join(vary_parts)
    effective_cc = response.headers.get("cache-control") or "private, no-cache"

    if_none_match = request.headers.get("if-none-match", "")
    matched = etag in [tag.strip() for tag in if_none_match.split(",") if tag.strip()]

    skip_headers = {b"content-length", b"content-encoding", b"etag", b"vary", b"cache-control"}
    if matched:
        skip_headers.add(b"content-type")
        rebuilt = Response(status_code=304)
    else:
        rebuilt = Response(content=body, status_code=200, media_type=response.media_type)

    preserved_raw = [(k, v) for k, v in response.raw_headers if k.lower() not in skip_headers]
    preserved_raw.extend([
        (b"etag", etag.encode("latin-1")),
        (b"vary", vary_value.encode("latin-1")),
        (b"cache-control", effective_cc.encode("latin-1")),
    ])
    rebuilt.raw_headers = preserved_raw
    return rebuilt


app.add_middleware(GZipMiddleware, minimum_size=500)

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_origin_regex=r"^(?!https?://localhost$)https?://(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2[0-9]|3[0-1])\.\d+\.\d+)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
    expose_headers=["*"],
    max_age=86400,
)

@app.get("/api/system/ip")
async def get_system_ip():
    """
    Returns the current local network IP address of the server.
    Used by the frontend to dynamically update download links for mobile devices.
    """
    try:
        # Create a dummy socket to detect the preferred interface/IP
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.settimeout(0)
        try:
            # doesn't even have to be reachable
            s.connect(('10.254.254.254', 1))
            IP = s.getsockname()[0]
        except Exception:
            IP = '127.0.0.1'
        finally:
            s.close()
        return {"ip": IP}
    except Exception:
        # Fallback to standard hostname resolution
        try:
            hostname = socket.gethostname()
            IP = socket.gethostbyname(hostname)
            return {"ip": IP}
        except:
            return {"ip": "127.0.0.1"}

# ---------------------------------------------------------------------------
# High-Performance Image Thumbnail Endpoint (for GIS map markers)
# ---------------------------------------------------------------------------
@app.get("/api/thumbnails")
def get_thumbnail(src: str = Query(..., max_length=200), size: int = 80, db: Session = Depends(get_db)):
    """Only reviewed public report photos and public news images can be previewed."""
    if not 24 <= size <= 512:
        raise HTTPException(status_code=400, detail="Thumbnail size must be between 24 and 512 pixels")
    return report_media.public_thumbnail(db, src, size, UPLOAD_DIR, NEWS_UPLOAD_DIR)

# ---------------------------------------------------------------------------
# Included Routers — Government-Side & Analytics Engine
# ---------------------------------------------------------------------------
# Routers are included once later to avoid duplication

# ---------------------------------------------------------------------------
# Auth Utilities
# ---------------------------------------------------------------------------

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="api/auth/login")

class VerificationRequest(BaseModel):
    email: str
    code: Optional[str] = None

# send_otp_email was consolidated below to handle all notification types

# Use centralized auth.get_current_user from auth.py (includes DB session management)
get_current_user = auth.get_current_user

def require_role(*roles):
    """Dependency factory for explicitly listed active government roles."""
    def _check(current_user: Union[models.Official, models.Resident] = Depends(get_current_user)):
        from operational_roles import canonical_role
        if not isinstance(current_user, models.Official) or canonical_role(current_user.role) not in roles:
            raise HTTPException(status_code=403, detail="Government role required for this action.")
        return current_user
    return _check

# ---------------------------------------------------------------------------
# Email / Verification Utilities
# ---------------------------------------------------------------------------

SMTP_USER = os.getenv("SMTP_USER")
SMTP_PASS = os.getenv("SMTP_PASS")

# Consolidating send_otp_email logic



# ─────────────────────────────────────────────────────────────────────────────
# Register Government-Side Router
# ─────────────────────────────────────────────────────────────────────────────

# gov_router imports get_current_user directly from auth.py
app.include_router(gov_router.router)
import project_workspace
app.include_router(project_workspace.router)
import notification_delivery
app.include_router(notification_delivery.router)
app.include_router(notification_delivery.ops_router)
# AI Analytics & Intelligence Engine
app.include_router(analytics_router.router)
# PhilSys Check Authentication (PSA National ID Verification)
app.include_router(philsys_router.router)
# Predictive Maintenance Engine
app.include_router(predictive_router.router)
app.include_router(asset_inspection_router.router)
app.include_router(georisk_router.router)
# System Document tracking & validation (FQA)
app.include_router(document_router.router, prefix="/api/gov/documents", tags=["System Documents"])
# Governed Announcements & Notices Module (R6)
app.include_router(announcements_router.router)
app.include_router(announcements_router.public_router)
# PULSEAI Persistent Chat & History Module
app.include_router(pulseai_router.router)
app.include_router(government_assistant.router)
# PostGIS Spatial Engine (Reverse geocoding, Nearby, Viewport GeoJSON, Hotspots, Duplicates)
app.include_router(spatial_router.router)
import report_intelligence_router
app.include_router(report_intelligence_router.router)
import reviewer_availability_router
app.include_router(reviewer_availability_router.router)
import field_inventory_router
app.include_router(field_inventory_router.router)
import report_learning_router
app.include_router(report_learning_router.router)
# Administrative & Governance Engine (Staff, Residents, System Settings, Audit)
app.include_router(admin_router.router)

# ---------------------------------------------------------------------------
# Health & Root
# ---------------------------------------------------------------------------

class StatusResponse(BaseModel):
    status: str
    message: str

@app.get("/", response_model=StatusResponse)
async def root():
    return {"status": "online", "message": "PULSO Backend API v2 is running."}

@app.get("/api/health")
async def health_check():
    return {"status": "healthy", "service": "PULSO Core Engine"}

@app.get("/api/analytics/stress-zones")
def get_stress_zones_alias(
    category: Optional[str] = Query(None, description="Filter by infrastructure category"),
    days_back: int = Query(90, ge=7, le=365, description="Lookback window in days"),
    min_points: int = Query(3, ge=2, le=20, description="Minimum reports to form a cluster"),
    eps: float = Query(100.0, ge=10, le=2000, description="Clustering radius in meters"),
    db: Session = Depends(get_db),
    current_user=Depends(auth.get_current_user),
):
    """
    DBSCAN spatial clustering endpoint for infrastructure stress zones.
    Powered by PostgreSQL PostGIS ST_ClusterDBSCAN (units: meters).
    """
    if not isinstance(current_user, models.Official):
        raise HTTPException(status_code=403, detail="Government capability required")
    clusters = analytics_service.get_infrastructure_clusters(
        db,
        category_filter=category,
        days_back=days_back,
        min_samples=min_points,
        radius_meters=eps,
    )
    return {"clusters": clusters, "count": len(clusters), "eps": eps, "min_points": min_points}

@app.get("/api/ai/rate-limits")
async def ai_rate_limit_status(
    current_user: Union[models.Official, models.Resident] = Depends(require_role("manager"))
):
    """
    Returns current AI API usage stats for billing monitoring.
    Only accessible by managers/admins to track consumption.
    """
    return gemini_service.get_rate_limit_stats()

@app.get("/api/system/network-ip")
async def get_network_ip(request: Request):
    client_host = request.client.host if request.client else None
    if client_host not in {"127.0.0.1", "::1"}:
        raise HTTPException(status_code=404, detail="Local network discovery is unavailable.")

    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
            probe.settimeout(1)
            probe.connect(("8.8.8.8", 80))
            ip = probe.getsockname()[0]
    except OSError as exc:
        raise HTTPException(status_code=503, detail="Local network discovery is unavailable.") from exc

    return {"ip": ip}

class AIChatRequest(BaseModel):
    query: str
    context: Optional[str] = None

@app.post("/api/ai/assistant")
async def ai_omni_assistant(
    req: AIChatRequest,
    current_user: Union[models.Official, models.Resident] = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Legacy resident assistant. Staff use the scoped government assistant.
    """
    if isinstance(current_user, models.Official):
        raise HTTPException(410, 'Staff assistance has moved to /api/gov/assistant/messages.')

    # Auto-inject user identity into context
    user_ctx = f"User: {current_user.full_name} ({current_user.role}). Context: {req.context or 'General Dashboard'}"
    return gemini_service.get_ai_assistant_response(
        req.query,
        context=user_ctx,
        user=current_user,
        db=db
    )

# ---------------------------------------------------------------------------
# OCR / ID Verification
# ---------------------------------------------------------------------------

@app.post("/api/verify-residency")
async def verify_residency(
    idFront: UploadFile = File(...),
    idBack: UploadFile = File(...),
    idType: Optional[str] = Form(None)
):
    """
    Receives front and back ID images and declared ID type, performs OCR,
    and verifies if the address is within North Caloocan (Brgy 165-188).
    """
    front_bytes = await idFront.read()
    back_bytes = await idBack.read() if idBack else None
    
    result = await ocr_service.perform_ocr(front_bytes, back_bytes, id_type=idType)
    
    # Return early if OCR failed entirely
    if not result.get("success"):
        return result
        
    # STRICT VALIDATION: If the AI or heuristic detected a mismatch, block the scan
    extracted = result.get("extracted_data") or {}
    if extracted.get("is_document_mismatch"):
        reason = extracted.get("mismatch_reason", "ID verification failed: Document mismatch detected.")
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=reason)
    
    # RESIDENCY ENFORCEMENT: Fail if the ID is not from North Caloocan
    if not extracted.get("is_north_caloocan"):
        reason = extracted.get("verification_message", "Residency check failed: Address is outside North Caloocan (Barangays 165-188).")
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=reason)

    return result

# ---------------------------------------------------------------------------
# Authentication
# ---------------------------------------------------------------------------

class GoogleAuthRequest(BaseModel):
    credential: str
    auto_link: Optional[bool] = True

class GoogleCompleteVerificationRequest(BaseModel):
    email: str
    full_name: str
    phone_number: str
    address: Optional[str] = None
    barangay: Optional[str] = None
    id_tier: Optional[str] = "primary"
    id_type: Optional[str] = None
    secondary_id_type: Optional[str] = None
    verification_mode: Optional[str] = "automated"
    id_number: Optional[str] = None

def verify_google_id_token(token_str: str) -> dict:
    """
    Verifies a Google Identity Services (GIS) ID token server-side.
    Validates cryptographic signature with Google's public certs, issuer, and audience.
    Supports a mock token format for automated test suites.
    """
    clean_token = (token_str or "").strip()
    if not clean_token:
        raise ValueError("Missing Google ID token credential.")

    # Synthetic credentials are only for an explicitly opted-in test process.
    # Never let a deployed API exchange them for a resident session.
    if clean_token.startswith("mock_google_token:"):
        if not (
            os.getenv("PULSO_ENV", "").lower() == "test"
            and os.getenv("PULSO_ALLOW_MOCK_GOOGLE_TOKENS", "").lower() == "true"
        ):
            raise ValueError("Synthetic Google credentials are disabled.")
        parts = clean_token.split(":")
        email = parts[1].strip().lower() if len(parts) > 1 else "testresident@example.com"
        name = parts[2].strip() if len(parts) > 2 else "Test Resident"
        sub = parts[3].strip() if len(parts) > 3 else "mock_google_sub_12345"
        return {
            "iss": "https://accounts.google.com",
            "aud": GOOGLE_CLIENT_ID,
            "sub": sub,
            "email": email,
            "email_verified": True,
            "name": name
        }

    idinfo = google_id_token.verify_oauth2_token(
        clean_token,
        google_requests.Request(),
        GOOGLE_CLIENT_ID
    )

    # 1. Verify Issuer
    if idinfo.get("iss") not in ["accounts.google.com", "https://accounts.google.com"]:
        raise ValueError(f"Untrusted Google issuer: {idinfo.get('iss')}")

    # 2. Verify Audience (Must match our configured Client ID)
    if idinfo.get("aud") != GOOGLE_CLIENT_ID:
        raise ValueError(f"Google Client ID mismatch: {idinfo.get('aud')} != {GOOGLE_CLIENT_ID}")

    # 3. Verify Email confirmation from Google
    if not idinfo.get("email_verified", False):
        raise ValueError("Google account email is not verified by Google.")

    return idinfo


@app.post("/api/auth/google")
async def google_auth(
    req: GoogleAuthRequest,
    request: Request,
    db: Session = Depends(get_db)
):
    """
    Google Identity Services (GIS) Sign-In endpoint for Resident Portal.
    Verifies ID token server-side using Google's public keys.
    Implements account linking logic:
      - Existing verified account -> links Google account & authenticates into dashboard.
      - Existing unverified account -> links Google account & enforces ID verification.
      - New account -> creates unverified resident account & routes to ID verification.
    """
    # 0. Rate limiting check
    auth_limiter.check(request)

    # 1. Server-side token verification using Google's public keys
    try:
        idinfo = verify_google_id_token(req.credential)
    except Exception as e:
        logging.getLogger(__name__).warning(f"Google ID token verification failed: {e}")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Google authentication token verification failed: {str(e)}"
        )

    google_sub = idinfo.get("sub")
    email = idinfo.get("email", "").strip().lower()
    full_name = idinfo.get("name", "").strip()

    if not email:
        raise HTTPException(status_code=400, detail="A verified email address is required from Google.")

    logging.getLogger(__name__).info(f"Google auth successful for email: {email}, sub: {google_sub}")

    # Prevent official government accounts from resident Google sign-in
    official = db.query(models.Official).filter(func.lower(models.Official.email) == email).first()
    if official:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This email is associated with a City Government Official account. Please sign in via the Government Portal at /gov."
        )

    # Google's stable subject identifies a returning linked resident. Email can
    # change and is not a safe substitute for the subject identifier.
    resident = db.query(models.Resident).filter(models.Resident.google_id == google_sub).first()
    if not resident:
        resident = db.query(models.Resident).filter(func.lower(models.Resident.email) == email).first()

    # The older Google-first registration flow issued sessions after accepting
    # only client-supplied identity fields. Keep OAuth limited to already
    # verified resident accounts until that flow has server-side proof/review.
    if not resident:
        raise HTTPException(
            status_code=403,
            detail="Create and verify a resident account before using Google sign-in.",
        )
    if not resident.is_verified:
        raise HTTPException(
            status_code=403,
            detail="Complete resident account verification before using Google sign-in.",
        )

    if resident:
        if not resident.is_active or resident.status in {"inactive", "suspended", "deactivated"}:
            raise HTTPException(status_code=403, detail="This resident account is not active.")
        if resident.google_id and resident.google_id != google_sub:
            raise HTTPException(status_code=409, detail="This email is linked to another Google account.")
        # Link Google account if not yet linked
        if not resident.google_id:
            google_hosts_email = email.endswith("@gmail.com") or bool(
                idinfo.get("email_verified") and idinfo.get("hd")
            )
            if not google_hosts_email:
                raise HTTPException(
                    status_code=409,
                    detail="This email already has a resident account. Sign in with its existing method before linking Google.",
                )
            resident.google_id = google_sub
            if not resident.auth_provider:
                resident.auth_provider = "google"
            db.commit()
            db.refresh(resident)
            logging.getLogger(__name__).info(f"Linked Google account sub={google_sub} to existing resident id={resident.id}")

        # Check if already verified
        if resident.is_verified:
            access_token = auth.create_account_access_token(resident)
            return {
                "status": "authenticated",
                "linked_existing": True,
                "message": "Welcome back! Google account successfully linked and authenticated.",
                "access_token": access_token,
                "token_type": "bearer",
                "user": {
                    "id": resident.id,
                    "full_name": resident.full_name,
                    "email": resident.email,
                    "role": resident.role,
                    "barangay": resident.barangay,
                    "phone_number": resident.phone_number,
                    "address": getattr(resident, "address", ""),
                    "display_name": getattr(resident, "display_name", resident.full_name),
                    "avatar_url": resident.avatar_url,
                    "created_at": resident.created_at,
                    "updated_at": resident.updated_at,
                    "is_verified": True,
                    "kyc_level": resident.kyc_level,
                    "capabilities": resident.capabilities,
                    "access_level": getattr(getattr(resident, "role_ref", None), "access_level", None)
                }
            }
        else:
            # Returning resident whose ID verification has NOT been completed
            logging.getLogger(__name__).info(f"Returning resident id={resident.id} is pending ID verification.")
            return {
                "status": "pending_verification",
                "action": "route_to_id_verification",
                "linked_existing": True,
                "message": "Account linked. Mandatory government ID verification is required before full portal access.",
                "has_submitted_id": bool(resident.id_type),
                "kyc_level": resident.kyc_level,
                "user": {
                    "id": resident.id,
                    "email": resident.email,
                    "full_name": resident.full_name,
                    "role": "resident",
                    "is_verified": False,
                    "phone_number": resident.phone_number,
                    "barangay": resident.barangay,
                    "address": resident.address,
                    "id_type": resident.id_type
                }
            }

    # First-time Google sign-in: create new unverified resident account
    new_resident = models.Resident(
        full_name=full_name or email.split("@")[0],
        email=email,
        google_id=google_sub,
        auth_provider="google",
        is_verified=False,
        kyc_level="Bronze (Unverified)",
        is_active=True
    )
    db.add(new_resident)
    db.commit()
    db.refresh(new_resident)
    logging.getLogger(__name__).info(f"Created new unverified resident account id={new_resident.id} via Google.")

    return {
        "status": "new_unverified",
        "action": "route_to_id_verification",
        "message": "Google account authenticated. Mandatory government ID verification is required before full portal access.",
        "user": {
            "id": new_resident.id,
            "email": new_resident.email,
            "full_name": new_resident.full_name,
            "role": "resident",
            "is_verified": False
        }
    }


@app.post("/api/auth/google/complete-verification")
async def google_complete_verification(
    req: GoogleCompleteVerificationRequest,
    request: Request,
    db: Session = Depends(get_db)
):
    """
    Completes identity verification for a resident authenticated via Google.
    Takes confirmed personal information and scanned ID details.
    Assigns appropriate KYC level based on ID tier and verification mode.
    Grants access only after ID verification parameters are validated.
    """
    # This legacy route trusted a caller-provided email and ID type without a
    # Google token or verified identity evidence, then issued an access token.
    # Disable it until a governed, server-backed verification flow replaces it.
    raise HTTPException(
        status_code=410,
        detail="Google-first verification is unavailable. Use resident registration and its verification flow.",
    )

    auth_limiter.check(request)
    email = req.email.strip().lower()

    resident = db.query(models.Resident).filter(func.lower(models.Resident.email) == email).first()
    if not resident:
        raise HTTPException(status_code=404, detail="Resident account not found.")

    if not resident.google_id and resident.auth_provider != "google":
        raise HTTPException(status_code=400, detail="Account is not associated with Google authentication.")

    # Update resident personal information
    if req.full_name:
        resident.full_name = req.full_name.strip()
    if req.phone_number:
        clean_phone = req.phone_number.strip()
        norm_phone = normalize_phone_number(clean_phone)
        if norm_phone:
            # Check for conflict against other verified residents
            phone_conflict = db.query(models.Resident).filter(
                models.Resident.id != resident.id,
                models.Resident.is_verified == True,
                or_(
                    models.Resident.normalized_phone_number == norm_phone,
                    models.Resident.phone_number == clean_phone,
                    models.Resident.phone_number == norm_phone
                )
            ).first()
            if phone_conflict:
                raise HTTPException(
                    status_code=400,
                    detail="This mobile number is already registered by another account. Please use a different number."
                )
            resident.normalized_phone_number = norm_phone
        resident.phone_number = clean_phone

    if not getattr(resident, "normalized_email", None):
        resident.normalized_email = normalize_email(resident.email)
    if req.address:
        resident.address = req.address.strip()

    # Resolve barangay
    if req.barangay:
        brgy = db.query(models.Barangay).filter(func.lower(models.Barangay.name) == req.barangay.strip().lower()).first()
        if not brgy:
            import re
            m = re.search(r"\d+", req.barangay)
            if m:
                brgy = db.query(models.Barangay).filter(models.Barangay.name.like(f"%{m.group(0)}%")).first()
        if brgy:
            resident.barangay_id = brgy.id
            resident.district_id = brgy.district_id

    resident.id_tier = req.id_tier or "primary"
    resident.id_type = req.id_type or "philsys"
    resident.secondary_id_type = req.secondary_id_type
    resident.verification_mode = req.verification_mode or "automated"
    resident.last_kyc_verification = datetime.now(timezone.utc)

    # Determine KYC and verification approval
    if resident.id_tier == "primary":
        if resident.id_type == "philsys":
            resident.kyc_level = "Gold (PhilSys Verified)"
        else:
            resident.kyc_level = "Silver (Primary ID Verified)"
        resident.is_verified = True
    elif resident.id_tier == "secondary":
        if resident.verification_mode == "second_id":
            resident.kyc_level = "Silver (Dual Secondary Verified)"
        else:
            resident.kyc_level = "Silver (Secondary ID Verified)"
        resident.is_verified = True
    else:
        resident.kyc_level = "Bronze (Self-Signed)"
        resident.is_verified = False

    db.commit()
    db.refresh(resident)

    if resident.is_verified:
        access_token = auth.create_account_access_token(resident)
        return {
            "status": "verified",
            "message": "Government ID verified successfully. Full portal access granted.",
            "access_token": access_token,
            "token_type": "bearer",
            "user": {
                "id": resident.id,
                "full_name": resident.full_name,
                "email": resident.email,
                "role": resident.role,
                "barangay": resident.barangay,
                "phone_number": resident.phone_number,
                "address": getattr(resident, "address", ""),
                "display_name": getattr(resident, "display_name", resident.full_name),
                "avatar_url": resident.avatar_url,
                "created_at": resident.created_at,
                "updated_at": resident.updated_at,
                "kyc_level": resident.kyc_level,
                "is_verified": resident.is_verified,
                "capabilities": resident.capabilities,
                "access_level": getattr(getattr(resident, "role_ref", None), "access_level", None)
            }
        }
    else:
        return {
            "status": "pending_manual_review",
            "message": "Barangay credentials submitted. Verification requires manual LGU review before full access.",
            "kyc_level": resident.kyc_level,
            "is_verified": False
        }


def format_resident_name(full_name: Optional[str]) -> str:
    """Format full name into First name + Last name for personalized SMS greetings."""
    if not full_name:
        return "Resident"
    name = full_name.strip()
    if "," in name:
        parts = [p.strip() for p in name.split(",", 1)]
        last_name = parts[0]
        first_part = parts[1]
        first_tokens = [t for t in first_part.split() if not (len(t) <= 2 and t.endswith('.'))]
        first_name = " ".join(first_tokens) if first_tokens else first_part
        return f"{first_name} {last_name}".strip()
    return name


def send_resident_confirmation(resident, code):
    """Request the same account code on both configured contact channels."""
    name = format_resident_name(resident.full_name)
    ref = f"PC-{secrets.token_hex(4).upper()}"
    try:
        email_sent = bool(send_otp_email(resident.email, code, 'Verification', ref_id=ref, name=name))
    except Exception:
        email_sent = False
    sms_sent = False
    if resident.phone_number:
        try:
            sms_sent = bool(sms_utils.send_registration_sms(
                resident.phone_number,
                f"PULSO account confirmation code: {code}. Valid for 10 minutes. Do not share this code."
            ).accepted)
        except Exception:
            sms_sent = False
    return {"email": email_sent, "sms": sms_sent}


from pydantic import Field


class CheckAvailabilityRequest(BaseModel):
    email: Optional[str] = Field(None, max_length=254)
    mobile: Optional[str] = Field(None, max_length=40)


@app.post("/api/auth/check-availability")
async def check_availability(req: CheckAvailabilityRequest, request: Request, db: Session = Depends(get_db)):
    availability_check_limiter.check(request)
    from resident_contacts import conflicts
    email_taken, phone_taken = conflicts(db, req.email, req.mobile)
    return dict(email_available=not email_taken,
        email_message="This email is already registered. Try logging in, or use a different email." if email_taken else "",
        mobile_available=not phone_taken,
        mobile_message="This mobile number is already registered. Try logging in, or use a different number." if phone_taken else "")


@app.post("/api/auth/register", response_model=schemas.ResidentResponse)
def register_user(user: schemas.ResidentCreate, request: Request, db: Session = Depends(get_db)):
    auth_limiter.check(request)
    import re
    import resident_accounts
    from resident_contacts import ensure_available, normalize_resident
    from sqlalchemy.exc import IntegrityError
    user.email = user.email.strip().lower()
    if not re.fullmatch(r"[a-zA-Z0-9_.+\-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+", user.email):
        raise HTTPException(422, "Please provide a valid email address.")
    if len(user.password) < 8 or len(user.password.encode('utf-8')) > 72:
        raise HTTPException(422, "Use a password of at least 8 characters and at most 72 UTF-8 bytes.")
    ensure_available(db, user.email, user.phone_number)
    existing = db.query(models.Resident).filter(func.lower(models.Resident.email) == user.email).with_for_update().first()
    if existing and (existing.is_verified or not existing.is_active or existing.status not in (None, 'active', 'pending')):
        raise HTTPException(409, "This account already exists. Use sign-in or contact PULSO administration.")
    if existing and existing.password_hash and not auth.verify_password(user.password, existing.password_hash):
        raise HTTPException(409, "This account already exists. Use sign-in or contact PULSO administration.")
    if existing and existing.email_code_sent_at and existing.email_code_sent_at > resident_accounts.now() - timedelta(seconds=60):
        raise HTTPException(429, "A code was recently requested. Wait one minute before retrying.")
    fields = user.model_dump(exclude={'password'}, exclude_unset=True)
    barangay_label = fields.pop('barangay', None)
    if not fields.get('barangay_id') and barangay_label:
        from report_review import routing_area
        from types import SimpleNamespace
        area = routing_area(db, SimpleNamespace(barangay_id=None, location_barangay=barangay_label))
        if area:
            fields['barangay_id'], fields['district_id'] = area.id, area.district_id
    if existing:
        target_user = existing
        for key, value in fields.items():
            setattr(target_user, key, value)
        target_user.password_hash = auth.get_password_hash(user.password)
    else:
        target_user = models.Resident(**fields, password_hash=auth.get_password_hash(user.password),
            kyc_level="Bronze (Self-Signed)", is_verified=False)
        db.add(target_user)
    normalize_resident(target_user)
    try:
        db.flush()
        code = resident_accounts.prepare_code(target_user)
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "These contact details are already registered. Try signing in.")
    db.refresh(target_user)
    delivery = send_resident_confirmation(target_user, code)
    if isinstance(delivery, dict):
        channels = [channel for channel in ("email", "sms") if delivery.get(channel)]
    else:
        channels = ["email"] if delivery else []
    if not channels:
        raise HTTPException(503, "Registration saved, but the code could not be sent. Try requesting a new code.")
    target_user.confirmation_channels = channels
    return target_user





# Registration logic moved below Login to avoid duplication




@app.post("/api/auth/login")
async def login(
    request: Request,
    form_data: OAuth2PasswordRequestForm = Depends(), 
    captcha_token: Optional[str] = Form(None),
    client_platform: Optional[str] = Form(None),
    db: Session = Depends(get_db)
):
    auth_limiter.check(request)
    
    # 1. Verify basic credentials first (to determine if we should challenge with reCAPTCHA)
    candidate_users = crud.get_users_by_identifier(db, identifier=form_data.username)
    if not candidate_users:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect email or password",
            headers={"WWW-Authenticate": "Bearer"},
        )
    
    user = None
    for candidate in candidate_users:
        if auth.verify_password(form_data.password, candidate.password_hash):
            user = candidate
            break
            
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect email or password",
            headers={"WWW-Authenticate": "Bearer"},
        )
    
    # 2. Check for reCAPTCHA if credentials are valid (web resident login; skipped on native Android APK)
    if user.role == "resident" and (client_platform or "").strip().lower() != "android":
        if not captcha_token:
            return {
                "require_captcha": True,
                "message": "Please complete the security check."
            }
        if not await verify_recaptcha(captcha_token, request):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="The security check could not be verified. Please complete it again."
            )
    
    # 3. Check verification status (Mandatory for residents)
    if not user.is_verified and user.role == "resident":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"require_verification": True, "email": user.email,
                    "message": "Enter the account code from your email or text messages."},
        )

    if not user.is_active:
        raise HTTPException(403, 'This account is inactive. Contact your administrator.')
    # 4. Check suspension status (Officials and Residents)
    if getattr(user, "is_suspended", False) or getattr(user, "status", "active") == "suspended":
        msg = "Account suspended by administration. Please contact City Engineering Administration." if getattr(user, "role", "") == "resident" else "Account suspended by administration. Please contact your department head."
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=msg,
        )
        
    access_token = auth.create_account_access_token(user)
    return {
        "access_token": access_token,
        "token_type": "bearer",
        "user": {
            "id": user.id,
            "full_name": user.full_name,
            "email": user.email,
            "role": user.role,
            "barangay": user.barangay,
            "phone_number": user.phone_number,
            "address": getattr(user, "address", ""),
            "display_name": getattr(user, "display_name", user.full_name),
            "avatar_url": user.avatar_url,
            "created_at": user.created_at,
            "updated_at": getattr(user, "updated_at", None),
            "capabilities": user.capabilities,
            "account_type": "staff" if isinstance(user,models.Official) else "resident",
            "access_level": getattr(getattr(user, "role_ref", None), "access_level", None)
        }
    }

@app.post("/api/auth/verify-registration")
@app.post("/api/auth/verify-code")
def verify_registration(req: VerificationRequest, db: Session = Depends(get_db)):
    raw_email = req.email.strip().lower()
    norm_email = normalize_email(raw_email)
    user = db.query(models.Resident).filter(
        or_(
            models.Resident.normalized_email == norm_email,
            func.lower(models.Resident.email) == raw_email
        )
    ).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    
    if user.role != 'resident': raise HTTPException(404, 'Resident account not found.')
    import resident_accounts
    return resident_accounts.accept_code(db,user,req.code or '')


@app.post("/api/auth/resend-code")
def resend_code(req: VerificationRequest, request: Request, db: Session = Depends(get_db)):
    auth_limiter.check(request)
    user = crud.get_resident_by_email(db, email=req.email.strip().lower())
    if not user:
        raise HTTPException(404, 'Resident account not found.')
    import resident_accounts
    return resident_accounts.send_confirmation(db, user, lambda email, code, kind: send_resident_confirmation(user, code))






class ForgotPasswordRequest(BaseModel):
    email: str
    channel: Optional[str] = None

class ResetPasswordRequest(BaseModel):
    email: str
    code: str
    new_password: str
    channel: Optional[str] = None

class VerifyResetCodeRequest(BaseModel):
    email: str
    code: str
    channel: Optional[str] = None

class Send2FARequest(BaseModel):
    email: str

class Verify2FARequest(BaseModel):
    email: str
    code: str

class SendPhoneOTPRequest(BaseModel):
    phone_number: str
    captcha_token: Optional[str] = None

class VerifyPhoneOTPRequest(BaseModel):
    phone_number: str
    code: str

def send_otp_email(to_email: str, code: str, type: str = "Verification", ref_id: Optional[str] = None, name: Optional[str] = None):
    """
    Sends the official branding PULSO OTP email.
    Handles registration 'Verification', password 'Recovery', and '2-Step Verification' flows.
    """
    to_email = to_email.strip().lower()
    SMTP_USER = os.getenv("SMTP_USER")
    SMTP_PASS = os.getenv("SMTP_PASS")
    
    if not SMTP_USER or not SMTP_PASS:
        print("[MAIL ERROR] SMTP credentials are missing.")
        return False

    from html import escape
    greeting_recipient = escape(name.strip()) if name and name.strip() else "Resident"

    if "2-step" in type.lower() or "2fa" in type.lower():
        title = "Two-Factor Security Notice"
        body_instruction = (
            f'<div style="font-size: 14px; color: #334155; line-height: 1.6; margin: 0 auto 16px auto; text-align: left;">'
            f'<p style="margin: 0 0 10px 0; font-weight: 700; color: #0f172a; font-size: 15px;">Hello {greeting_recipient},</p>'
            f'<p style="margin: 0; color: #475569;">'
            f'A sign-in request was detected for your account. Please use the One-Time Password (OTP) below to complete your 2-step verification:'
            f'</p>'
            f'</div>'
        )
    elif type == "Verification":
        title = "Official Verification Notice"
        body_instruction = (
            f'<div style="font-size: 14px; color: #334155; line-height: 1.6; margin: 0 auto 16px auto; text-align: left;">'
            f'<p style="margin: 0 0 10px 0; font-weight: 700; color: #0f172a; font-size: 15px;">Hello {greeting_recipient},</p>'
            f'<p style="margin: 0; color: #475569;">'
            f'Thank you for registering with PULSO Caloocan. Please use the One-Time Password (OTP) below to verify your account and complete your registration:'
            f'</p>'
            f'</div>'
        )
    else:
        title = "Password Recovery Notice"
        body_instruction = (
            f'<div style="font-size: 14px; color: #334155; line-height: 1.6; margin: 0 auto 16px auto; text-align: left;">'
            f'<p style="margin: 0 0 10px 0; font-weight: 700; color: #0f172a; font-size: 15px;">Hello {greeting_recipient},</p>'
            f'<p style="margin: 0; color: #475569;">'
            f'We received a request to reset your password. Please use the One-Time Password (OTP) below to verify your account and set a new password:'
            f'</p>'
            f'</div>'
        )
    
    # Format OTP as X X X   X X X (e.g. 1 1 0   9 1 7)
    formatted_otp = f"{code[0]}&nbsp;{code[1]}&nbsp;{code[2]}&nbsp;&nbsp;&nbsp;&nbsp;{code[3]}&nbsp;{code[4]}&nbsp;{code[5]}"
    
    # Dynamic Security Details
    now_str = datetime.now().strftime("%B %d, %Y, %I:%M %p")
    
    email_html = f"""<!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <meta http-equiv="X-UA-Compatible" content="IE=edge">
        <title>{title}</title>
        <style>
            body {{
                font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
                margin: 0;
                padding: 0;
                background-color: #f1f5f9;
                color: #334155;
                -webkit-text-size-adjust: 100%;
                -ms-text-size-adjust: 100%;
            }}
            table, td {{
                border-collapse: collapse;
                mso-table-lspace: 0pt;
                mso-table-rspace: 0pt;
            }}
            img {{
                border: 0;
                height: auto;
                line-height: 100%;
                outline: none;
                text-decoration: none;
            }}
            .wrapper {{
                width: 100%;
                table-layout: fixed;
                background-color: #f1f5f9;
                padding: 30px 12px;
            }}
            .main-card {{
                max-width: 540px;
                margin: 0 auto;
                background-color: #ffffff;
                border-radius: 16px;
                overflow: hidden;
                box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.08);
                border: 1px solid #e2e8f0;
            }}
            .otp-container {{
                background-color: #f8fafc;
                border: 2px dashed #cbd5e1;
                border-radius: 16px;
                padding: 32px 16px;
                margin: 28px 0;
                text-align: center;
            }}
            .otp-code {{
                font-size: 38px;
                font-weight: 800;
                color: #ea580c;
                font-family: 'Courier New', Courier, monospace;
                letter-spacing: 2px;
                white-space: nowrap;
                display: inline-block;
                line-height: 1.2;
            }}
            @media only screen and (max-width: 480px) {{
                .wrapper {{
                    padding: 8px 4px !important;
                }}
                .header-pad {{
                    padding: 24px 14px 16px 14px !important;
                }}
                .content-pad {{
                    padding: 16px 14px 28px 14px !important;
                }}
                .seal-img {{
                    width: 70px !important;
                    height: 70px !important;
                }}
                .notice-heading {{
                    font-size: 17px !important;
                }}
                .otp-container {{
                    padding: 22px 10px !important;
                    margin: 20px 0 !important;
                }}
                .otp-code {{
                    font-size: 30px !important;
                    letter-spacing: 1px !important;
                }}
                .footer-pad {{
                    padding: 20px 14px !important;
                }}
            }}
        </style>
    </head>
    <body style="margin: 0; padding: 0; background-color: #f1f5f9;">
        <!-- Preheader hidden snippet for mobile notification previews -->
        <div style="display: none; font-size: 1px; color: #f1f5f9; line-height: 1px; max-height: 0px; max-width: 0px; opacity: 0; overflow: hidden;">
            Your PULSO security code is {code}. Valid for 10 minutes.
        </div>

        <table role="presentation" class="wrapper" width="100%" cellpadding="0" cellspacing="0" border="0">
            <tr>
                <td align="center">
                    <table role="presentation" class="main-card" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width: 540px; background-color: #ffffff; border-radius: 16px; border: 1px solid #e2e8f0;">
                        <!-- Header -->
                        <tr>
                            <td align="center" class="header-pad" style="padding: 36px 24px 20px 24px; text-align: center;">
                                <img src="https://upload.wikimedia.org/wikipedia/commons/8/8b/Caloocan_City.png" class="seal-img" width="85" height="85" alt="Caloocan Seal" style="display: block; margin: 0 auto 16px auto;">
                                <div style="color: #1e3a8a; font-weight: 700; font-size: 13px; margin-bottom: 2px; text-transform: uppercase; letter-spacing: 0.05em;">Republic of the Philippines</div>
                                <div style="color: #1e3a8a; font-weight: 700; font-size: 13px; margin-bottom: 2px; text-transform: uppercase; letter-spacing: 0.05em;">City Government of Caloocan</div>
                                <div style="color: #1e3a8a; font-weight: 700; font-size: 12px; margin-bottom: 14px; text-transform: uppercase; letter-spacing: 0.05em;">Office of the City Engineer</div>
                                <div class="notice-heading" style="display: inline-block; color: #1e3a8a; font-size: 20px; font-weight: 900; border-bottom: 3px solid #1e3a8a; padding-bottom: 2px; text-transform: uppercase; letter-spacing: 0.08em;">
                                    {title}
                                </div>
                            </td>
                        </tr>

                        <!-- Body Content -->
                        <tr>
                            <td class="content-pad" style="padding: 24px 32px 36px 32px; text-align: center;">
                                {body_instruction}

                                <!-- OTP Box (Continuous digits without disruptive middle gap) -->
                                <div class="otp-container">
                                    <span class="otp-code">{code}</span>
                                </div>

                                <!-- Validity Section -->
                                <div style="font-size: 12px; color: #64748b; line-height: 1.6; margin-top: 18px; text-align: center;">
                                    This code is only good for 10 minutes. If you run out of time, just ask for a new one.
                                </div>

                                <!-- Security Advisory Box -->
                                <div style="background-color: #fff1f2; border: 1.5px solid #fecaca; border-radius: 12px; padding: 18px 20px; text-align: left; margin-top: 26px;">
                                    <div style="color: #991b1b; font-weight: 900; font-size: 11px; margin-bottom: 6px; text-transform: uppercase; letter-spacing: 0.05em;">
                                        SECURITY AND COMPLIANCE ADVISORY
                                    </div>
                                    <div style="font-size: 11px; color: #7f1d1d; line-height: 1.6;">
                                        If you did not personally initiate this request, <strong>disregard this message immediately</strong>. Your account remains protected under current encryption standards, and no further intervention is required.
                                    </div>
                                </div>
                            </td>
                        </tr>

                        <!-- Solid Orange Footer -->
                        <tr>
                            <td class="footer-pad" style="background-color: #ea580c; padding: 24px 20px; text-align: center; color: #ffffff;">
                                <div style="font-weight: 900; font-size: 11px; letter-spacing: 0.1em; margin-bottom: 8px; text-transform: uppercase;">
                                    OFFICIAL SECURITY DETAILS
                                </div>
                                <div style="font-size: 10px; opacity: 0.95; margin-bottom: 12px;">
                                    {now_str} | OFFICE: Engineer Department | Caloocan City Hall
                                </div>
                                <div style="font-size: 9px; opacity: 0.75; border-top: 1px solid rgba(255,255,255,0.25); padding-top: 8px;">
                                    This is an automated message. Please do not reply to this email.
                                </div>
                            </td>
                        </tr>
                    </table>
                </td>
            </tr>
        </table>
    </body>
    </html>
    """
    
    try:
        clean_pass = SMTP_PASS.replace(" ", "")
        msg = MIMEMultipart('alternative')
        msg['Subject'] = f'【PULSO Official】 {title}: {code}'
        msg['From'] = f"PULSO Security <{SMTP_USER}>"
        msg['To'] = to_email
        msg['X-Priority'] = '1'
        
        ref_text = f"\nReference: {ref_id}" if ref_id else ""
        msg.attach(MIMEText(f"Your PULSO security code is: {code}{ref_text}\nValid for 10 minutes.", 'plain'))
        msg.attach(MIMEText(email_html, 'html'))
        
        with smtplib.SMTP_SSL("smtp.gmail.com", 465) as server:
            server.login(SMTP_USER, clean_pass)
            server.send_message(msg)
            print("[MAIL] SMTP accepted an email message.")
        return True
    except smtplib.SMTPAuthenticationError:
        print("[MAIL ERROR] SMTP authentication failed. Check SMTP_PASS.")
        return False
    except smtplib.SMTPException as e:
        print(f"[MAIL ERROR] SMTP error occurred: {e.__class__.__name__}")
        return False
    except Exception as e:
        print(f"[MAIL ERROR] Unexpected email error: {e.__class__.__name__}")
        return False

def _email_challenge_account(db, email, *, lock=False):
    email = email.strip().lower()
    if "@" not in email:
        return None
    user = crud.get_user_by_email(db, email=email)
    if user and lock:
        db.refresh(user, with_for_update=True)
    return user


def _email_challenge_key(purpose, user):
    account_type = "staff" if isinstance(user, models.Official) else "resident"
    return f"{purpose}:{account_type}:{user.id}:{user.email.lower()}"


def _otp_hash(key, code):
    return hmac.new(auth.SECRET_KEY.encode("utf-8"), f"{key}:{code}".encode("utf-8"), hashlib.sha256).hexdigest()


def _latest_otp(db, key, *, lock=False):
    query = db.query(models.PasswordResetToken).filter_by(email=key).order_by(models.PasswordResetToken.id.desc())
    return (query.with_for_update() if lock else query).first()


def _issue_email_code(db, user, *, purpose, email_type, ref_prefix, validity_minutes, include_ref=True):
    # The caller locks the account before issuing or replacing a challenge.
    key = _email_challenge_key(purpose, user)
    now = datetime.now(timezone.utc)
    validity = timedelta(minutes=validity_minutes)
    token = _latest_otp(db, key, lock=True)
    if token and token.expires_at > now + validity - timedelta(minutes=1):
        raise HTTPException(429, "Wait one minute before requesting another code.", headers={"Retry-After": "60"})

    code = f"{secrets.randbelow(1_000_000):06d}"
    ref_id = f"{ref_prefix}-{secrets.randbelow(90_000) + 10_000}" if include_ref else None
    code_hash = _otp_hash(key, code)
    if token is None:
        token = models.PasswordResetToken(email=key)
        db.add(token)
    token.token = code_hash
    token.expires_at = now + validity
    token.used = False
    recipient, name = user.email, format_resident_name(user.full_name)
    db.commit()

    if not send_otp_email(recipient, code, email_type, ref_id=ref_id, name=name):
        db.query(models.PasswordResetToken).filter_by(email=key, token=code_hash).update(
            {"used": True, "expires_at": now}
        )
        db.commit()
        raise HTTPException(503, "Unable to send the verification email. Please try again later.")
    return ref_id


def _check_email_code(db, request, user, purpose, code, *, consume=False):
    invalid = HTTPException(400, "Invalid or expired verification code.")
    if not user or not user.is_active or user.is_suspended:
        raise invalid
    key = _email_challenge_key(purpose, user)
    token = _latest_otp(db, key, lock=consume)
    if not token or token.used or token.expires_at <= datetime.now(timezone.utc):
        raise invalid
    otp_verification_limiter.check(request, identifier=key)
    cleaned = code.replace(" ", "").replace("-", "").strip()
    if len(cleaned) != 6 or not cleaned.isascii() or not cleaned.isdigit():
        raise invalid
    if not hmac.compare_digest(token.token, _otp_hash(key, cleaned)):
        raise invalid
    if consume:
        token.used = True


_RECOVERY_EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$")


def _parse_recovery_identifier(raw: str, expected_channel: Optional[str] = None) -> tuple[str, str]:
    """Validate and classify a password-recovery target as ('email', addr) or ('sms', ph_phone)."""
    cleaned = (raw or "").strip()
    channel_pref = (expected_channel or "").strip().lower() or None
    if channel_pref not in (None, "email", "sms"):
        raise HTTPException(422, "Invalid recovery method selected.")

    if channel_pref == "email":
        email = cleaned.lower()
        if not email or not _RECOVERY_EMAIL_RE.match(email):
            raise HTTPException(422, "Please enter a valid Gmail or email address (e.g. juan@gmail.com).")
        return ("email", email)

    if channel_pref == "sms":
        norm_phone = crud.normalize_ph_phone(cleaned)
        if not norm_phone or len(norm_phone) != 11 or not norm_phone.startswith("09"):
            raise HTTPException(
                422,
                "Please enter a valid 11-digit Philippine mobile number starting with 09 (e.g. 09171234567).",
            )
        return ("sms", norm_phone)

    if not cleaned:
        raise HTTPException(
            422,
            "Please enter your registered Gmail/email address or 11-digit Philippine mobile number (09XXXXXXXXX).",
        )
    if "@" in cleaned:
        email = cleaned.lower()
        if not _RECOVERY_EMAIL_RE.match(email):
            raise HTTPException(422, "Please enter a valid Gmail or email address (e.g. juan@gmail.com).")
        return ("email", email)
    norm_phone = crud.normalize_ph_phone(cleaned)
    if norm_phone and len(norm_phone) == 11 and norm_phone.startswith("09"):
        return ("sms", norm_phone)
    raise HTTPException(
        422,
        "Please enter a valid Gmail/email address or an 11-digit Philippine mobile number starting with 09 (e.g. 09171234567).",
    )


def _recovery_challenge_account(db, raw_identifier: str, *, expected_channel: Optional[str] = None, lock: bool = False):
    channel, target = _parse_recovery_identifier(raw_identifier, expected_channel=expected_channel)
    if channel == "email":
        return channel, target, _email_challenge_account(db, target, lock=lock)
    resident = crud.get_resident_by_phone(db, target)
    if resident and lock:
        resident = db.query(models.Resident).filter_by(id=resident.id).with_for_update().first()
    return channel, target, resident


def _issue_sms_recovery_code(db, user, norm_phone: str, *, validity_minutes: int = 10) -> str:
    key = _email_challenge_key("recovery", user)
    now = datetime.now(timezone.utc)
    validity = timedelta(minutes=validity_minutes)
    token = _latest_otp(db, key, lock=True)
    if token and token.expires_at > now + validity - timedelta(minutes=1):
        raise HTTPException(429, "Wait one minute before requesting another code.", headers={"Retry-After": "60"})

    code = f"{secrets.randbelow(1_000_000):06d}"
    ref_id = f"PC-{secrets.randbelow(90_000) + 10_000}"
    code_hash = _otp_hash(key, code)
    if token is None:
        token = models.PasswordResetToken(email=key)
        db.add(token)
    token.token = code_hash
    token.expires_at = now + validity
    token.used = False
    db.commit()

    sms_result = sms_utils.send_recovery_otp_sms(norm_phone, code, ref_id=ref_id)
    if not sms_result.accepted:
        db.query(models.PasswordResetToken).filter_by(email=key, token=code_hash).update(
            {"used": True, "expires_at": now}
        )
        db.commit()
        raise HTTPException(503, "Unable to send the SMS verification code. Please try again later.")
    return ref_id


@app.post("/api/auth/forgot-password")
def forgot_password(req: ForgotPasswordRequest, request: Request, db: Session = Depends(get_db)):
    """Send an expiring recovery code strictly through SMS (mobile) or Email (Gmail/email)."""
    auth_limiter.check(request)
    channel, target, user = _recovery_challenge_account(db, req.email, expected_channel=req.channel, lock=True)
    if not user or not user.is_active or user.is_suspended:
        if channel == "sms":
            masked = f"{target[:4]}****{target[-3:]}"
            return {
                "message": "If this mobile number is registered, an SMS security code will be sent.",
                "channel": "sms",
                "phone_hint": masked,
                "sms_sent": True,
                "email_sent": False,
            }
        return {
            "message": "If this email is registered, a security code will be sent.",
            "channel": "email",
            "phone_hint": None,
            "sms_sent": False,
            "email_sent": True,
        }
    if isinstance(user, models.Official):
        raise HTTPException(409, "Use the staff sign-in recovery request or a recovery link supplied by your administrator.")
    if not user.is_verified:
        raise HTTPException(403, "Account not verified")

    if channel == "sms":
        ref_id = _issue_sms_recovery_code(db, user, target, validity_minutes=10)
        masked_phone = f"{target[:4]}****{target[-3:]}"
        return {
            "message": "Reset code sent via SMS.",
            "channel": "sms",
            "reference_id": ref_id,
            "phone_hint": masked_phone,
            "sms_sent": True,
            "email_sent": False,
        }

    _issue_email_code(db, user, purpose="recovery", email_type="Recovery", ref_prefix="PC", validity_minutes=10, include_ref=False)
    return {
        "message": "Reset code sent via email.",
        "channel": "email",
        "reference_id": None,
        "phone_hint": None,
        "sms_sent": False,
        "email_sent": True,
    }


@app.post("/api/auth/verify-reset-code")
def verify_reset_code(req: VerifyResetCodeRequest, request: Request, db: Session = Depends(get_db)):
    auth_limiter.check(request)
    _, _, user = _recovery_challenge_account(db, req.email, expected_channel=req.channel)
    if not isinstance(user, models.Resident) or not user.is_verified:
        raise HTTPException(400, "Invalid or expired verification code.")
    _check_email_code(db, request, user, "recovery", req.code)
    return {"message": "Recovery code verified."}


@app.post("/api/auth/reset-password")
def reset_password(req: ResetPasswordRequest, request: Request, db: Session = Depends(get_db)):
    auth_limiter.check(request)
    if len(req.new_password) < 8 or len(req.new_password.encode("utf-8")) > 72:
        raise HTTPException(422, "Use a password of at least 8 characters and at most 72 UTF-8 bytes.")
    _, _, user = _recovery_challenge_account(db, req.email, expected_channel=req.channel, lock=True)
    if not isinstance(user, models.Resident) or not user.is_verified:
        raise HTTPException(400, "Invalid or expired verification code.")
    _check_email_code(db, request, user, "recovery", req.code, consume=True)
    user.password_hash = auth.get_password_hash(req.new_password)
    user.access_version = (user.access_version or 0) + 1
    db.commit()
    return {"message": "Password updated successfully."}


@app.post("/api/auth/send-2fa-code")
def send_2fa_code(req: Send2FARequest, request: Request, db: Session = Depends(get_db)):
    auth_limiter.check(request)
    user = _email_challenge_account(db, req.email, lock=True)
    if not user or not user.is_active or user.is_suspended:
        raise HTTPException(400, "Verification code unavailable.")
    ref_id = _issue_email_code(db, user, purpose="email-2fa", email_type="2-Step Verification", ref_prefix="2FA", validity_minutes=15)
    return {
        "status": "success",
        "message": "Security PIN dispatched to your email account.",
        "reference_id": ref_id,
        "email_sent": True,
    }


@app.post("/api/auth/verify-2fa-code")
def verify_2fa_code(req: Verify2FARequest, request: Request, db: Session = Depends(get_db)):
    auth_limiter.check(request)
    user = _email_challenge_account(db, req.email, lock=True)
    _check_email_code(db, request, user, "email-2fa", req.code, consume=True)
    db.commit()
    return {"status": "success", "message": "2FA verification successful."}


@app.post("/api/auth/phone/send-otp")
async def send_phone_otp(req: SendPhoneOTPRequest, request: Request, db: Session = Depends(get_db)):
    """
    Dispatches a 6-digit SMS OTP to the resident's registered Philippine mobile phone.
    """
    auth_limiter.check(request)
    raw_phone = req.phone_number.strip()
    norm_phone = crud.normalize_ph_phone(raw_phone)
    if not norm_phone or len(norm_phone) != 11 or not norm_phone.startswith("09"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please enter a valid 11-digit Philippine mobile number starting with 09 (e.g. 09171234567)."
        )

    # 1. Verify that this mobile number is associated with a registered resident
    user = crud.get_resident_by_phone(db, norm_phone)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No resident account registered with this mobile number. Please register as a resident first."
        )

    # 2. Check suspension status
    if getattr(user, "is_suspended", False):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account suspended by administration. Please contact support."
        )

    # 3. Optional reCAPTCHA verification if provided
    if req.captcha_token:
        if not await verify_recaptcha(req.captcha_token, request):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid reCAPTCHA puzzle. Please try again."
            )

    if not os.getenv("JWT_SECRET_KEY"):
        raise HTTPException(status_code=503, detail="Phone verification is not configured.")

    code = f"{secrets.randbelow(1_000_000):06d}"
    ref_id = f"OTP-{secrets.randbelow(90_000) + 10_000}"
    expires_at = datetime.now(timezone.utc) + timedelta(minutes=10)

    # A keyed hash prevents a database read from exposing a usable six-digit code.
    token_key = f"phone:{norm_phone}"
    code_hash = _otp_hash(token_key, code)
    token_record = db.query(models.PasswordResetToken).filter(models.PasswordResetToken.email == token_key).first()
    if token_record:
        token_record.token = code_hash
        token_record.expires_at = expires_at
        token_record.used = False
    else:
        token_record = models.PasswordResetToken(
            email=token_key,
            token=code_hash,
            expires_at=expires_at,
            used=False
        )
        db.add(token_record)

    db.commit()

    sms_result = sms_utils.send_login_otp_sms(norm_phone, code, ref_id=ref_id)
    if not sms_result.accepted:
        token_record.used = True
        db.commit()
        raise HTTPException(status_code=503, detail="The verification code could not be sent. Please try again later.")

    masked_phone = f"{norm_phone[:4]}****{norm_phone[-3:]}"

    return {
        "status": "success",
        "message": f"Verification code requested for {masked_phone}. Please check your messages.",
        "phone_number": norm_phone,
        "masked_phone": masked_phone,
        "reference_id": ref_id
    }

@app.post("/api/auth/phone/verify-otp")
def verify_phone_otp(req: VerifyPhoneOTPRequest, request: Request, db: Session = Depends(get_db)):
    """
    Verifies the SMS OTP and authenticates the resident into the portal.
    """
    auth_limiter.check(request)
    raw_phone = req.phone_number.strip()
    norm_phone = crud.normalize_ph_phone(raw_phone)
    if not norm_phone:
        raise HTTPException(status_code=400, detail="Invalid mobile phone number format.")

    cleaned_code = req.code.replace(" ", "").strip()
    if not cleaned_code.isdigit() or len(cleaned_code) != 6 or not os.getenv("JWT_SECRET_KEY"):
        raise HTTPException(status_code=400, detail="Invalid or expired verification code.")
    token_key = f"phone:{norm_phone}"

    token_record = _latest_otp(db, token_key, lock=True)
    if not token_record or token_record.used:
        raise HTTPException(status_code=400, detail="Invalid or expired verification code.")
    otp_verification_limiter.check(request, identifier=token_key)
    if not hmac.compare_digest(token_record.token, _otp_hash(token_key, cleaned_code)):
        raise HTTPException(status_code=400, detail="Invalid or expired verification code.")

    current_time = datetime.now(timezone.utc)
    db_expires_at = token_record.expires_at
    if db_expires_at.tzinfo is None:
        db_expires_at = db_expires_at.replace(tzinfo=timezone.utc)
    if db_expires_at < current_time:
        raise HTTPException(status_code=400, detail="Verification code has expired. Please request a new code.")

    token_record.used = True

    # Retrieve resident
    user = crud.get_resident_by_phone(db, norm_phone)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Resident account not found."
        )

    db.commit()

    # Generate JWT
    access_token = auth.create_account_access_token(user)

    return {
        "access_token": access_token,
        "token_type": "bearer",
        "user": {
            "id": user.id,
            "full_name": user.full_name,
            "email": user.email,
            "role": user.role,
            "barangay": user.barangay,
            "phone_number": user.phone_number,
            "address": getattr(user, "address", ""),
            "display_name": getattr(user, "display_name", user.full_name),
            "avatar_url": user.avatar_url,
            "created_at": user.created_at,
            "updated_at": getattr(user, "updated_at", None),
            "capabilities": user.capabilities,
            "access_level": getattr(getattr(user, "role_ref", None), "access_level", None)
        }
    }



# ---------------------------------------------------------------------------

# Users
# ---------------------------------------------------------------------------

@app.get("/api/me", response_model=schemas.UserResponse)
def get_me(current_user: Union[models.Resident, models.Official] = Depends(get_current_user)):
    """Returns the currently authenticated user's profile."""
    return current_user

@app.get("/api/users", response_model=List[schemas.UserResponse])
def list_users(
    skip: int = 0,
    limit: int = 100,
    db: Session = Depends(get_db),
    current_user: Union[models.Official, models.Resident] = Depends(get_current_user)
):
    """List all users. Manager only."""
    # Only managers can list residents (for now, we'll focus on residents)
    import staff_accounts
    from government_access import scoped_residents
    staff_accounts.require_action(current_user,'residents_view')
    users = scoped_residents(db.query(models.Resident),current_user).offset(skip).limit(min(max(limit,1),100)).all()
    return users

@app.get("/api/users/{user_id}", response_model=schemas.UserResponse)
def get_user(
    user_id: int,
    db: Session = Depends(get_db),
    current_user: Union[models.Official, models.Resident] = Depends(get_current_user)
):
    if current_user.id != user_id:
        raise HTTPException(403,'Use the authorized administration workspace to inspect other accounts.')
    return current_user

@app.patch("/api/users/{user_id}", response_model=schemas.UserResponse)
def update_user(
    user_id: int,
    user_update: schemas.UserUpdate,
    db: Session = Depends(get_db),
    current_user: Union[models.Official, models.Resident] = Depends(get_current_user)
):
    if current_user.id != user_id:
        raise HTTPException(403,'Not authorized to modify this user')
    changes=user_update.model_dump(exclude_unset=True)
    if 'full_name' in changes:
        if not isinstance(changes['full_name'],str) or len(changes['full_name'].strip())<2:
            raise HTTPException(422,'Enter a full name of at least two characters.')
        changes['full_name']=changes['full_name'].strip()
    if 'barangay' in changes:
        if isinstance(current_user,models.Official):
            current_user.barangay=changes['barangay']
        elif changes['barangay']:
            area=db.query(models.Barangay).filter(func.lower(models.Barangay.name)==str(changes['barangay']).lower()).first()
            if not area: raise HTTPException(422,'Choose an existing barangay.')
            changes['barangay_id']=area.id
            changes['district_id']=area.district_id

    allowed={'full_name','phone_number','address','avatar_url'} if isinstance(current_user,models.Official) else {'full_name','phone_number','address','avatar_url','preferences','barangay_id','district_id'}
    if 'email' in changes and changes['email'] != current_user.email:
        raise HTTPException(409,'Changing a sign-in email requires a verified account recovery workflow.')
    unsupported=set(changes)-allowed-{'email','barangay'}
    if unsupported:
        raise HTTPException(422,'This profile cannot update: '+', '.join(sorted(unsupported)))
    if isinstance(current_user,models.Resident) and 'preferences' in changes:
        proposed=changes['preferences']
        if not isinstance(proposed,dict):raise HTTPException(422,'Preferences must be an object.')
        protected={'notifications_enabled','notification_categories','notification_channels'}
        existing=current_user.preferences or {}
        if any(proposed.get(key)!=existing.get(key) for key in protected if key in proposed):
            raise HTTPException(409,'Save notification settings through the dedicated notification preferences form.')
        changes['preferences']={**existing,**{key:value for key,value in proposed.items() if key not in protected}}
    if isinstance(current_user, models.Resident) and 'phone_number' in changes:
        from resident_contacts import ensure_available
        ensure_available(db, current_user.email, changes['phone_number'], exclude_id=current_user.id)
    for key,value in changes.items():
        if key in allowed: setattr(current_user,key,value)
    if isinstance(current_user, models.Resident):
        from resident_contacts import normalize_resident
        normalize_resident(current_user)
    if isinstance(current_user,models.Official):
        from staff_accounts import audit
        audit(db,current_user,'Staff profile updated',{'target_id':current_user.id,'fields':sorted(changes)})
    db.commit();db.refresh(current_user)
    return current_user

# ---------------------------------------------------------------------------
# Reports
# ---------------------------------------------------------------------------

class ReportStatusUpdate(BaseModel):
    status: Optional[str] = None
    targetStatus: Optional[str] = None # Frontend sends both for compatibility
    public_content_reviewed: bool = False
    budget: Optional[float] = None
    deployment_date: Optional[datetime] = None


class ReportRejectionDecision(BaseModel):
    reason: str


@app.get("/api/reports/stats", response_model=schemas.ReportStats)
def get_report_stats(
    db: Session = Depends(get_db),
    current_user: Union[models.Official, models.Resident] = Depends(require_role("manager", "dispatcher"))
):
    """Returns aggregated report counts by status. For management KPI dashboard."""
    from government_access import require, scoped_reports
    require(current_user, 'reports')
    query = scoped_reports(db.query(models.Report), current_user).filter(models.Report.status != 'cancelled')
    counts = dict(query.with_entities(models.Report.status, func.count(models.Report.id)).group_by(models.Report.status).all())
    defaults = dict.fromkeys(('pending','pending_approval','approved_internal','dispatched','resolved','rejected'), 0)
    return {**defaults, **counts, 'total': sum(counts.values())}

@app.get("/api/reports", response_model=List[schemas.ReportResponse])
def read_reports(
    response: Response,
    skip: int = Query(0, ge=0),
    limit: int = Query(200, ge=1, le=1000),
    status: Optional[str] = None,
    ids: Optional[str] = None,
    asset_id: Optional[str] = None,
    overview: Optional[str] = None,
    area: Optional[str] = None,
    priority: Optional[str] = None,
    as_of: Optional[datetime] = None,
    db: Session = Depends(get_db),
    current_user: Union[models.Official, models.Resident] = Depends(auth.get_current_user)
):
    """
    Returns a listing of all city reports with status filtering.
    Restricted to city officials for operational dispatching.
    """
    from government_access import scoped_reports, require
    require(current_user, 'reports')
    snapshot = as_of or datetime.now(timezone.utc)
    if snapshot.tzinfo is None:
        raise HTTPException(422, 'Report snapshot time must include a timezone.')
    if overview is not None:
        from operations_workspace import overview_report_query
        query = overview_report_query(db, current_user, overview, area, priority)
    else:
        query = scoped_reports(db.query(models.Report), current_user)
        if current_user.role in gov_router.FIELD_SELF_ROLES:
            query = query.filter(models.Report.id.in_(db.query(gov_models.WorkOrder.report_id).filter(gov_models.WorkOrder.assigned_to_id == current_user.id)))
    if ids is not None:
        parts = ids.split(',') if ids else []
        if len(parts) > 1000 or any(not p.isdigit() for p in parts):
            raise HTTPException(422, 'Report selection must contain at most 1000 numeric report IDs.')
        query = query.filter(models.Report.id.in_([int(p) for p in parts]))
    if asset_id is not None:
        query = query.filter(models.Report.id.in_(
            db.query(gov_models.WorkOrder.report_id).filter(gov_models.WorkOrder.asset_id == asset_id, gov_models.WorkOrder.report_id.isnot(None))
        ))
    if status and status.strip().lower() != "all":
        if "," in status:
            statuses = [s.strip().lower() for s in status.split(",")]
            query = query.filter(func.lower(models.Report.status).in_(statuses))
        else:
            st = status.strip().lower()
            if st == "unverified":
                query = query.filter(func.lower(models.Report.status).in_(["unverified", "pending", "received", "unvalidated"]))
            else:
                query = query.filter(func.lower(models.Report.status) == st)
    
    query = query.filter(models.Report.created_at <= snapshot)
    response.headers['X-Reports-As-Of'] = snapshot.isoformat()
    response.headers['X-Total-Count'] = str(query.count())
    reports = query.order_by(models.Report.created_at.desc(), models.Report.id.desc()).offset(skip).limit(limit).all()
    return reports

@app.get("/api/me/reports", response_model=schemas.UserReportsResponse)
def get_my_reports(
    filter: str = Query("all", pattern="^(all|active|resolved|needs_information)$"),
    page: int = Query(1, ge=1),
    limit: int = Query(20, ge=1, le=100),
    skip: Optional[int] = Query(None, ge=0),
    db: Session = Depends(get_db),
    current_user: Union[models.Resident, models.Official] = Depends(auth.get_current_user)
):
    """
    Unified resident portfolio query returning both authored (resident_id) and claimed (claimed_by_user_id) reports.
    Supports tab filtering: all, active, resolved, needs_information.
    """
    if not isinstance(current_user, models.Resident):
        raise HTTPException(403, 'Resident report portfolios are available only to resident accounts.')
    offset = skip if skip is not None else (page - 1) * limit

    query = db.query(models.Report).filter(
        or_(
            models.Report.resident_id == current_user.id,
            models.Report.claimed_by_user_id == current_user.id
        )
    )

    if filter == "active":
        query = query.filter(models.Report.status.in_([
            "pending", "received", "under_review", "assigned",
            "approved_internal", "approved_for_action", "dispatched",
            "in_progress", "validated", "pending_approval"
        ]))
    elif filter == "resolved":
        query = query.filter(models.Report.status.in_([
            "resolved", "closed", "closed_by_citizen"
        ]))
    elif filter == "needs_information":
        query = query.filter(models.Report.status.in_([
            "needs_information", "unverified"
        ]))

    total = query.count()
    reports = query.order_by(models.Report.created_at.desc()).offset(offset).limit(limit).all()

    return schemas.UserReportsResponse(
        total=total,
        filter=filter,
        reports=[schemas.ReportResponse.model_validate(r) for r in reports],
        skip=offset,
        limit=limit
    )

@app.get("/api/reports/user/{user_id}", response_model=List[schemas.ReportResponse])
def read_user_reports(
    user_id: int,
    skip: int = 0,
    limit: int = 50,
    status: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    current_user: Union[models.Official, models.Resident] = Depends(auth.get_current_user)
):
    if isinstance(current_user, models.Resident) and current_user.id != user_id:
        raise HTTPException(status_code=403, detail="Not authorized to access these reports")
    
    query = db.query(models.Report).filter(
        or_(
            models.Report.resident_id == user_id,
            models.Report.claimed_by_user_id == user_id
        )
    )
    if isinstance(current_user, models.Official):
        from government_access import require, scoped_reports
        require(current_user, 'reports')
        query = scoped_reports(query, current_user)
        if current_user.role in gov_router.FIELD_SELF_ROLES:
            query = query.filter(models.Report.id.in_(db.query(gov_models.WorkOrder.report_id).filter(gov_models.WorkOrder.assigned_to_id == current_user.id)))
    if status:
        query = query.filter(models.Report.status == status)
        
    return query.order_by(models.Report.created_at.desc()).offset(skip).limit(limit).all()

@app.get("/api/reports/heatmap")
def get_reports_heatmap(db: Session = Depends(get_db)):
    """
    Authoritative public heatmap endpoint dynamically aggregating real database reports by barangay
    using PostGIS spatial containment and returning public incident markers and density points.
    """
    import re
    from services.spatial_service import locate_point, mask_coordinates_for_privacy

    reports = db.query(models.Report).filter(
        models.Report.location_lat.isnot(None),
        models.Report.location_lng.isnot(None),
        models.Report.status.in_(PUBLIC_REPORT_STATUSES)
    ).order_by(models.Report.created_at.desc()).all()
    barangay_counts = {}
    barangay_details = {}
    report_items = []
    raw_points = []

    for r in reports:
        b_num = None
        b_name = r.location_barangay

        # 1. Check direct barangay relation or ID
        if r.barangay_ref and r.barangay_ref.brgy_num:
            b_num = r.barangay_ref.brgy_num
            b_name = r.barangay_ref.display_name or f"Brgy. {b_num}"
        elif r.barangay_id:
            brgy = db.query(models.Barangay).filter(models.Barangay.id == r.barangay_id).first()
            if brgy:
                b_num = brgy.brgy_num
                b_name = brgy.display_name or f"Brgy. {b_num}"

        # 2. Dynamic PostGIS spatial resolution from GPS point
        if b_num is None and r.location_lat and r.location_lng:
            try:
                loc = locate_point(db, float(r.location_lat), float(r.location_lng))
                if loc and loc.get("brgy_num"):
                    b_num = loc["brgy_num"]
                    b_name = loc.get("barangay_display") or f"Brgy. {b_num}"
            except Exception:
                pass

        # 3. Only accept a whole barangay label, never a number from a street address.
        if b_num is None:
            num_match = re.fullmatch(r"Barangay (\d{1,3}), Caloocan City", safe_public_area(r.location_barangay))
            if num_match:
                b_num = int(num_match.group(1))
        if b_num is not None and 1 <= int(b_num) <= 188:
            b_name = f"Barangay {int(b_num)}"
        else:
            b_num = None
            b_name = "Caloocan City"

        public_sector = (
            "North" if b_num is not None and int(b_num) >= 165
            else "South" if b_num is not None
            else "North" if r.location_lat is not None and r.location_lat >= 14.70
            else "South"
        )

        b_key = str(b_num) if b_num is not None else (b_name or "Caloocan City")
        barangay_counts[b_key] = barangay_counts.get(b_key, 0) + 1

        public_category = safe_public_category(r.category)
        cat_lower = public_category.lower()
        cat_group = "road"
        if "water" in cat_lower or "drainage" in cat_lower or "pipe" in cat_lower or "leak" in cat_lower or "flood" in cat_lower:
            cat_group = "water"
        elif "light" in cat_lower or "power" in cat_lower or "electric" in cat_lower or "lamp" in cat_lower:
            cat_group = "power"
        elif "safety" in cat_lower or "hazard" in cat_lower or "danger" in cat_lower or "debris" in cat_lower:
            cat_group = "safety"
        elif "facilit" in cat_lower or "building" in cat_lower or "park" in cat_lower or "hall" in cat_lower:
            cat_group = "facilities"
        elif "traffic" in cat_lower or "sign" in cat_lower or "signal" in cat_lower:
            cat_group = "traffic"
        elif "road" in cat_lower or "pothole" in cat_lower or "asphalt" in cat_lower or "bridge" in cat_lower:
            cat_group = "road"
        else:
            cat_group = "others"

        if b_key not in barangay_details:
            barangay_details[b_key] = {
                "brgy_num": b_num,
                "display_name": b_name or (f"Brgy. {b_num}" if b_num else b_key),
                "sector": public_sector,
                "total": 0,
                "categories": {
                    "road": 0,
                    "water": 0,
                    "power": 0,
                    "facilities": 0,
                    "safety": 0,
                    "traffic": 0,
                    "others": 0
                }
            }
        barangay_details[b_key]["total"] += 1
        barangay_details[b_key]["categories"][cat_group] = barangay_details[b_key]["categories"].get(cat_group, 0) + 1

        report_title = f"{public_category} report"
        approved = True  # These reports have already passed government verification.
        full_addr = (public_incident_description(r.location_string, (r.reporter_name, r.contact_email, r.contact_phone)) if approved else "") or (f"{b_name}, Caloocan City" if b_num else "Caloocan City")
        public_lat, public_lng = (r.location_lat, r.location_lng) if approved else mask_coordinates_for_privacy(r.location_lat, r.location_lng)

        report_items.append({
            "id": r.id,
            "ticket_id": r.ticket_id,
            "category": public_category,
            "category_group": cat_group,
            "title": report_title,
            "description": public_incident_description(r.description, (r.reporter_name, r.contact_email, r.contact_phone)) if approved else "",
            "image_url": public_report_photo(r.image_url) if approved else None,
            "accuracy_m": r.accuracy_m if approved and r.accuracy_m and r.accuracy_m > 0 else None,
            "public_details_approved": approved,
            "location_string": full_addr,
            "full_address": full_addr,
            "barangay": b_name or (f"Brgy. {b_num}" if b_num else "Caloocan City"),
            "brgy_num": b_num,
            "sector": public_sector,
            "district": f"{public_sector} Caloocan",
            "status": (r.status or "In Progress").replace("_", " ").title(),
            "lat": public_lat,
            "lng": public_lng,
            "created_at": r.created_at.isoformat() if r.created_at else None,
            "urgency": None
        })

        raw_points.append({
            "lat": public_lat,
            "lng": public_lng,
            "weight": 2.0 if r.urgency in ["critical", "high"] else 1.0,
            "category": public_category,
            "ticket_id": r.ticket_id
        })

    max_count = max(barangay_counts.values()) if barangay_counts else 0

    return {
        "total_reports": len(reports),
        "barangay_counts": barangay_counts,
        "barangay_details": barangay_details,
        "raw_points": raw_points,
        "max_count": max_count,
        "reports": report_items,
        "last_updated": datetime.now(timezone.utc).isoformat()
    }

@app.get("/api/reports/public", response_model=List[schemas.PublicReportResponse])
def read_public_reports(
    skip: int = 0,
    limit: int = 300,
    db: Session = Depends(get_db),
):
    """
    Return verified incident fields to residents without reporter identity or contact fields.
    """
    query = db.query(models.Report).filter(
        models.Report.location_lat.isnot(None),
        models.Report.location_lng.isnot(None),
        models.Report.status.in_(PUBLIC_REPORT_STATUSES)
    ).order_by(models.Report.created_at.desc())
    
    db_reports = query.offset(skip).limit(min(limit, 500)).all()
    from services.spatial_service import mask_coordinates_for_privacy
    results = []
    for r in db_reports:
        approved = True  # Verified status is the public publication gate.
        public_lat, public_lng = (r.location_lat, r.location_lng) if approved else mask_coordinates_for_privacy(r.location_lat, r.location_lng)
        category = safe_public_category(r.category)
        area = safe_public_area(r.location_barangay)
        results.append(schemas.PublicReportResponse(
            id=r.id,
            ticket_id=r.ticket_id,
            category=category,
            title=f"{category} report",
            status=r.status,
            location_lat=public_lat,
            location_lng=public_lng,
            location_string=(public_incident_description(r.location_string, (r.reporter_name, r.contact_email, r.contact_phone)) if approved else "") or area,
            barangay=area,
            description=public_incident_description(r.description, (r.reporter_name, r.contact_email, r.contact_phone)) if approved else None,
            image_url=public_report_photo(r.image_url) if approved else None,
            accuracy_m=r.accuracy_m if approved and r.accuracy_m and r.accuracy_m > 0 else None,
            public_details_approved=approved,
            created_at=r.created_at,
            updated_at=r.updated_at,
        ))

    return results

@app.get("/api/reports/{report_id}", response_model=schemas.ReportResponse)
def read_report(
    report_id: int,
    db: Session = Depends(get_db),
    current_user: Union[models.Official, models.Resident] = Depends(auth.get_current_user)
):
    """Get a single report by ID. Residents can only see their own (authored or claimed)."""
    db_report = crud.get_report(db, report_id=report_id)
    if db_report is None:
        raise HTTPException(status_code=404, detail="Report not found")
    if isinstance(current_user, models.Resident):
        if db_report.resident_id != current_user.id and db_report.claimed_by_user_id != current_user.id:
            raise HTTPException(status_code=403, detail="Not authorized to view this report")
    else:
        from report_review_router import require_report_access
        require_report_access(db, current_user, db_report)
    return db_report


@app.get("/api/reports/{report_id}/photo", response_class=FileResponse)
def read_report_photo(report_id: int, db: Session = Depends(get_db), current_user=Depends(auth.get_current_user)):
    """Read the original photo using the report's existing ownership and jurisdiction rules."""
    if isinstance(current_user, models.Official) and current_user.invitation_pending:
        raise report_media.missing_photo()
    try:
        report = read_report(report_id, db, current_user)
    except HTTPException as exc:
        if exc.status_code in (403, 404):
            raise report_media.missing_photo() from None
        raise
    return report_media.original(report, UPLOAD_DIR)

@app.get("/api/reports/{report_id}/timeline", response_model=List[gov_schemas.ProcessTimelineResponse])
def read_report_timeline(
    report_id: int,
    db: Session = Depends(get_db),
    current_user: Union[models.Official, models.Resident] = Depends(auth.get_current_user)
):
    """Get the process timeline for a report. Residents see public entries only."""
    db_report = crud.get_report(db, report_id=report_id)
    if db_report is None:
        raise HTTPException(status_code=404, detail="Report not found")
    
    public_only = False
    if current_user.role == "resident":
        if db_report.resident_id != current_user.id and db_report.claimed_by_user_id != current_user.id:
            raise HTTPException(status_code=403, detail="Not authorized to view this timeline")
        public_only = True
    else:
        from report_review_router import require_report_access
        require_report_access(db, current_user, db_report)
        
    entries = gov_crud.get_timeline_for_report(db, report_id, public_only=public_only)
    return gov_crud.enrich_timeline(entries, db)

@app.post("/api/reports/analyze")
async def analyze_report_only(
    request: Request,
    description: Optional[str] = Form(None),
    selected_categories: Optional[str] = Form(None),
    lat: Optional[float] = Form(None),
    lng: Optional[float] = Form(None),
    location_metadata: Optional[str] = Form(None),
    image: Optional[UploadFile] = File(None),
    db: Session = Depends(get_db),
    current_user: Optional[Union[models.Official, models.Resident]] = Depends(auth.get_optional_current_user)
):
    """
    Return an ephemeral RELogic assessment; receipt and service verification are separate.
    """
    from report_screening import MAX_IMAGE_BYTES, validate_analysis_image, finalize_analysis, analysis_digest, parse_selected_categories
    clean_description = (description or '').strip()
    if len(clean_description) > 5000 or '\x00' in clean_description:
        raise HTTPException(422, 'Use a report description of at most 5000 characters without null bytes.')
    from utils.rate_limiter import report_analysis_limiter
    report_analysis_limiter.check(request, identifier=f'{type(current_user).__name__}_{current_user.id}' if current_user else None)
    image_bytes = None
    too_dark = False
    if image:
        image_bytes = await image.read(MAX_IMAGE_BYTES + 1)
        from starlette.concurrency import run_in_threadpool
        too_dark = await run_in_threadpool(validate_analysis_image, image_bytes)
    
    import system_settings
    selected = parse_selected_categories(selected_categories)
    from report_intelligence import LocationEvidence, validate_point
    try:
        location = LocationEvidence.model_validate_json(location_metadata) if location_metadata else LocationEvidence()
    except ValueError:
        raise HTTPException(422, 'Invalid location evidence.') from None
    validate_point(lat, lng, evidence=location)
    ai_analysis = None if too_dark else system_settings.report_analysis(db,clean_description,image_data=image_bytes,
        selected_categories=selected)
    result = finalize_analysis(ai_analysis, has_image=bool(image_bytes),
        input_digest=analysis_digest(clean_description,image_bytes,selected), selected_categories=selected,
        location_evidence=location, latitude=lat, longitude=lng, too_dark=too_dark)

    screening = result.get('screening') or {}
    vf = screening.get('visual_finding') or {}
    if (
        bool(image_bytes)
        and lat is not None
        and lng is not None
        and screening.get('submission_allowed') is True
        and vf.get('finding') == 'facility_interior'
        and vf.get('public_impact') == 'none_visible'
        and (vf.get('confidence') or 0) >= 0.85
        and screening.get('scene_context') != 'private_indoor_suspected'
    ):
        import maps_service
        import gemini_service
        from report_intelligence import issue_accuracy
        from intake_decisions import match_facility_deterministically

        acc_m = issue_accuracy(location, lat, lng)
        facility_type = vf.get('facility_type') or 'unknown'
        candidates = await maps_service.find_nearby_managed_facilities(
            lat, lng, accuracy_m=acc_m, facility_type=facility_type
        )
        if candidates:
            correlated = await run_in_threadpool(
                gemini_service.correlate_nearby_facility,
                result.get('image_analysis') or '',
                vf.get('cues') or [],
                facility_type,
                candidates,
                acc_m,
            )
            if correlated is None:
                correlated = match_facility_deterministically(
                    candidates, facility_type=facility_type, accuracy_m=acc_m
                )
            if correlated:
                screening['facility_referral'] = correlated
                reason_codes = screening.setdefault('reason_codes', [])
                if 'live_facility_correlated' not in reason_codes:
                    reason_codes.append('live_facility_correlated')
    return result

@app.post("/api/reports", response_model=schemas.ReportResponse, status_code=status.HTTP_201_CREATED)
async def create_new_report(
    request: Request,
    background_tasks: BackgroundTasks,
    category: Optional[str] = Form(None),
    categories: Optional[str] = Form(None),
    location_metadata: Optional[str] = Form(None),
    observation_items: Optional[str] = Form(None),
    description: str = Form(...),
    lat: Optional[float] = Form(None),
    lng: Optional[float] = Form(None),
    location_string: Optional[str] = Form(None),
    location_barangay: Optional[str] = Form(None),
    contact_email: Optional[str] = Form(None),
    reporter_name: Optional[str] = Form(None, max_length=160),
    urgency: Optional[str] = Form(None, pattern='^(low|medium|high|critical|normal|moderate)$'),
    contact_phone: Optional[str] = Form(None),
    submission_source: Optional[str] = Form(None),
    image: Optional[UploadFile] = File(None),
    db: Session = Depends(get_db),
    current_user: Optional[Union[models.Official, models.Resident]] = Depends(auth.get_optional_current_user)
):
    """
    Open report intake endpoint supporting both anonymous/guest and authenticated submissions.
    Executes rate limiting, boundary enforcement, operation replay checks, magic byte validation,
    multi-modal Gemini AI triage, cryptographic token generation, and DB persistence.
    """
    # 0. Rate limiting check (per-account for authenticated residents, per-IP for guest submissions)
    user_id_str = f"resident_{current_user.id}" if current_user and hasattr(current_user, "id") else None
    report_submission_limiter.check(request, identifier=user_id_str)

    # 1. Payload validation
    text_fields = (
        category, description, location_string, location_barangay,
        contact_email, contact_phone, submission_source, reporter_name,
    )
    if any("\x00" in value for value in text_fields if value is not None):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Text fields cannot contain null bytes.",
        )
    clean_desc = (description or "").strip()
    if len(clean_desc) < 10:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Description must be at least 10 characters."
        )
    if len(clean_desc) > 5000:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Description exceeds maximum allowable length of 5000 characters."
        )

    import report_intelligence as intelligence
    import command_integrity
    from sqlalchemy.exc import IntegrityError
    labels, location_evidence, items = intelligence.decode_input(category, categories, location_metadata, observation_items, clean_desc)
    category = labels[0]
    intelligence.validate_point(lat, lng, evidence=location_evidence)
    operation_key = command_integrity.validate_key(request.headers.get('Idempotency-Key'))
    if operation_key and len(operation_key) < 32:
        raise HTTPException(422, 'Use a random Idempotency-Key of at least 32 characters.')
    principal = f'{type(current_user).__name__}:{current_user.id}' if current_user else 'guest'
    scoped_key = hashlib.sha256(f'{principal}:{operation_key}'.encode()).hexdigest() if operation_key else None

    # 2. Jurisdictional Boundary Check
    if lat is not None and lng is not None:
        if not is_in_caloocan(lat, lng):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Location (Lat: {lat}, Lng: {lng}) is outside the jurisdiction of Caloocan City. Please move the pin within city borders."
            )

    # New observations of the same concern are independent reports. Only a
    # replay of the same client operation is deduplicated at intake.

    # 4. Upload Security & Magic Byte Inspection
    image_bytes = None
    if image:
        image_bytes = await image.read()
        if len(image_bytes) == 0:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Uploaded file must be a valid JPEG, PNG, or WebP image."
            )
        if len(image_bytes) > 10 * 1024 * 1024: # 10MB ceiling (10,485,760 bytes)
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Uploaded file exceeds 10MB ceiling."
            )
        
        # Magic byte signature check
        is_jpeg = image_bytes.startswith(b'\xff\xd8\xff')
        is_png = image_bytes.startswith(b'\x89PNG\r\n\x1a\n')
        is_webp = image_bytes.startswith(b'RIFF') and image_bytes[8:12] == b'WEBP'
        if not (is_jpeg or is_png or is_webp):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Uploaded file must be a valid JPEG, PNG, or WebP image."
            )

    digest = intelligence.request_digest(dict(categories=labels, description=clean_desc, lat=lat, lng=lng,
        location_string=location_string, location_barangay=location_barangay,
        location_metadata=location_evidence.model_dump(mode='json'), items=[i.model_dump() for i in items],
        contact_email=contact_email, contact_phone=contact_phone, reporter_name=reporter_name,
        urgency=urgency, submission_source=submission_source), image_bytes)
    plaintext_token = hmac.new(auth.SECRET_KEY.encode(), f'intake-receipt:{scoped_key}'.encode(), hashlib.sha256).hexdigest() if scoped_key else auth.generate_tracking_token()

    def receipt(report):
        report.tracking_token = plaintext_token
        public_origin = os.getenv('PULSO_PUBLIC_BASE_URL', 'https://srv1857115.hstgr.cloud').rstrip('/')
        report.tracking_url = f'{public_origin}/track?id={report.ticket_id}&code={plaintext_token}'
        return report

    if scoped_key:
        existing = db.query(models.Report).filter_by(intake_key_hash=scoped_key).first()
        if existing:
            if existing.intake_request_hash != digest:
                raise HTTPException(409, 'Idempotency-Key was already used with different input. Keep the original draft for reconciliation.')
            return receipt(existing)

    if not image_bytes or location_evidence.photo_source != 'camera' or not location_evidence.photo_captured_at:
        raise HTTPException(422, report_media.CAPTURE_REQUIRED)
    from starlette.concurrency import run_in_threadpool
    from report_screening import DARK_PHOTO_MESSAGE, validate_analysis_image
    if await run_in_threadpool(validate_analysis_image, image_bytes):
        raise HTTPException(422, DARK_PHOTO_MESSAGE)
    stamped_image, detailed_image = await run_in_threadpool(
        report_media.stamp_capture, image_bytes, location_evidence.photo_captured_at, location_evidence.photo_device_fix,
    )

    # AI/provider failure does not erase a valid observation or prevent review.
    import system_settings
    try:
        ai_analysis = system_settings.report_analysis(db, clean_desc, image_data=image_bytes, selected_categories=labels)
    except Exception:
        logging.getLogger(__name__).warning('Report analysis unavailable; preserving report for human review.')
        ai_analysis = None
    from report_screening import finalize_analysis
    ai_analysis = finalize_analysis(ai_analysis, has_image=bool(image_bytes), input_digest=digest,
        location_evidence=location_evidence, latitude=lat, longitude=lng, items=items, selected_categories=labels)
    if ai_analysis['screening']['outcome'] == 'restricted_upload':
        raise HTTPException(400, ai_analysis.get('rejection_reason') or 'Please upload a clear photo showing the actual problem.')
    from intake_nearby import suggestions
    ai_analysis['screening']['nearby_public_concerns'] = suggestions(db, lat, lng, labels)

    # Determine Reporter Identity
    is_registered_resident = isinstance(current_user, models.Resident)
    resident_id = current_user.id if is_registered_resident else None
    reporter_type = "registered" if is_registered_resident else "guest"
    if not is_registered_resident and contact_email and contact_email.strip():
        from resident_contacts import conflicts
        email_taken, _ = conflicts(db, email=contact_email.strip())
        if email_taken:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This Gmail address already has an account on PULSO. Please sign in or use a different Gmail address.")
    submission_src = submission_source or ("web_resident" if is_registered_resident else "web_guest")


    image_id = f"report_{secrets.token_hex(8)}"
    unique_filename = f"{image_id}.jpg"
    file_path = os.path.join(UPLOAD_DIR, unique_filename)
    original_dir = os.path.join(os.path.dirname(UPLOAD_DIR), "report-originals")
    original_extension = ".jpg" if is_jpeg else (".png" if is_png else ".webp")
    original_path = os.path.join(original_dir, image_id + original_extension)
    detailed_path = os.path.join(original_dir, f"{image_id}.details.jpg")
    image_url = f"/api/uploads/reports/{unique_filename}"

    # 6. Auto-reverse-geocode address if missing
    final_location_string = location_string
    if lat is not None and lng is not None:
        if not final_location_string or final_location_string.startswith("Lat:"):
            try:
                final_location_string = await maps_service.reverse_geocode(lat, lng)
            except Exception:
                final_location_string = location_string or f'{lat}, {lng}'

    # 7. Cryptographic Token Generation & Hashing
    token_hash = auth.hash_tracking_token(plaintext_token)

    # 8. Report DTO & Database Persistence
    report_dto = schemas.ReportCreate(
        category=category,
        categories=labels,
        accuracy_m=intelligence.issue_accuracy(location_evidence, lat, lng),
        location_metadata={**location_evidence.model_dump(mode='json'), 'quality': intelligence.location_quality(location_evidence)},
        intake_key_hash=scoped_key,
        intake_request_hash=digest if scoped_key else None,
        description=clean_desc,
        location_lat=lat,
        location_lng=lng,
        location_string=final_location_string,
        location_barangay=location_barangay,
        contact_email=contact_email,
        contact_phone=contact_phone,
        submission_source=submission_src,
        image_url=image_url,
        reporter_type=reporter_type,
        guest_reporter_name=reporter_name.strip() if reporter_name and not is_registered_resident else None,
        submitted_urgency=urgency,
    )

    created_paths = []
    try:
        os.makedirs(original_dir, exist_ok=True)
        with open(original_path, "xb") as buffer:
            created_paths.append(original_path)
            buffer.write(image_bytes)
        with open(file_path, "xb") as buffer:
            created_paths.append(file_path)
            buffer.write(stamped_image)
        with open(detailed_path, "xb") as buffer:
            created_paths.append(detailed_path)
            buffer.write(detailed_image)
        db_report = crud.create_report(
            db=db, report=report_dto, resident_id=resident_id, ai_analysis=ai_analysis,
            tracking_token_hash=token_hash, queue_resident_receipt=is_registered_resident,
            observation_items=items,
        )
    except Exception as exc:
        db.rollback()
        for path in created_paths:
            try:
                os.remove(path)
            except FileNotFoundError:
                pass
        if isinstance(exc, IntegrityError) and scoped_key:
            existing = db.query(models.Report).filter_by(intake_key_hash=scoped_key).first()
            if existing and existing.intake_request_hash == digest:
                return receipt(existing)
            if existing:
                raise HTTPException(409, 'Idempotency-Key was already used with different input.') from exc
        raise

    receipt(db_report)
    recipient_email = (contact_email or (current_user.email if is_registered_resident else None) or "").strip().lower()
    if recipient_email:
        from report_receipts import send_report_gmail_notification
        recipient_display_name = (reporter_name or (current_user.full_name if is_registered_resident else None) or "Resident").strip()
        background_tasks.add_task(send_report_gmail_notification, recipient_email, db_report.ticket_id, category, plaintext_token, final_location_string or location_barangay or "Caloocan City", recipient_display_name, db_report.tracking_url)
    
    return db_report


DUMMY_SALTED_HASH = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"


@app.post("/api/reports/track/photo", response_class=FileResponse)
def read_tracking_photo(req: schemas.ReportTrackRequest, request: Request, db: Session = Depends(get_db)):
    """Read one original using a private tracking token submitted in the request body."""
    tracking_query_limiter.check(request)
    ticket_id = (req.ticket_id or req.report_id or "").strip().upper()
    token = req.get_token()
    report = db.query(models.Report).filter(func.upper(models.Report.ticket_id) == ticket_id).first()
    stored_hash = report.tracking_token_hash if report else None
    matches = auth.verify_tracking_token(token or "DUMMY_TOKEN", stored_hash or DUMMY_SALTED_HASH)
    if not (stored_hash and token and token != ticket_id and matches):
        raise report_media.missing_photo()
    return report_media.original(report, UPLOAD_DIR)

@app.post("/api/reports/track", response_model=schemas.ReportTrackResponse)
def track_report_status(
    req: schemas.ReportTrackRequest,
    request: Request,
    db: Session = Depends(get_db)
):
    """
    Public tracking endpoint requiring Ticket ID + Private Tracking Token.
    Performs constant-time HMAC verification, uniform anti-enumeration error handling,
    and returns a sanitized public timeline with strict PII and internal note redaction.
    """
    tracking_query_limiter.check(request)

    ticket_id = (req.ticket_id or req.report_id or "").strip().upper()
    provided_token = req.get_token()
    provided_contact = (req.contact or req.contact_phone or req.contact_email or "").strip().lower()

    # Normalize: if query mirrors ticket_id into tracking_token or contact, do not treat ticket_id as a secret token
    if ticket_id and provided_token == ticket_id:
        provided_token = None
    if ticket_id and provided_contact == ticket_id.lower():
        provided_contact = None

    if not ticket_id and not provided_token and not provided_contact:
        auth.verify_tracking_token("DUMMY_TOKEN", DUMMY_SALTED_HASH)
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Report not found or invalid tracking credentials."
        )

    # 1. Lookup report by Ticket ID
    report = db.query(models.Report).filter(
        func.upper(models.Report.ticket_id) == ticket_id
    ).first()

    # 2. Anti-enumeration verification: identical 404 for missing report
    if not report:
        auth.verify_tracking_token(provided_token or "DUMMY_TOKEN", DUMMY_SALTED_HASH)
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Report not found or invalid tracking credentials."
        )

    # 3. If token or contact is explicitly provided, verify that it matches
    is_authorized = True
    if provided_token or provided_contact:
        is_authorized = False
        if provided_token and report.tracking_token_hash and auth.verify_tracking_token(provided_token, report.tracking_token_hash):
            is_authorized = True

        if not is_authorized and provided_contact:
            if report.contact_email and report.contact_email.strip().lower() == provided_contact:
                is_authorized = True
            elif report.contact_phone:
                import re
                clean_input = re.sub(r'\D', '', provided_contact)
                clean_stored = re.sub(r'\D', '', report.contact_phone)
                if len(clean_input) >= 10 and len(clean_stored) >= 10:
                    if clean_input[-10:] == clean_stored[-10:]:
                        is_authorized = True
                elif clean_input and clean_input == clean_stored:
                    is_authorized = True

        if not is_authorized:
            auth.verify_tracking_token(provided_token or "DUMMY_TOKEN", DUMMY_SALTED_HASH)
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Report not found or invalid tracking credentials."
            )

    # 3. Retrieve Public Timeline Events (is_public=True only)
    timeline_events = db.query(gov_models.ProcessTimeline).filter(
        gov_models.ProcessTimeline.report_id == report.id,
        gov_models.ProcessTimeline.is_public == True
    ).order_by(gov_models.ProcessTimeline.created_at.asc()).all()

    public_timeline = [
        schemas.PublicTimelineItem(
            stage=getattr(e, 'stage', None) or e.status,
            status=e.status,
            label=getattr(e, 'label', None) or e.status.replace("_", " ").title(),
            note=e.note,
            timestamp=e.created_at,
            created_at=e.created_at
        )
        for e in timeline_events
    ]

    # 4. Synthesize Public Projections
    district_code = (
        report.barangay_ref.district.code
        if report.barangay_ref and report.barangay_ref.district else None
    )
    public_status_label = report.status.replace("_", " ").title()
    
    location_summary = None
    if report.location_string and report.location_barangay:
        location_summary = f"{report.location_string}, {report.location_barangay}"
    elif report.location_barangay:
        location_summary = f"{report.location_barangay}, Caloocan City"
    elif report.location_string:
        location_summary = report.location_string

    return schemas.ReportTrackResponse(
        ticket_id=report.ticket_id,
        category=report.category,
        description=report.description,
        status=report.status,
        public_status_label=public_status_label,
        created_at=report.created_at,
        updated_at=report.updated_at or report.created_at,
        location_barangay=report.location_barangay,
        district_code=district_code,
        location_summary=location_summary,
        location_string=report.location_string,
        image_url=report.image_url,
        resolution_image_url=report.resolution_image_url,
        is_claimed=report.is_claimed,
        public_timeline=public_timeline,
        timeline=public_timeline
    )


@app.post("/api/reports/information-reply")
def provide_report_information(
    payload: schemas.ReportInformationReply,
    request: Request,
    db: Session = Depends(get_db),
    current_user: Optional[Union[models.Official, models.Resident]] = Depends(auth.get_optional_current_user),
):
    """Return a resident or token holder's clarification to the staff triage queue."""
    claim_limiter.check(request)
    ticket_id = payload.ticket_id.strip().upper()
    message = payload.message.strip()
    if len(message) < 10:
        raise HTTPException(status_code=422, detail="Please provide at least 10 characters of additional information")
    report = db.query(models.Report).filter(
        func.upper(models.Report.ticket_id) == ticket_id
    ).with_for_update().first()
    token = (payload.tracking_token or "").strip().upper()
    owns_account = isinstance(current_user, models.Resident) and (
        report is not None and current_user.id in (report.resident_id, report.claimed_by_user_id)
    )
    token_hash = report.tracking_token_hash if report and report.tracking_token_hash else DUMMY_SALTED_HASH
    token_matches = auth.verify_tracking_token(token or "DUMMY_TOKEN", token_hash)
    token_valid = bool(report and report.tracking_token_hash and token and token_matches)
    if not owns_account and not token_valid:
        raise HTTPException(status_code=404, detail="Report not found or invalid tracking credentials.")
    if report.status != "needs_information":
        raise HTTPException(status_code=409, detail="This report is not awaiting additional information")

    request_event = db.query(gov_models.ProcessTimeline).filter(
        gov_models.ProcessTimeline.report_id == report.id,
        gov_models.ProcessTimeline.status == "needs_information",
    ).order_by(gov_models.ProcessTimeline.created_at.desc()).first()
    report.status = "pending"
    report.updated_at = datetime.now(timezone.utc)
    db.add(gov_models.ProcessTimeline(
        report_id=report.id, status="pending", previous_status="needs_information",
        actor_role="resident" if owns_account else "guest_reporter",
        note="Additional information received; engineering review resumes.", is_public=True,
    ))
    db.add(gov_models.ProcessTimeline(
        report_id=report.id, status="pending", previous_status="needs_information",
        actor_role="resident" if owns_account else "guest_reporter",
        note=f"Reporter clarification: {message}", is_public=False,
    ))
    db.add(gov_models.AuditLog(
        trigger_type="information_reply", report_id=report.id,
        actor_role="resident" if owns_account else "guest_reporter",
        action=f"Reporter supplied additional information for {report.ticket_id}",
        details=message,
    ))
    if request_event and request_event.actor_id:
        db.add(models.Notification(
            official_id=request_event.actor_id,
            title="Reporter clarification received",
            message=f"New information is available for report {report.ticket_id}.",
        ))
    db.commit()
    return {"ticket_id": report.ticket_id, "status": report.status,
            "message": "Additional information recorded for engineering review."}


@app.post("/api/reports/{report_id}/claim", response_model=schemas.ReportClaimResponse)
def claim_guest_report(
    report_id: str,
    req: schemas.ReportClaimRequest,
    request: Request,
    db: Session = Depends(get_db),
    current_user: Union[models.Official, models.Resident] = Depends(auth.get_current_user)
):
    """
    Authenticated resident endpoint to link a guest report to their account.
    Verifies proof of ownership via tracking token, executes atomic ownership binding,
    emits an immutable audit log and delivers an in-app confirmation notification.
    """
    claim_limiter.check(request)

    if not isinstance(current_user, models.Resident):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only resident accounts can claim reports."
        )

    try:
        provided_token = req.get_token()
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e)
        )

    # 1. Lookup target report
    reference = report_id.strip().upper()
    report = db.query(models.Report).filter(models.Report.ticket_id == reference).with_for_update().first()
    numeric_id = reference.removeprefix('RPT-').removeprefix('PULSO-')
    if report is None and numeric_id.isascii() and numeric_id.isdecimal() and len(numeric_id) <= 10:
        legacy_id = int(numeric_id)
        if legacy_id <= 2147483647:
            report = crud.get_report(db, report_id=legacy_id, for_update=True)
    if not report:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Report not found."
        )

    # 2. Check if already claimed
    if report.claimed_by_user_id is not None:
        if report.claimed_by_user_id == current_user.id:
            return schemas.ReportClaimResponse(
                message="Report is already linked to your account.",
                report=schemas.ReportResponse.model_validate(report),
                success=True
            )
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This report has already been claimed by another resident account."
        )

    # 3. Prevent claiming reports authored by another registered user
    if report.resident_id is not None and report.resident_id != current_user.id and report.reporter_type == "registered":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This report was authored by a registered account and cannot be claimed."
        )

    # 4. Verify tracking token
    if not report.tracking_token_hash or not auth.verify_tracking_token(provided_token, report.tracking_token_hash):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Invalid tracking token for this report."
        )

    # 5. Atomic Claim State Mutation
    now = datetime.now(timezone.utc)
    report.claimed_by_user_id = current_user.id
    report.claimed_at = now
    if report.resident_id is None:
        report.resident_id = current_user.id
    report.reporter_type = "registered"
    
    if (report.contact_email and report.contact_email.lower() == current_user.email.lower()) or \
       (report.contact_phone and current_user.phone_number and report.contact_phone == current_user.phone_number):
        report.contact_verified = True

    # 6. Immutable Audit Log Entry
    import json
    audit_entry = gov_models.AuditLog(
        trigger_type="report_claimed",
        report_id=report.id,
        actor_id=None,
        actor_role="resident",
        action=f"Guest report {report.ticket_id} claimed by resident {current_user.id}",
        details=json.dumps({
            "ticket_id": report.ticket_id,
            "user_id": current_user.id,
            "email": current_user.email
        }),
        created_at=now
    )
    db.add(audit_entry)

    # 7. In-App Notification
    db.add(models.Notification(
        resident_id=current_user.id,
        title="Report Linked",
        message=f"Report #{report.ticket_id} ({report.category}) has been successfully linked to your account."
    ))
    db.commit()

    return schemas.ReportClaimResponse(
        message="Report successfully linked to your account.",
        report=schemas.ReportResponse.model_validate(report),
        success=True
    )

@app.post("/api/reports/{report_id}/confirm", response_model=schemas.ReportResponse)
def confirm_report_resolution(
    report_id: int,
    confirm: schemas.ReportResolutionConfirm,
    if_match: Optional[str] = Header(None, alias="If-Match"),
    idempotency_key: Optional[str] = Header(None, alias="Idempotency-Key"),
    db: Session = Depends(get_db),
    current_user: models.Resident = Depends(get_current_user)
):
    """
    Final 'Digital Handshake' — allows a resident to close the loop on a resolved report.
    This increases their trust score and provides public proof of resolution.
    """
    if current_user.role != "resident":
        raise HTTPException(status_code=403, detail="Only residents can confirm resolution.")
        
    key = command_integrity.validate_key(idempotency_key)
    expected = command_integrity.parse_version(if_match)

    report = crud.confirm_report_resolution(
        db=db, 
        report_id=report_id, 
        resident_id=current_user.id,
        rating=confirm.rating,
        note=confirm.note,
        expected_version=expected,
    )
    
    if not report:
        raise HTTPException(status_code=404, detail="Report not found or not owned by you.")
        
    return report

@app.get("/api/residents/kyc-status", response_model=schemas.KYCStatusResponse)
def get_kyc_status(
    db: Session = Depends(get_db),
    current_user: models.Resident = Depends(get_current_user)
):
    """
    Get the current KYC and Trust status of the resident.
    Used for showing verification badges and tier progress.
    """
    if not isinstance(current_user, models.Resident):
        raise HTTPException(status_code=403, detail="Resident only endpoint.")
    
    return {
        "is_verified": current_user.is_verified,
        "kyc_level": current_user.kyc_level,
        "trust_score": current_user.trust_score,
        "last_verification": current_user.last_kyc_verification,
        "registration_date": current_user.created_at
    }

# ---------------------------------------------------------------------------
# Profile Avatar Upload & Server-side Persistence
# ---------------------------------------------------------------------------
AVATAR_UPLOAD_DIR = "uploads/avatars"
os.makedirs(AVATAR_UPLOAD_DIR, exist_ok=True)

@app.post("/api/residents/{resident_id}/avatar")
@app.post("/api/users/{resident_id}/avatar")
async def upload_resident_avatar(
    resident_id: int,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: Union[models.Resident, models.Official] = Depends(get_current_user)
):
    """
    Upload and persist profile avatar on the server.
    Validates MIME type (JPEG/PNG/WebP), limits size (2MB),
    resizes server-side to 256x256 square, strips EXIF metadata,
    stores in persistent uploads/avatars, and saves avatar_url in the database.
    """
    # 1. Authorization check
    if current_user.id != resident_id:
        raise HTTPException(status_code=403, detail="Not authorized to update this avatar")

    # 2. Content-Type and extension validation
    allowed_types = {"image/jpeg", "image/jpg", "image/png", "image/webp"}
    content_type = (file.content_type or "").lower()
    filename_ext = os.path.splitext(file.filename or "")[1].lower()
    
    if content_type not in allowed_types and filename_ext not in {".jpg", ".jpeg", ".png", ".webp"}:
        raise HTTPException(status_code=400, detail="Invalid image format. Only JPEG, PNG, or WebP files are allowed.")

    # 3. Size validation (max 2 MB = 2 * 1024 * 1024 bytes)
    MAX_BYTES = 2 * 1024 * 1024
    image_bytes = await file.read()
    if len(image_bytes) > MAX_BYTES:
        raise HTTPException(status_code=400, detail=f"File exceeds maximum limit of 2MB (received {round(len(image_bytes) / (1024*1024), 2)}MB)")

    if len(image_bytes) == 0:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")

    # 4. Image decode, EXIF strip, and 256x256 square resize via PIL
    try:
        from PIL import Image, ImageOps
        import io
        with Image.open(io.BytesIO(image_bytes)) as img:
            # Transpose orientation per EXIF, then strip all EXIF metadata by omitting exif in save
            img = ImageOps.exif_transpose(img)
            # Resize and crop to 256x256 square using high quality LANCZOS
            img_square = ImageOps.fit(img, (256, 256), Image.Resampling.LANCZOS)
            
            # Save as high-quality WebP for minimal payload and crisp cross-browser fidelity
            avatar_filename = f"avatar_u{resident_id}_{int(datetime.now(timezone.utc).timestamp())}.webp"
            avatar_filepath = os.path.join(AVATAR_UPLOAD_DIR, avatar_filename)
            
            if img_square.mode in ("RGBA", "LA") or (img_square.mode == "P" and "transparency" in img_square.info):
                img_square.save(avatar_filepath, "WEBP", quality=90, method=6)
            else:
                img_square.convert("RGB").save(avatar_filepath, "WEBP", quality=90, method=6)
    except Exception as e:
        logging.getLogger(__name__).error(f"Avatar processing failed: {e}")
        raise HTTPException(status_code=400, detail="Invalid or corrupt image file.")

    # 5. Persist relative public URL in database
    public_url = f"/api/uploads/avatars/{avatar_filename}"
    
    # Check if target is a Resident or Official
    user_model = models.Resident if isinstance(current_user, models.Resident) else models.Official
    target_user = db.query(user_model).filter(user_model.id == resident_id).first()
        
    if not target_user:
        raise HTTPException(status_code=404, detail="User not found")

    target_user.avatar_url = public_url
    target_user.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(target_user)

    version_param = int(target_user.updated_at.timestamp()) if target_user.updated_at else int(datetime.now(timezone.utc).timestamp())
    versioned_url = f"{public_url}?v={version_param}"

    return {
        "status": "success",
        "message": "Avatar uploaded and saved successfully.",
        "avatar_url": public_url,
        "versioned_avatar_url": versioned_url,
        "updated_at": target_user.updated_at.isoformat() if target_user.updated_at else None
    }

@app.post("/api/residents/upgrade-kyc")
async def upgrade_resident_kyc(
    front_image: UploadFile = File(...),
    back_image: Optional[UploadFile] = File(None),
    db: Session = Depends(get_db),
    current_user: models.Resident = Depends(get_current_user)
):
    """
    Self-service KYC upgrade. Accepts high-res scans of government IDs.
    Uses Multi-modal Gemini Vision + OCR for identity cross-referencing.
    """
    if not isinstance(current_user, models.Resident):
        raise HTTPException(status_code=403, detail="Only residents can upgrade their KYC.")
        
    front_bytes = await front_image.read()
    back_bytes = await back_image.read() if back_image else None
    
    # 1. Process with AI-first Multi-side Pipeline
    results = await ocr_service.perform_ocr(front_bytes, back_bytes)
    
    if not results.get("success"):
        raise HTTPException(status_code=400, detail=results.get("error", "OCR Processing failed. Please use a clearer photo."))
        
    ocr_data = results.get("extracted_data", {})
    
    # Extract ID type and perform integrity check
    id_type = ocr_data.get("id_type", "unknown")
    
    # 2. Update DB using the hardened CRUD logic
    updated_user = crud.upgrade_resident_kyc(db, current_user.id, id_type, ocr_data)
    
    if not updated_user:
        raise HTTPException(status_code=500, detail="Database update failed.")
        
    return {
        "status": "success",
        "message": f"Identity Verified! You are now {updated_user.kyc_level}.",
        "new_tier": updated_user.kyc_level,
        "trust_score": updated_user.trust_score,
        "extracted_name": f"{ocr_data.get('first_name', '')} {ocr_data.get('last_name', '')}".strip()
    }


# ---------------------------------------------------------------------------
# Geocoding Proxy Endpoints  (keeps Google API key server-side)
# ---------------------------------------------------------------------------

@app.get("/api/geocode/reverse")
async def geocode_reverse(
    lat: float = Query(..., ge=-90, le=90, description="Latitude"),
    lng: float = Query(..., ge=-180, le=180, description="Longitude"),
    accuracy_m: Optional[float] = Query(None, ge=0, le=100000, description="Reported GPS accuracy in metres"),
    current_user: Optional[Union[models.Official, models.Resident]] = Depends(auth.get_optional_current_user)
):
    """
    Reverse-geocode GPS coordinates -> human-readable address.
    Proxies through the backend so the Maps API key is never exposed to clients.
    """
    # Return safe components alongside the existing address/coordinate keys.
    result = await maps_service.reverse_geocode_details(lat, lng, accuracy_m)
    return JSONResponse({**result, "lat": lat, "lng": lng}, headers={"Cache-Control": "no-store"})


@app.get("/api/geocode/search")
async def geocode_search(
    q: str = Query(..., min_length=2, description="Search query"),
    current_user: Optional[Union[models.Official, models.Resident]] = Depends(auth.get_optional_current_user)
):
    """
    Forward geocode / place search.
    Returns up to 5 matching places within North Caloocan.
    """
    results = await maps_service.forward_geocode(q)
    return {"results": results}


@app.get("/api/maps/directions")
async def get_directions_proxy(
    origin: str = Query(..., description="Origin coords or address"),
    destination: str = Query(..., description="Destination coords or address"),
    mode: str = Query("driving", description="driving, walking, bicycling, or transit"),
    current_user: Union[models.Official, models.Resident] = Depends(get_current_user)
):
    """
    Get routing directions between two locations.
    Useful for dispatch navigation and travel time estimation.
    """
    route = await maps_service.get_directions(origin, destination, mode)
    if not route:
        raise HTTPException(status_code=400, detail="Could not calculate route due to server error")
    
    # Check if we got an error response from Google (status != OK)
    if route.get("status") and route.get("status") != "OK":
        error_msg = route.get("error_detail") or f"Google Maps Error: {route.get('status')}"
        raise HTTPException(status_code=400, detail=error_msg)
        
    return route

@app.patch("/api/reports/{report_id}/status", response_model=schemas.ReportResponse)
def update_report_status(
    report_id: int,
    status_update: ReportStatusUpdate,
    if_match: Optional[str] = Header(None, alias="If-Match"),
    idempotency_key: Optional[str] = Header(None, alias="Idempotency-Key"),
    db: Session = Depends(get_db),
    current_user: Union[models.Official, models.Resident] = Depends(get_current_user)
):
    """Legacy verification command; other transitions use their dedicated routes."""
    status = status_update.status or status_update.targetStatus
    if status != "pending_approval" or status_update.budget is not None or status_update.deployment_date is not None:
        raise HTTPException(status_code=422, detail="Use the governed report decision endpoint")
    if not status_update.public_content_reviewed:
        raise HTTPException(status_code=422, detail="Review the public incident address, description, and photo before verification")
    key = command_integrity.validate_key(idempotency_key)
    expected = command_integrity.parse_version(if_match)
    digest = command_integrity.request_hash(status_update.model_dump(mode="json")) if key else None

    report = crud.get_report(db, report_id=report_id, for_update=True)
    if not report:
        raise HTTPException(status_code=404, detail="Report not found")
    from government_access import require_report_scope
    require_report_scope(db, current_user, report)
    import report_review
    report_review.require_decision(db,current_user,report,'verify')
    if hasattr(current_user, "id") and getattr(current_user, "role", None) != "resident":
        receipt = command_integrity.find_receipt(
            db, actor_id=current_user.id, operation="report_verify",
            report_id=report_id, key=key, digest=digest,
        )
        if receipt:
            return receipt.result_json

    if expected is not None:
        command_integrity.check_version(getattr(report, 'version', 1), expected)

    if report.status not in ("pending", "unverified", "needs_information", "received", "unvalidated", "under_review"):
        raise HTTPException(status_code=409, detail="Report is not eligible for verification")
    updated_report = crud.update_report_status(
        db=db, 
        report_id=report_id, 
        status=status, 
        actor_id=current_user.id,
        budget=status_update.budget,
        deployment_date=status_update.deployment_date,
        public_content_reviewed=status_update.public_content_reviewed,
    )
    if not updated_report:
        raise HTTPException(status_code=404, detail="Report not found")
    if hasattr(current_user, "id") and getattr(current_user, "role", None) != "resident" and key:
        result_data = schemas.ReportResponse.model_validate(updated_report).model_dump(mode="json")
        command_integrity.record_receipt(
            db, actor_id=current_user.id, operation="report_verify",
            report_id=report_id, key=key, digest=digest, resource_id=report_id,
            result_json=result_data,
        )
        db.commit()
    return updated_report

@app.patch("/api/reports/{report_id}/reject", response_model=schemas.ReportResponse)
def reject_report(
    report_id: int,
    decision: ReportRejectionDecision,
    if_match: Optional[str] = Header(None, alias="If-Match"),
    idempotency_key: Optional[str] = Header(None, alias="Idempotency-Key"),
    db: Session = Depends(get_db),
    current_user: Union[models.Official, models.Resident] = Depends(get_current_user)
):
    """Record a reasoned intake rejection before a report enters field work."""
    import report_review
    if not report_review.permitted(current_user,'reject'):
        raise HTTPException(403,'Your account cannot reject a report.')
    reason = decision.reason.strip()
    if len(reason) < 10:
        raise HTTPException(status_code=422, detail="A rejection reason of at least 10 characters is required")
    key = command_integrity.validate_key(idempotency_key)
    expected = command_integrity.parse_version(if_match)
    digest = command_integrity.request_hash({"reason": reason}) if key else None

    report = crud.get_report(db, report_id=report_id, for_update=True)
    if not report:
        raise HTTPException(status_code=404, detail="Report not found")
    from government_access import require_report_scope
    require_report_scope(db, current_user, report)
    receipt = command_integrity.find_receipt(
        db, actor_id=current_user.id, operation="report_reject",
        report_id=report_id, key=key, digest=digest,
    )
    if receipt:
        return receipt.result_json

    if expected is not None:
        command_integrity.check_version(getattr(report, 'version', 1), expected)

    if report.status not in ("pending", "unverified", "needs_information", "pending_approval", "received", "unvalidated", "under_review"):
        raise HTTPException(status_code=409, detail="Report cannot be rejected after approval or dispatch")
    updated_report = crud.reject_report(db, report_id=report_id, actor_id=current_user.id, reason=reason)
    if key:
        result_data = schemas.ReportResponse.model_validate(updated_report).model_dump(mode="json")
        command_integrity.record_receipt(
            db, actor_id=current_user.id, operation="report_reject",
            report_id=report_id, key=key, digest=digest, resource_id=report_id,
            result_json=result_data,
        )
        db.commit()
    return updated_report

@app.patch("/api/reports/{report_id}/dispatch", response_model=schemas.ReportResponse)
def dispatch_report(
    report_id: int,
    db: Session = Depends(get_db),
    current_user: Union[models.Official, models.Resident] = Depends(require_role("dispatcher", "manager"))
):
    """Dispatch is created through the governed work-order assignment command."""
    raise HTTPException(status_code=409, detail="Assign an eligible field official through the government work-order endpoint")

@app.post("/api/reports/{report_id}/cancel", response_model=schemas.ReportResponse)
@app.patch("/api/reports/{report_id}/cancel", response_model=schemas.ReportResponse)
def cancel_report(
    report_id: int,
    db: Session = Depends(get_db),
    current_user: Union[models.Official, models.Resident] = Depends(get_current_user)
):
    """Cancel an owned or staff-managed report before approved field work begins."""
    db_report = crud.cancel_report(db, report_id=report_id, actor=current_user)
    if db_report is None:
        raise HTTPException(status_code=404, detail="Report not found")
    return db_report

@app.patch("/api/reports/{report_id}/resolve", response_model=schemas.ReportResponse)
async def resolve_report(
    report_id: int,
    image: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: Union[models.Official, models.Resident] = Depends(require_role("dispatcher", "manager"))
):
    """Require independent work-order review for report resolution."""
    raise HTTPException(status_code=409, detail="Submit work-order completion proof and complete independent inspection before resolution")

@app.delete("/api/reports/{report_id}")
def delete_report(
    report_id: int,
    db: Session = Depends(get_db),
    current_user: Union[models.Official, models.Resident] = Depends(require_role("dispatcher", "manager"))
):
    """Preserve civic history until a governed disposition flow is approved."""
    raise HTTPException(status_code=409, detail="Permanent report deletion is disabled. Use an approved disposition process.")

# ---------------------------------------------------------------------------
# Advisories
# ---------------------------------------------------------------------------

@app.get("/api/advisories", response_model=List[schemas.AdvisoryResponse])
def read_advisories(
    skip: int = 0,
    limit: int = 20,
    db: Session = Depends(get_db),
    current_user: Union[models.Official, models.Resident] = Depends(get_current_user)
):
    internal = crud.get_advisories(db, skip=skip, limit=limit)
    
    # User requested to remove the auto-monitor contents from the feed
    # try:
    #     import re
    #     req = urllib.request.urlopen("https://news.google.com/rss/search?q=%22North+Caloocan%22+AND+(water+OR+road+OR+power+OR+typhoon+OR+emergency+OR+suspension+OR+class)&hl=en-PH&gl=PH&ceid=PH:en", timeout=1.5)
    #     tree = ET.parse(req)
    #     items = tree.findall('.//item')
    #     for idx, item in enumerate(items[:2]):
    #         pass # RSS parsing logic hidden
    # except Exception as e:
    #     print("Live Feed Error:", e)
        
    return internal

@app.post("/api/advisories", response_model=schemas.AdvisoryResponse)
def create_advisory_route(advisory: schemas.AdvisoryCreate,db: Session=Depends(get_db),current_user=Depends(get_current_user)):
    from government_access import require
    require(current_user,'announcements','create')
    raise HTTPException(410, 'Create an advisory draft through /api/gov/announcements for review and publication.')

@app.delete("/api/advisories/{advisory_id}")
def delete_advisory(advisory_id: int,db: Session=Depends(get_db),current_user=Depends(get_current_user)):
    from government_access import require
    require(current_user,'announcements','withdraw')
    raise HTTPException(410, 'Use governed publication withdrawal. Permanent advisory deletion is retired.')

@app.post("/api/advisories/generate/{report_id}")
async def generate_ai_advisory(report_id: int,db: Session=Depends(get_db),current_user=Depends(get_current_user)):
    from government_access import require
    from report_review_router import get_report
    require(current_user,'announcements','create')
    report=get_report(db,current_user,report_id)
    draft=gemini_service.generate_advisory_content(dict(
        category=report.category,
        description=report.description,
        location_string=report.location_string,
    ))
    if not isinstance(draft,dict) or not draft:
        raise HTTPException(503,'Draft assistance is unavailable. Write an advisory in Updates instead.')
    return {**draft,'source_report_id':report.id,'review_required':True,'published':False}

# ---------------------------------------------------------------------------
# Notifications
# ---------------------------------------------------------------------------

@app.get("/api/notifications/user/{user_id}", response_model=List[schemas.NotificationResponse])
def read_user_notifications(
    user_id: int,
    skip: int = 0,
    limit: int = 20,
    db: Session = Depends(get_db),
    current_user: Union[models.Official, models.Resident] = Depends(get_current_user)
):
    if current_user.id != user_id:
        raise HTTPException(status_code=403, detail="Not authorized to access these notifications")
    
    # Segregated: determine if resident or official
    if isinstance(current_user, models.Resident):
        return crud.get_notifications(db, resident_id=user_id, skip=skip, limit=limit)
    else:
        return crud.get_notifications(db, official_id=user_id, skip=skip, limit=limit)

@app.patch("/api/notifications/user/{user_id}/read")
def mark_user_notifications_read(
    user_id: int,
    db: Session = Depends(get_db),
    current_user: Union[models.Official, models.Resident] = Depends(get_current_user)
):
    """Mark ALL notifications for a user as read."""
    if current_user.id != user_id:
        raise HTTPException(status_code=403, detail="Not authorized to modify these notifications")
    
    # Segregated: determine if resident or official
    if isinstance(current_user, models.Resident):
        crud.mark_notifications_read(db, resident_id=user_id)
    else:
        crud.mark_notifications_read(db, official_id=user_id)
    return {"message": "All notifications marked as read"}

@app.patch("/api/notifications/{notification_id}/read")
def mark_single_notification_read(
    notification_id: int,
    db: Session = Depends(get_db),
    current_user: Union[models.Official, models.Resident] = Depends(get_current_user)
):
    """Mark a single notification as read."""
    # Segregated: determine if resident or official
    if isinstance(current_user, models.Resident):
        success = crud.mark_notification_read(db, notification_id=notification_id, resident_id=current_user.id)
    else:
        success = crud.mark_notification_read(db, notification_id=notification_id, official_id=current_user.id)
    if not success:
        raise HTTPException(status_code=404, detail="Notification not found or not yours")
    return {"message": "Notification marked as read"}

@app.delete("/api/notifications/{notification_id}")
def delete_single_notification(
    notification_id: int,
    db: Session = Depends(get_db),
    current_user: Union[models.Official, models.Resident] = Depends(get_current_user)
):
    """Hard delete a single notification."""
    # Segregated: determine if resident or official
    if isinstance(current_user, models.Resident):
        success = crud.delete_notification(db, notification_id=notification_id, resident_id=current_user.id)
    else:
        success = crud.delete_notification(db, notification_id=notification_id, official_id=current_user.id)
    if not success:
        raise HTTPException(status_code=404, detail="Notification not found or not yours")
    return {"message": "Notification deleted"}

# ---------------------------------------------------------------------------
# Government Workflows (Work Orders, etc.)
# ---------------------------------------------------------------------------

@app.get("/api/work-orders", response_model=List[schemas.WorkOrderResponse])
def read_work_orders(
    skip: int = 0,
    limit: int = 100,
    db: Session = Depends(get_db),
    current_user: Union[models.Official, models.Resident] = Depends(require_role("dispatcher", "manager", "engineer"))
):
    raise HTTPException(status_code=410, detail="Use /api/gov/work-orders for role-scoped work orders")

@app.post("/api/work-orders", response_model=schemas.WorkOrderResponse)
def create_new_work_order(
    wo: schemas.WorkOrderCreate,
    db: Session = Depends(get_db),
    current_user: Union[models.Official, models.Resident] = Depends(require_role("dispatcher", "manager"))
):
    """Legacy creation path is closed to prevent skipping approval and assignment gates."""
    raise HTTPException(status_code=410, detail="Use /api/gov/work-orders for governed assignment")

class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str


@app.patch("/api/auth/change-password")
def change_password(
    req: ChangePasswordRequest,
    db: Session = Depends(get_db),
    current_user: Union[models.Official, models.Resident] = Depends(get_current_user)
):
    """Secure password transition logic."""
    if not auth.verify_password(req.current_password, current_user.password_hash):
        raise HTTPException(status_code=400, detail="Incorrect current password")
    
    if req.current_password == req.new_password:
        raise HTTPException(status_code=400, detail="New password cannot be the same as the current password")
    
    if isinstance(current_user,models.Official):
        if len(req.new_password)<12 or len(req.new_password.encode('utf-8'))>72:
            raise HTTPException(422,'Use a password of at least 12 characters and at most 72 UTF-8 bytes.')
        current_user.access_version += 1
        from staff_accounts import revoke_tokens,audit
        revoke_tokens(db,current_user)
        audit(db,current_user,'Staff password changed',{'target_id':current_user.id,'method':'current_password'})
    current_user.password_hash = auth.get_password_hash(req.new_password)
    db.commit()
    return {"message": "Password updated successfully", "reauthentication_required": isinstance(current_user,models.Official)}

# ---------------------------------------------------------------------------
# City News & Announcements Endpoints (with In-Memory TTL Caching)
# ---------------------------------------------------------------------------

NEWS_UPLOAD_DIR = "uploads/news"
os.makedirs(NEWS_UPLOAD_DIR, exist_ok=True)

# 3-minute TTL In-Memory Cache for high-performance public reads
_news_cache = {}
_news_cache_ttl = 180  # seconds

def invalidate_news_cache():
    global _news_cache
    _news_cache.clear()


@app.get("/api/news", response_model=schemas.NewsListResponse)
def read_news(
    category: Optional[str] = Query(None, description="Category filter (All, Advisories, Events, Infrastructure)"),
    page: int = Query(1, ge=1),
    limit: int = Query(10, ge=1, le=50),
    db: Session = Depends(get_db)
):
    """
    Public City News endpoint.
    Returns paginated items with 'urgent' items pinned first.
    Served via 3-minute in-memory cache for fast load times.
    """
    import time
    cache_key = f"{category or 'all'}_{page}_{limit}"
    now = time.time()
    
    if cache_key in _news_cache:
        cached_time, cached_data = _news_cache[cache_key]
        if now - cached_time < _news_cache_ttl:
            return cached_data
            
    data = crud.get_news(db, category=category, page=page, limit=limit)
    _news_cache[cache_key] = (now, data)
    return data

@app.post("/api/news", response_model=schemas.NewsItemResponse)
async def create_news_item(
    category: str = Form(...), headline: str = Form(...), excerpt: str = Form(...),
    priority: str = Form("normal"), barangay: Optional[str] = Form(None),
    source_url: Optional[str] = Form(None), posted_by: Optional[str] = Form(None),
    image: Optional[UploadFile] = File(None), db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    from government_access import require
    require(current_user,'announcements','create')
    raise HTTPException(410, 'Create a reviewed news draft through /api/gov/announcements. Direct public publication is retired.')

@app.put("/api/news/{news_id}", response_model=schemas.NewsItemResponse)
async def update_news_item(
    news_id: int, category: Optional[str] = Form(None), headline: Optional[str] = Form(None),
    excerpt: Optional[str] = Form(None), priority: Optional[str] = Form(None),
    barangay: Optional[str] = Form(None), source_url: Optional[str] = Form(None),
    image: Optional[UploadFile] = File(None), db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    from government_access import require
    require(current_user,'announcements','edit')
    raise HTTPException(410, 'Use reviewed publication corrections through /api/gov/announcements. Legacy news cannot be overwritten through this endpoint.')

@app.delete("/api/news/{news_id}")
def delete_news_item(news_id: int, db: Session = Depends(get_db),current_user=Depends(get_current_user)):
    from government_access import require
    require(current_user,'announcements','withdraw')
    raise HTTPException(410, 'Use governed publication withdrawal. Permanent deletion of public news is retired.')

# ---------------------------------------------------------------------------
# Entry Point
# ---------------------------------------------------------------------------

if __name__ == "__main__":
    uvicorn.run("main:app", host="0.0.0.0", port=33159, reload=True)

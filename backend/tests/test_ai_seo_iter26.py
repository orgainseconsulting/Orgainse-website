# Iteration 26: AI SEO summaries/FAQs (prerendered build), service_type on service inquiries, /api/seo-health auth + shape
import json
import os
import re
import uuid

import pytest
import requests

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL", "").rstrip("/")
if not BASE_URL:
    with open("/app/frontend/.env") as fh:
        for line in fh:
            if line.startswith("REACT_APP_BACKEND_URL="):
                BASE_URL = line.split("=", 1)[1].strip().rstrip("/")

BUILD = "/app/frontend/build"
ADMIN = {"email": "support@orgainse.com", "password": "QaTest!2026#Org"}
PAGES = ["index", "about", "services", "products", "contact", "ai-assessment", "roi-calculator",
         "smart-calendar", "blog", "newsletter", "careers", "privacy", "terms"]
NO_FAQ = {"privacy", "terms"}


@pytest.fixture(scope="module")
def token():
    r = requests.post(f"{BASE_URL}/api/admin-login", json=ADMIN, timeout=30)
    if r.status_code != 200:
        pytest.skip(f"admin login failed {r.status_code}")
    return r.json()["token"]


def _types(html):
    out = []
    for m in re.finditer(r'<script[^>]+application/ld\+json[^>]*>(.*?)</script>', html, re.S):
        d = json.loads(m.group(1))
        items = d if isinstance(d, list) else d.get("@graph", [d])
        out.extend(x.get("@type") for x in items)
    return out


# Prerendered build: one summary per page, exactly one FAQPage (except legal pages)
@pytest.mark.parametrize("page", PAGES)
def test_build_summary_and_faq(page):
    path = os.path.join(BUILD, f"{page}.html")
    if not os.path.exists(path):
        pytest.skip(f"{path} missing")
    html = open(path, encoding="utf-8").read()
    assert html.count('data-testid="ai-summary"') == 1, page
    faqs = _types(html).count("FAQPage")
    assert faqs == (0 if page in NO_FAQ else 1), f"{page}: {faqs} FAQPage blocks"


# Service inquiry stores service_type
class TestServiceType:
    def test_service_inquiry_service_type(self, token):
        email = f"test_{uuid.uuid4().hex[:8]}@example.com"
        r = requests.post(f"{BASE_URL}/api/contact", json={
            "leadType": "Service Inquiry", "service_name": "Custom Software and AI Agent Engineering",
            "name": "TEST_SeoIter26", "email": email, "message": "TEST service inquiry"}, timeout=30)
        assert r.status_code == 200, r.text
        lead_id = r.json()["id"]
        try:
            h = {"Authorization": f"Bearer {token}"}
            d = requests.get(f"{BASE_URL}/api/admin?page=1&page_size=500", headers=h, timeout=30).json()
            rows = d["data"]["service_inquiries"]
            row = next((x for x in rows if x.get("id") == lead_id), None)
            assert row is not None, "lead not in admin list"
            assert row["service_type"] == "Custom Software and AI Agent Engineering"
            assert row["leadType"] == "Service Inquiry"
        finally:
            dr = requests.delete(f"{BASE_URL}/api/admin-delete",
                                 params={"deleteType": "single", "collection": "service_inquiries", "leadId": lead_id},
                                 headers={"Authorization": f"Bearer {token}"}, timeout=30)
            print("delete", dr.status_code, dr.text[:200])
            assert dr.status_code in (200, 204)

    def test_pilot_fields_stored(self, token):
        email = f"test_{uuid.uuid4().hex[:8]}@example.com"
        r = requests.post(f"{BASE_URL}/api/contact", json={
            "leadType": "orqyne_pilot", "name": "TEST_Pilot26", "email": email, "company": "TEST_Co",
            "team_size": "11-50", "operating_experience": "3-5 years", "message": "TEST pilot"}, timeout=60)
        assert r.status_code == 200, r.text
        lead_id = r.json()["id"]
        try:
            h = {"Authorization": f"Bearer {token}"}
            d = requests.get(f"{BASE_URL}/api/admin?page=1&page_size=500", headers=h, timeout=30).json()
            row = next((x for x in d["data"]["orqyne_pilot_leads"] if x.get("id") == lead_id), None)
            assert row and row["team_size"] == "11-50" and row["operating_experience"] == "3-5 years"
        finally:
            requests.delete(f"{BASE_URL}/api/admin-delete",
                            params={"deleteType": "single", "collection": "orqyne_pilot_leads", "leadId": lead_id},
                            headers={"Authorization": f"Bearer {token}"}, timeout=30)


# SEO health endpoint
class TestSeoHealth:
    def test_requires_auth(self):
        r = requests.get(f"{BASE_URL}/api/seo-health", timeout=30)
        assert r.status_code == 401

    def test_bad_token(self):
        r = requests.get(f"{BASE_URL}/api/seo-health", headers={"Authorization": "Bearer bad"}, timeout=30)
        assert r.status_code == 401

    @pytest.mark.parametrize("target", ["current", "live"])
    def test_shape(self, token, target):
        r = requests.get(f"{BASE_URL}/api/seo-health", params={"target": target},
                         headers={"Authorization": f"Bearer {token}"}, timeout=90)
        assert r.status_code == 200, r.text
        d = r.json()
        assert len(d["pages"]) == 13
        assert isinstance(d["items"], list)
        if target == "live":
            assert d["base"] == "https://www.orgainse.com"
        for p in d["pages"]:
            keys = {c["key"] for c in p["checks"]}
            print(target, p["path"], p["status"], [(c["key"], c["ok"]) for c in p["checks"] if not c["ok"]])
            if p["status"]:
                assert {"title", "description", "canonical", "h1", "summary", "structured", "share"} <= keys
                assert ("faq" in keys) == (p["path"] not in ("/privacy", "/terms"))

    def test_method_not_allowed(self, token):
        r = requests.post(f"{BASE_URL}/api/seo-health", headers={"Authorization": f"Bearer {token}"}, timeout=30)
        assert r.status_code == 405

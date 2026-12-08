"""Live feed parsers and storage, without calling the network."""
import httpx
import pytest
from httpx import ASGITransport, AsyncClient

from app.core.database import AsyncSessionLocal
from app.main import app
from app.services import live_feeds

# Trimmed real responses (Open-Meteo, GDACS), December 2026.
DISCHARGE_ONE = {"daily": {"time": ["d1", "d2", "d3"], "river_discharge": [100.0, 104.0, 120.0]}}
RAIN_MANY = [
    {"daily": {"precipitation_sum": [0.2, 0.0, 1.3]}},
    {"daily": {"precipitation_sum": [None, None]}},
]
GDACS = {
    "features": [
        {
            "geometry": {"type": "Point", "coordinates": [89.1394, 22.4513]},
            "properties": {
                "eventtype": "EQ",
                "eventid": 1526507,
                "name": "Earthquake in Bangladesh",
                "htmldescription": "Orange M 5.3 Earthquake in Bangladesh.",
                "alertlevel": "Orange",
                "severitydata": {"severitytext": "Magnitude 5.3M, Depth:9.751km"},
                "fromdate": "2026-02-27T07:52:24",
            },
        },
        {"geometry": {}, "properties": {"eventtype": "WF", "eventid": 1}},
    ]
}


def test_parse_discharge_trend():
    assert live_feeds.parse_discharge(DISCHARGE_ONE) == [{"discharge": 100.0, "trend": "rising"}]
    assert live_feeds.parse_discharge([{"daily": {"river_discharge": [None]}}]) == [None]


def test_parse_rainfall_sums_and_keeps_position():
    assert live_feeds.parse_rainfall(RAIN_MANY) == [1.5, None]


def test_parse_gdacs_skips_unknown_types():
    events = live_feeds.parse_gdacs(GDACS)
    assert len(events) == 1
    assert events[0]["event_id"] == "EQ1526507"
    assert events[0]["alert"] == "orange"


def _mock_transport() -> httpx.MockTransport:
    def handler(request: httpx.Request) -> httpx.Response:
        n = len(request.url.params.get("latitude", "").split(","))
        if request.url.host.startswith("flood-api"):
            return httpx.Response(200, json=[DISCHARGE_ONE] * n)
        if request.url.host == "api.open-meteo.com":
            return httpx.Response(200, json=[{"daily": {"precipitation_sum": [10.0, 20.0, 30.0]}}] * n)
        return httpx.Response(200, json=GDACS)

    return httpx.MockTransport(handler)


@pytest.mark.asyncio
async def test_refresh_stores_live_rows_and_risk_uses_rainfall(monkeypatch):
    real_client = httpx.AsyncClient
    monkeypatch.setattr(
        live_feeds.httpx, "AsyncClient", lambda **kw: real_client(transport=_mock_transport(), **kw)
    )
    result = await live_feeds.refresh_all(AsyncSessionLocal)
    assert all(r["ok"] for r in result.values()), result
    assert result["river_discharge"]["stored"] > 0
    assert result["rainfall"]["stored"] > 0

    # GDACS events are stored once, however often the feed runs.
    again = await live_feeds.refresh_all(AsyncSessionLocal)
    assert again["gdacs"]["stored"] == 0

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        login = await ac.post(
            "/api/v1/auth/login", json={"email": "manager@infrasphere.bd", "password": "Demo1234!"}
        )
        h = {"Authorization": f"Bearer {login.json()['access_token']}"}

        live = (await ac.get("/api/v1/data-sources/live", headers=h)).json()
        kinds = {r["kind"] for r in live["readings"]}
        assert kinds == {"river_discharge", "rainfall"}

        # Gauge list stays gauges only, so the map keeps its danger levels.
        stations = (await ac.get("/api/v1/data-sources/stations", headers=h)).json()
        assert all(s["danger_level"] is not None for s in stations)

        analysis = (await ac.post("/api/v1/incidents/INC-0041/analyze", headers=h)).json()
        risk = analysis["agent_results"]["risk"]
        risk = risk.get("result", risk)
        assert risk["missing_indicators"] == []
        assert risk["rainfall_data"]["mm"] == 60.0

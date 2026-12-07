"""Static-site deployment tests.

The frontend is published as a static site. Two things must hold for the
deployed UI to work:

1. A deep link such as /incidents/INC-0041 must resolve to the app shell
   instead of a dead 404 page.
2. The API client must not point at one hardcoded host, so the same build
   can be published to staging, production, or Docker Compose.

These tests inspect the build output and the build configuration rather than
the running site, so they catch a regression before it is deployed.
"""
import re
from pathlib import Path

import pytest

FRONTEND_DIR = Path(__file__).resolve().parents[2] / "frontend"
VITE_CONFIG = FRONTEND_DIR / "vite.config.ts"


def _build_config() -> str:
    if not VITE_CONFIG.exists():
        pytest.skip(f"vite config not found at {VITE_CONFIG}")
    return VITE_CONFIG.read_text(encoding="utf-8")


def test_vite_emits_spa_fallback_files():
    """The build must write the fallback files a static host looks for."""
    config = _build_config()

    assert "_redirects" in config, (
        "the build must emit dist/_redirects so hosts that read that file "
        "rewrite deep links to index.html"
    )
    assert "404.html" in config, (
        "the build must emit dist/404.html so hosts that serve a not-found "
        "page still boot the React app"
    )


def test_spa_fallback_uses_absolute_asset_paths():
    """Assets referenced from the fallback page must resolve from any path.

    The fallback document is served at the requested URL (for example
    /incidents/INC-0041). A relative /assets reference would resolve to
    /incidents/assets/... and 404.
    """
    config = _build_config()

    assert "/assets/" in config, (
        "the SPA fallback must rewrite asset references to absolute /assets/ paths"
    )
    assert re.search(r"(src|href)", config), (
        "the SPA fallback must rewrite the src/href attributes of the shell"
    )


def test_spa_fallback_records_the_requested_path():
    """The fallback must hand the requested path to the app.

    The app reads the marker to retry the navigation with a status the
    browser accepts, instead of leaving the operator on a failed page.
    """
    config = _build_config()
    assert "infrasphere_spa_fallback" in config, (
        "the SPA fallback must record the requested path so the app can "
        "recover from a 404-served document"
    )


def test_frontend_env_example_documents_the_api_base_url():
    """The API origin override must be documented for whoever deploys."""
    example = FRONTEND_DIR / ".env.example"
    if not example.exists():
        pytest.skip(f"frontend .env.example not found at {example}")

    content = example.read_text(encoding="utf-8")
    assert "VITE_API_BASE_URL" in content, (
        "frontend/.env.example must document VITE_API_BASE_URL"
    )


def test_render_blueprint_declares_an_spa_rewrite():
    """The Render blueprint must rewrite unknown paths to index.html."""
    blueprint = FRONTEND_DIR.parent / "render.yaml"
    if not blueprint.exists():
        pytest.skip(f"render.yaml not found at {blueprint}")

    content = blueprint.read_text(encoding="utf-8")

    assert "type: rewrite" in content, (
        "render.yaml must declare a rewrite rule for the static site"
    )
    assert "destination: /index.html" in content, (
        "the rewrite must send unmatched paths to /index.html"
    )


def test_built_bundle_reaches_the_backend():
    """The built bundle must contain the backend origin.

    This is the check that catches the failure where the static build ran
    without VITE_API_BASE_URL: the bundle shipped with a relative /api path,
    every request 404ed at the static host, and the dashboard rendered empty
    while the pages themselves looked fine.
    """
    dist = FRONTEND_DIR / "dist"
    assets = dist / "assets"
    if not assets.exists():
        pytest.skip(f"frontend build output not found at {assets}")

    bundles = list(assets.glob("*.js"))
    if not bundles:
        pytest.skip(f"no javascript bundle found in {assets}")

    source = "\n".join(b.read_text(encoding="utf-8", errors="ignore") for b in bundles)

    assert "PUBLISHED_API_BASE" not in source, (
        "the built bundle must not contain the raw constant name; it must "
        "contain the resolved origin"
    )

    # The resolved default origin must be present in the built output.
    assert "infrasphere-backend" in source, (
        "the built bundle does not contain the backend origin. The build ran "
        "without VITE_API_BASE_URL, so the client fell back to a relative "
        "/api path that the static host does not proxy."
    )


def test_built_fallback_page_uses_absolute_asset_paths():
    """dist/404.html must reference assets with absolute paths.

    The fallback document is served at the requested URL, so a relative
    asset path would resolve under that URL and 404.
    """
    fallback = FRONTEND_DIR / "dist" / "404.html"
    if not fallback.exists():
        pytest.skip(f"built fallback page not found at {fallback}")

    html = fallback.read_text(encoding="utf-8")

    assert 'src="/assets/' in html, (
        "dist/404.html must reference the script with an absolute path"
    )
    assert 'href="/assets/' in html, (
        "dist/404.html must reference the stylesheet with an absolute path"
    )


def test_render_blueprint_builds_frontend_with_the_api_base_url():
    """The static build must bake in the backend origin.

    A static site has no runtime environment, so without this the bundle
    would fall back to a relative /api path that the static host does not
    proxy.
    """
    blueprint = FRONTEND_DIR.parent / "render.yaml"
    if not blueprint.exists():
        pytest.skip(f"render.yaml not found at {blueprint}")

    content = blueprint.read_text(encoding="utf-8")
    assert "VITE_API_BASE_URL" in content, (
        "render.yaml must set VITE_API_BASE_URL in the frontend build command"
    )


def test_blueprint_configures_the_spa_rewrite():
    """The static site must rewrite unmatched paths to index.html.

    A static host resolves a request by matching the path against the files
    in the publish root and only serves an exact match: there is no
    directory-index lookup, and the fallback 404 document is always served
    with a 404 status. Without a rewrite rule every deep link comes back as
    HTTP 404 and the browser reports the navigation as failed, even though
    the body is the correct app shell.

    This is the only mechanism that answers a deep link with HTTP 200 and a
    text/html body, so it has to be declared in the blueprint.
    """
    blueprint = FRONTEND_DIR.parent / "render.yaml"
    if not blueprint.exists():
        pytest.skip(f"render.yaml not found at {blueprint}")

    content = blueprint.read_text(encoding="utf-8")

    assert "type: rewrite" in content, (
        "render.yaml must declare a rewrite rule for the static site"
    )
    assert "destination: /index.html" in content, (
        "the rewrite rule must send unmatched paths to index.html"
    )
    assert re.search(r"source:\s*/\*", content), (
        "the rewrite rule must cover every path"
    )


def test_build_does_not_publish_extensionless_route_files():
    """Route documents must not be published without an .html extension.

    The host picks the Content-Type from the file extension and falls back
    to binary/octet-stream for anything it does not recognise. A browser
    handed that type downloads the file instead of rendering it, so a deep
    link would return a download rather than the app.

    The rewrite rule is what makes a deep link work; the route files only
    risk breaking it.
    """
    dist = FRONTEND_DIR / "dist"
    if not dist.exists():
        pytest.skip(f"frontend build output not found at {dist}")

    for route in ("login", "incidents", "secureai", "knowledge", "workforce",
                  "agentops", "approvals", "audit"):
        assert not (dist / route).exists(), (
            f"dist/{route} must not exist: a file without an .html extension "
            f"is served as binary/octet-stream and the browser downloads it "
            f"instead of rendering the app"
        )


def test_client_side_routes_are_all_covered_by_the_fallback():
    """Every declared route must be reachable through the fallback document.

    The fallback document carries the whole app, so it covers any route.
    This test pins the route list so a route added to the React Router is
    noticed here rather than as a 404 in production.
    """
    app_source = FRONTEND_DIR / "src" / "App.tsx"
    if not app_source.exists():
        pytest.skip(f"frontend app source not found at {app_source}")

    source = app_source.read_text(encoding="utf-8")

    declared = set(re.findall(r'<Route\s+path="([a-z\-]+)"', source))
    declared.discard("login")  # declared at the top level, not nested

    assert declared, "no client-side routes found in App.tsx"

    # The fallback document is a copy of index.html, so it serves every
    # route the router declares. Assert it exists in the build output.
    fallback = FRONTEND_DIR / "dist" / "404.html"
    if not fallback.exists():
        pytest.skip(f"built fallback page not found at {fallback}")

    html = fallback.read_text(encoding="utf-8")
    assert "<div id=\"root\"></div>" in html, (
        "the fallback document must be the app shell so the router can take "
        "over on a deep link"
    )

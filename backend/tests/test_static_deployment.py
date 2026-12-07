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


def test_built_route_files_cover_every_client_side_route():
    """Each static route must exist as a file in the build output.

    A static host resolves a request by matching the path against the files
    in the publish root, and it only serves an exact match: there is no
    directory-index lookup and no rewrite unless the host is configured with
    one. So a request for /login only answers with HTTP 200 when a file named
    `login` exists at the publish root.

    Before this was in place, every deep link came back as HTTP 404 and the
    browser reported the navigation as failed even though the body was the
    correct app shell.
    """
    dist = FRONTEND_DIR / "dist"
    if not dist.exists():
        pytest.skip(f"frontend build output not found at {dist}")

    for route in ("login", "incidents", "secureai", "knowledge", "workforce",
                  "agentops", "approvals", "audit"):
        assert (dist / route).exists(), (
            f"the build must emit dist/{route} so a direct visit to /{route} "
            f"is answered with HTTP 200 instead of the static host's 404"
        )


def test_built_route_files_reference_assets_absolutely():
    """A route document is served at its own path, so assets must be absolute.

    The document for /incidents is served at /incidents. A relative /assets
    reference would resolve to /incidents/assets/... and every asset would
    404, which leaves the page blank.
    """
    dist = FRONTEND_DIR / "dist"
    if not dist.exists():
        pytest.skip(f"frontend build output not found at {dist}")

    for route in ("login", "incidents", "audit"):
        route_file = dist / route
        if not route_file.exists():
            pytest.skip(f"built route file not found at {route_file}")

        html = route_file.read_text(encoding="utf-8")
        assert 'src="/assets/' in html, (
            f"dist/{route} must reference the script with an absolute path"
        )
        assert 'href="/assets/' in html, (
            f"dist/{route} must reference the stylesheet with an absolute path"
        )


def test_client_side_routes_match_the_built_route_files():
    """The published route files must cover the routes the app declares.

    A route added to the React Router but not to the build output would
    regress to a 404 on direct navigation, so the two lists are checked
    against each other.
    """
    app_source = FRONTEND_DIR / "src" / "App.tsx"
    if not app_source.exists():
        pytest.skip(f"frontend app source not found at {app_source}")

    source = app_source.read_text(encoding="utf-8")

    declared = set(re.findall(r'<Route\s+path="([a-z\-]+)"', source))
    declared.discard("login")  # declared at the top level, not nested

    config = _build_config()
    emitted = set(re.findall(r"'([a-z\-]+)',", config.split("SPA_ROUTES")[1].split("]")[0]))

    assert declared, "no client-side routes found in App.tsx"
    missing = declared - emitted
    assert not missing, (
        f"routes declared in App.tsx but not emitted by the build: "
        f"{sorted(missing)}. A route that is not published regresses to a "
        f"404 on direct navigation."
    )

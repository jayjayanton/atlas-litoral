"""Run with Python Playwright and Chromium. An optional URL tests a running Atlas.

    python -m pip install playwright
    python -m playwright install chromium
    python scripts/test_map_selection.py [ATLAS_URL] [--chromium /path/to/chromium]
"""

import argparse
import csv
import json
import mimetypes
import re
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

from playwright.sync_api import expect, sync_playwright


DOCS = Path(__file__).resolve().parents[1] / "docs"
LOCAL_URL = "http://atlas-test.localhost/"
PROJECTS = [
    {"id": "test-a", "name": "Proyecto A", "lat": -2.184, "lon": -79.98},
    {"id": "test-b", "name": "Proyecto B", "lat": -2.194, "lon": -79.885},
]

# Opposite sides of the published interior point of Manglaralto sector 240154001002.
AREA_PROJECTS = [
    {"id": "west", "name": "Punto oeste", "lat": -1.8381, "lon": -80.74679},
    {"id": "east", "name": "Punto este", "lat": -1.8381, "lon": -80.74459},
]

# Halfway from VELIN Tower to this marker is the published interior point of
# neighboring Guayaquil sector 090150224001. This lets the test tap the map itself.
VELIN_GUIDE = {"id": "guide", "name": "Punto norte", "lat": -2.17562, "lon": -79.98014}


def open_disclosure(page, selector):
    panel = page.locator(selector)
    if not panel.evaluate("element => element.open"):
        panel.locator(":scope > summary").click()


def campaign_objective(page, value):
    return page.locator(f'#campaign-rank input[name="campaign-objective"][value="{value}"]')


def tap_between_projects(page, touch):
    # Target one real map point at any zoom, without dispatching Leaflet events.
    page.locator("#selection-fit").click()
    map_view = page.locator("#map")
    map_view.scroll_into_view_if_needed()
    pins = page.locator("#map .project-map-pin")
    expect(pins).to_have_count(2)
    positions = pins.evaluate_all("""pins => pins.map(pin => {
        const box = pin.getBoundingClientRect();
        return [box.x + box.width / 2, box.y + box.height / 2];
    })""")
    box = map_view.bounding_box()
    position = {
        "x": sum(point[0] for point in positions) / 2 - box["x"],
        "y": sum(point[1] for point in positions) / 2 - box["y"],
    }
    if touch:
        map_view.tap(position=position)
    else:
        map_view.click(position=position)


def check_subdivisions(page, touch):
    choose = page.locator("#building-select")
    expect(choose).to_be_enabled(timeout=30000)
    page.locator("#select-several-projects").check()
    for project in AREA_PROJECTS:
        choose.select_option(project["id"])
    pins = page.locator("#map .project-map-pin")
    search = page.locator("#geo-search")
    assert not search.evaluate("el => el.open")
    for button in page.locator("[data-level]").all():
        expect(button).to_be_visible()
        expect(button).to_be_enabled()

    def pick(level):
        button = page.locator(f'[data-level="{level}"]')
        if touch:
            button.tap()
        else:
            button.click()
        expect(button).to_have_attribute("aria-pressed", "true")
        expect(page.locator("[data-level][aria-pressed=true]")).to_have_count(1)

    # A subdivision takes over the next map tap even if point placement was active.
    page.locator("#site-start").click()
    for level, result in [
        ("canton", "Santa Elena"), ("parish", "MANGLARALTO"),
        ("zone", "Zona censal 001"), ("sector", "Sector censal 002"),
    ]:
        pick(level)
        expect(page.locator("#map-marking-bar")).to_be_hidden()
        name = "#canton-name" if level == "canton" else "#geo-name"
        if level != "canton":
            expect(page.locator(name)).to_have_text(result)  # Same location at its new level.
        tap_between_projects(page, touch)
        expect(page.locator("#geo-share")).to_be_visible()
        expect(page.locator(name)).to_have_text(result)
        expect(page.locator("#selected-projects li")).to_have_count(2)
        assert not search.evaluate("el => el.open")
    expect(page.locator("#geo-pop")).to_have_text("238")

    # A sector heatmap must also allow changing to a broader geographic unit.
    page.locator("#map-view").select_option("sector-income")
    expect(page.locator("#income-controls")).to_be_visible()
    pick("parish")
    tap_between_projects(page, touch)
    expect(page.locator("#geo-name")).to_have_text("MANGLARALTO")
    expect(page.locator("#campaign-building")).to_have_value("east")

    page.locator("#map-view").select_option("site")
    expect(page.locator("#site-card")).to_be_visible()
    pick("zone")
    tap_between_projects(page, touch)
    expect(page.locator("#geo-name")).to_have_text("Zona censal 001")
    expect(page.locator("#site-card")).to_be_hidden()
    expect(pins).to_have_count(2)

    # Search and sharing still support the complete named hierarchy.
    pick("sector")
    search.locator("summary").click()
    page.locator("#province").select_option("Santa Elena")
    page.locator("#canton").select_option("2401")
    page.locator("#parish-select").select_option("240154")
    page.locator("#geo-zone").select_option("240154001")
    page.locator("#geo-sector").select_option("240154001002")
    expect(page.locator("#geo-pop")).to_have_text("238")
    page.locator("#geo-share").click()
    url = page.locator("#share-url").input_value()
    assert parse_qs(urlsplit(url).query)["area"] == ["240154001002"]
    page.goto(url, wait_until="domcontentloaded")
    expect(page.locator('[data-level="sector"]')).to_have_attribute("aria-pressed", "true")
    expect(page.locator("#geo-name")).to_have_text("Sector censal 002")
    expect(page.locator("#geo-pop")).to_have_text("238")
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")


def check_sector_scope(page, base, touch):
    select = page.locator("#building-select")
    expect(select).to_be_enabled(timeout=30000)
    page.locator("#select-several-projects").check()
    select.select_option("guide")
    select.select_option("velin-tower")

    polygons = page.locator(".leaflet-census-sectors-pane path")
    neighbors = page.locator("#legend .neighbor-sectors-key")
    toggle = page.locator("#sector-neighbors")

    # Move from the municipal parish in the reported screenshot to the sector.
    page.locator('[data-level="parish"]').click()
    expect(page.locator("#geo-name")).to_have_text("TARQUI")
    page.locator('[data-level="sector"]').click()
    expect(page.locator("#geo-pop")).to_have_text("375")
    expect(toggle).to_be_visible()
    expect(toggle).to_be_checked()
    toggle.uncheck()
    expect(neighbors).to_have_count(0)
    expect(page.locator(".leaflet-parish-outlines-pane path")).to_have_count(0)
    page.locator("#map-view").select_option("sectors")

    def expect_sector(code, residents, households):
        expect(page.locator("#geo-facts")).to_be_visible()
        expect(page.locator('[data-level="sector"]')).to_have_attribute("aria-pressed", "true")
        expect(page.locator("#geo-path")).to_contain_text(code)
        expect(page.locator("#selection-label")).to_contain_text(code)
        expect(page.locator("#geo-pop")).to_have_text(residents)
        expect(page.locator("#geo-homes")).to_be_visible()
        expect(page.locator("#geo-homes")).to_have_text(households)
        expect(page.locator("#sector-pop")).to_have_text(residents)
        expect(page.locator("#sector-homes")).to_have_text(households)
        expect(page.locator("#legend-title")).to_contain_text(code[-3:])
        expect(polygons).to_have_count(1)

    expect_sector("090150224002", "375", "116")
    ranges = page.locator("#sector-income-ranges tr")
    expect(page.locator("#sector-income-card")).to_be_visible()
    expect(ranges.locator("td span")).to_have_text(["39,3%", "34,1%", "13,2%", "6,4%", "7%"])
    expect(page.locator("#sector-income-base")).to_contain_text("116 hogares")
    page.locator("#sector-profile-band").select_option("4")
    expect(page.locator("#income-band")).to_have_value("4")
    expect(page.locator("#sector-income-ranges [data-current] th")).to_contain_text("$2.000")
    expect(page.locator("#map-view")).to_have_value("sectors")
    expect(toggle).to_be_visible()
    expect(toggle).not_to_be_checked()
    expect(neighbors).to_have_count(0)
    toggle.check()
    expect(neighbors.first).to_be_attached()
    expect(page.locator(".leaflet-neighbor-sectors-pane canvas")).to_be_visible()
    expect_sector("090150224002", "375", "116")
    page.locator("#legend").get_by_role("button", name="Usar en campaña").click()
    expect(page.locator("#campaign-specific")).to_be_visible()
    expect(page.locator("#campaign-code")).to_have_value("090150224002")
    expect(page.locator("#campaign-pop")).to_have_text("375")
    page.locator("#campaign-back").click()
    expect(page.locator("#campaign-specific")).to_be_hidden()
    toggle.uncheck()
    expect(neighbors).to_have_count(0)

    # An unpainted neighbor is still selectable, and replaces the previous area.
    tap_between_projects(page, touch)
    expect_sector("090150224001", "278", "77")
    expect(neighbors).to_have_count(0)
    expect(page.locator("#selected-projects li")).to_have_count(2)

    # The income comparison can color multiple polygons without widening the count.
    page.locator("#sector-profile-map").click()
    expect(page.locator("#map-view")).to_have_value("sector-income")
    expect(page.locator("#income-controls")).to_be_visible()
    page.locator("#income-band").select_option("2")
    expect(page.locator("#sector-profile-band")).to_have_value("2")
    expect(page.locator("#geo-path")).to_contain_text("090150224001")
    expect(polygons).to_have_count(11)
    expect(page.locator("#geo-pop")).to_have_text("278")

    page.locator('[data-level="zone"]').click()
    expect(page.locator("#geo-name")).to_have_text("Zona censal 224")
    expect(page.locator("#geo-pop")).to_have_text("4.511")
    expect(toggle).to_be_hidden()

    # Starting another campaign pick from the zone opens a fresh sector selection.
    page.locator("#campaign-find-sector").click()
    page.locator("#campaign-pick").click()
    expect(page.locator("#map-view")).to_have_value("sectors")
    expect(page.locator("#legend-title")).to_have_text("Selecciona un sector censal")
    expect(page.locator("#geo-facts")).to_be_hidden()
    expect(polygons).to_have_count(0)
    tap_between_projects(page, touch)
    expect_sector("090150224001", "278", "77")

    # A bookmarked sector produces the same single-sector selection on a fresh load.
    page.goto(base + "?capa=sectors&sector=090150224002#explorar", wait_until="domcontentloaded")
    expect_sector("090150224002", "375", "116")
    expect(toggle).to_be_checked()
    expect(neighbors.first).to_be_attached()


def check_marketing_sectors(page):
    # A first-time visitor can start from the home page with the example project.
    page.locator('.litoral-hero-actions a[href="#campana"]').click()
    expect(page.locator("#campaign-building")).to_have_value("velin-tower")
    preset = page.locator("#campaign-suit-preset")
    band = page.locator("#campaign-income-select")
    limit = page.locator("#campaign-limit")
    codes = page.locator("#campaign-rows tr td:first-child small")
    suitability = campaign_objective(page, "suitability")
    income = campaign_objective(page, "income")
    combined_method = campaign_objective(page, "combined")
    expect(suitability).to_be_checked()
    expect(income).to_be_visible()
    expect(combined_method).to_be_visible()
    expect(limit).to_have_value("10")
    choices = limit.locator("option").evaluate_all("options => options.map(option => Number(option.value))")
    assert choices == list(range(1, 11))

    # Compare the actual sector codes, the numbered pins and the exported plan.
    map_panel = page.locator("#campaign-map-panel")
    if not map_panel.evaluate("panel => panel.open"):
        map_panel.locator("summary").first.click()
    pins = page.locator("#campaign-plan-map .campaign-sector-pin")

    def applied_codes(count):
        expect(codes).to_have_count(count)
        expected = codes.all_text_contents()
        expect(pins).to_have_count(count)
        for i, code in enumerate(expected):
            expect(pins.nth(i)).to_have_attribute("title", re.compile(rf"\b{code}$"))
        return expected

    preset.select_option("onlySchool")
    expect(codes.first).to_have_text("090150191007")
    schools = applied_codes(10)
    preset.select_option("onlyHospital")
    expect(codes.first).to_have_text("090150269003")
    hospitals = applied_codes(10)
    assert set(hospitals) != set(schools)

    suitability.focus()
    suitability.press("ArrowRight")
    expect(income).to_be_checked()
    expect(preset).to_be_hidden()
    expect(band).to_be_visible()
    band.select_option("0")
    expect(codes.nth(2)).to_have_text("090150534001")
    low = applied_codes(10)
    band.select_option("4")
    expect(codes.nth(2)).to_have_text("090150160001")
    high = applied_codes(10)
    assert set(low) != set(high)

    combined_method.check()
    expect(preset).to_be_visible()
    expect(codes.first).to_have_text("090150299001")
    combined = applied_codes(10)
    assert set(combined) != set(high)
    assert set(combined) != set(hospitals)
    page.locator("#campaign-view-results").click()
    expect(page.locator("#campaign-result-title")).to_be_focused()
    metric = page.locator("#campaign-rows tr").first.locator("td:nth-child(2) strong")
    expect(metric).to_be_visible()
    assert metric.evaluate("el => el.getBoundingClientRect().right <= window.innerWidth")
    extra_sectors = page.locator("#campaign-list-toggle")
    expect(extra_sectors).to_have_attribute("aria-expanded", "false")
    extra_sectors.click()
    expect(codes.last).to_be_visible()
    extra_sectors.click()
    expect(codes.last).to_be_hidden()
    # Reusing the same map link reopens a manually collapsed map.
    map_jump = page.locator("#campaign-map-jump")
    map_jump.click()
    expect(page.locator("#campaign-map-heading")).to_be_focused()
    map_panel.locator(":scope > summary").click()
    map_jump.click()
    expect(page.locator("#campaign-plan-map")).to_be_visible()
    expect(page.locator("#campaign-map-heading")).to_be_focused()
    with page.expect_download() as exported:
        page.locator("#campaign-export").click()
    with exported.value.path().open(encoding="utf-8-sig", newline="") as data:
        selected = list(csv.DictReader(data))[:10]
    assert [row["codigo_sector"] for row in selected] == combined
    assert all("2.000" in row["ingreso_mensual_del_hogar_usd"] for row in selected)

    open_disclosure(page, "#campaign-location-fields")
    limit.select_option("7")
    expect(codes).to_have_text(combined[:7])
    assert applied_codes(7) == combined[:7]
    radius = page.locator("#campaign-radius")
    radius.fill("0")
    radius.press("Tab")
    expect(page.locator("#campaign-results")).to_be_hidden()
    expect(page.locator("#campaign-export")).to_be_disabled()
    radius.fill("10")
    radius.press("Enter")
    expect(codes.first).to_have_text(combined[0])
    assert applied_codes(7) == combined[:7]
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")


def check_province_shortlist(page, base):
    page.goto(base + "#campana-provincia", wait_until="domcontentloaded")
    province_scope = page.locator("#campaign-scope-province")
    near_scope = page.locator("#campaign-scope-near")
    expect(province_scope).to_be_checked(timeout=30000)
    province = page.locator("#province-campaign-province")
    preset = page.locator("#campaign-suit-preset")
    top = page.locator("#province-campaign-top-list li[data-code]")
    finalists = page.locator("#province-campaign-final-list li[data-code]")
    threshold = page.locator("#province-campaign-threshold")
    metric = page.locator("#province-campaign-metric")
    limit = page.locator("#province-campaign-count")

    def codes(rows):
        return rows.evaluate_all("items => items.map(item => item.dataset.code)")

    def set_floor(value):
        threshold.fill(str(value))
        threshold.press("Tab")

    expect(page.locator("#campaign-radius")).to_be_hidden()
    project = page.locator("#building-select")
    project.select_option("velin-tower")
    page.locator("#selection-clear").click()
    expect(page.locator("#selected-projects li")).to_have_count(0)
    expect(province_scope).to_be_checked()
    expect(preset).to_be_enabled(timeout=30000)
    preset.select_option("onlySchool")
    expect(top.first).to_have_attribute("data-code", "090150184002", timeout=30000)
    school_codes = codes(top)
    assert len(school_codes) == 10
    preset.select_option("onlyHospital")
    expect(top.first).to_have_attribute("data-code", "090150269003")
    assert set(codes(top)).isdisjoint(school_codes)

    province.select_option("24")
    preset.select_option("balanced")
    expect(top.first).to_have_attribute("data-code", "240250001009", timeout=30000)
    frozen = codes(top)
    assert len(set(frozen)) == 10 and all(code.startswith("24") for code in frozen)
    refine = page.locator("#province-campaign-refine")
    expect(refine).not_to_be_checked()
    refine.check()
    expect(limit).to_have_value("3")
    # Computed from published census counts weighted by the provincial survey's age-group
    # distributions. Comparing these two floors exercises a complete change in the finalists.
    set_floor(500)
    expect(finalists.first).to_have_attribute("data-code", "240352005010")
    assert codes(finalists) == ["240352005010", "240352005008", "240352005007"]
    set_floor(2000)
    expect(finalists.first).to_have_attribute("data-code", "240250001007")
    expected = ["240250001007", "240250011001", "240250001009"]
    assert codes(top) == frozen and codes(finalists) == expected
    ranks = finalists.evaluate_all("items => items.map(item => Number(item.dataset.suitabilityRank))")
    assert ranks == [7, 2, 1]

    open_disclosure(page, "#province-campaign-map-panel")
    polygons = page.locator("#province-campaign-map-canvas .province-campaign-shape")
    expect(polygons).to_have_count(10, timeout=30000)
    assert set(codes(polygons)) == set(frozen)
    selected_shapes = page.locator("#province-campaign-map-canvas .province-campaign-shape.province-final")
    expect(selected_shapes).to_have_count(3)
    assert set(codes(selected_shapes)) == set(expected)
    with page.expect_download() as downloaded:
        page.locator("#province-campaign-export").click()
    with downloaded.value.path().open(encoding="utf-8-sig", newline="") as handle:
        records = list(csv.DictReader(handle))
    assert [row["codigo_sector"] for row in records] == frozen
    selected = sorted((row for row in records if row["seleccionado"] == "Sí"),
                      key=lambda row: int(row["puesto_publico"]))
    assert [row["codigo_sector"] for row in selected] == expected
    assert [round(float(row["hogares_estimados_sobre_umbral"]), 2) for row in selected] == [4.22, 3.94, 3.49]
    assert all(float(row["ingreso_mensual_minimo_usd"]) == 2000 for row in records)

    set_floor(100000)
    expect(finalists).to_have_count(0)
    expect(selected_shapes).to_have_count(0)
    assert codes(top) == frozen
    metric.select_option("residents")
    limit.select_option("5")
    expect(finalists).to_have_count(5)
    assert codes(finalists) == ["240352005010", "240352005008", "240352005007", "240250001007", "240250011001"]
    refine.uncheck()
    expect(selected_shapes).to_have_count(0)
    assert codes(top) == frozen
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")

    # An invalid nearby radius must never prevent a province scan, or be overwritten by one.
    near_scope.check()
    open_disclosure(page, "#campaign-location-fields")
    radius = page.locator("#campaign-radius")
    radius.fill("0")
    radius.press("Tab")
    province_scope.check()
    expect(top).to_have_count(10)
    assert codes(top) == frozen
    near_scope.check()
    expect(radius).to_have_value("0")
    expect(page.locator("#campaign-results")).to_be_hidden()
    radius.fill("10")
    radius.press("Tab")
    province_scope.check()
    project.select_option("velin-tower")
    expect(province_scope).to_be_checked()
    page.locator("#plan-selected-project").click()
    expect(near_scope).to_be_checked()
    expect(page.locator("#campaign-result-title")).to_contain_text("VELIN")
    expect(page.locator("#campaign-export")).to_be_enabled()


def check_marketing_subdivisions(page, base):
    page.goto(base + "?comparar=aptitud&division=census#ingresos-parroquiales", wait_until="domcontentloaded")
    method = page.locator("#parish-query-mode")
    limit = page.locator("#parish-result-limit")
    preset = page.locator("#parish-suit-preset")
    names = page.locator("#parish-income-list button strong")
    pins = page.locator("#parish-income-map .parish-income-number")
    expect(method).to_have_value("suitability")
    page.locator("#parish-area-level").select_option("zone")
    page.locator("#parish-parent-select").select_option("240150")
    expect(limit).to_have_value("10")
    preset.select_option("onlySchool")
    expect(names).to_have_count(10, timeout=30000)
    expect(names.first).to_contain_text("Zona")
    schools = names.all_text_contents()
    preset.select_option("onlyHospital")
    expect(names).not_to_have_text(schools)
    expect(pins).to_have_count(10)

    # A manual audience band is available for both geographic levels and is
    # preserved when crossing from audience-only to the combined method.
    method.select_option("income")
    band = page.locator("#parish-income-band")
    band.select_option("4")
    expect(page.locator("#parish-applied-filters")).to_contain_text("$2.000")
    expect(preset).to_be_hidden()
    audience = names.all_text_contents()
    method.select_option("target")
    expect(band).to_have_value("4")
    expect(names).not_to_have_text(audience)
    expect(pins).to_have_count(10)

    page.locator("#parish-area-level").select_option("sector")
    page.locator("#parish-parent-select").select_option("090150")
    page.locator("#parish-zone-select").select_option("090150224")
    expect(names.first).to_contain_text("Zona 224 · Sector", timeout=30000)
    limit.select_option("3")
    expect(names).to_have_count(3)
    expect(pins).to_have_count(3)
    page.locator("#parish-apply").click()
    expect(page.locator("#parish-result-start")).to_be_focused()
    page.locator("#parish-edit-criteria").click()
    expect(page.locator("#parish-area-level")).to_be_focused()
    names.first.click()
    expect(page.locator("#parish-income-list button").first).to_have_attribute("aria-pressed", "true")


def check_campaign_parishes(page, base):
    page.locator("#building-select").select_option("velin-tower")
    page.locator("#plan-selected-project").click()
    panel = page.locator("#ingresos-parroquiales")
    if not panel.evaluate("element => element.open"):
        panel.locator("summary").first.click()
    buttons = page.locator("#parish-income-list button")
    apply = page.locator("#parish-apply")
    pending = page.locator("#parish-pending")
    band = page.locator("#parish-income-band")
    pilot = page.locator("#campaign-pilot-size")
    homes = page.locator("#campaign-income-estimate")
    # Retain the published population example while the new default uses suitability.
    open_disclosure(page, "#campaign-other-methods")
    campaign_objective(page, "population").check()
    open_disclosure(page, "#campaign-location-fields")
    page.locator("#campaign-limit").select_option("5")
    expect(pilot).to_have_text("5")
    expect(page.locator("#campaign-pilot-pop")).to_have_text("6.943")

    page.locator("#parish-query-mode").select_option("nearby")
    band.select_option("1")
    apply.click()
    expect(buttons.first).to_contain_text("34,3")
    expect(homes).to_contain_text("699")
    expect(page.locator("#campaign-income-heading")).to_contain_text("$500")
    band.select_option("2")
    expect(pending).to_be_visible()
    expect(buttons.first).to_contain_text("34,3")
    expect(homes).to_contain_text("699")
    # Opening or closing the comparison must not silently apply an unfinished form.
    panel.locator("summary").first.click()
    panel.locator("summary").first.click()
    expect(buttons.first).to_contain_text("34,3")
    expect(homes).to_contain_text("699")
    open_disclosure(page, "#parish-extra-controls")
    page.locator("#parish-income-min").press("Enter")
    expect(homes).to_contain_text("265")
    expect(page.locator("#parish-applied-filters")).to_contain_text("$1.500")
    expect(page.locator("#campaign-income-heading")).to_contain_text("$1.500")
    expect(buttons).to_have_count(5)
    expect(page.locator("#parish-income-group")).to_have_value("urban")
    expect(buttons.locator("strong")).to_have_text([
        "1. Tarqui", "2. Febres Cordero", "3. Letamendi", "4. Pascuales", "5. Ximena"
    ])
    expect(buttons.first).to_contain_text("13,3")
    expect(buttons.first).to_contain_text("0 km")
    expect(buttons.first).to_contain_text("30.122")
    buttons.nth(1).click()
    expect(buttons.nth(1)).to_have_attribute("aria-pressed", "true")
    page.locator("#parish-income-reset").click()
    expect(buttons.nth(1)).to_have_attribute("aria-pressed", "false")

    minimum = page.locator("#parish-income-min")
    minimum.fill("13.3")
    apply.click()
    expect(buttons.first).to_contain_text("Febres Cordero")
    minimum.fill("100")
    apply.click()
    expect(page.locator("#parish-income-results")).to_be_hidden()
    expect(page.locator("#parish-income-status")).to_contain_text("Ninguna")
    minimum.fill("")
    page.locator("#parish-income-group").select_option("census")
    apply.click()
    expect(buttons.first).to_contain_text("Guayaquil")
    expect(buttons.first).to_contain_text("Cabecera cantonal")
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")

    # A new household-income band updates both geographies. Population totals
    # still describe those same five sectors when the ranking is by population.
    band.select_option("4")
    expect(homes).to_contain_text("265")
    apply.click()
    expect(homes).to_contain_text("137")
    expect(page.locator("#campaign-pilot-pop")).to_have_text("6.943")
    sector_rows = page.locator("#campaign-rows tr")
    original = sector_rows.locator("button").all_inner_texts()
    campaign_objective(page, "income").check()
    expect(sector_rows.nth(3)).to_contain_text("090150183006")
    assert sector_rows.locator("button").all_inner_texts() != original
    # The exported plan must match the last calculated band while a different
    # income is pending on screen.
    band.select_option("0")
    with page.expect_download() as exported:
        page.locator("#campaign-export").click()
    with exported.value.path().open(encoding="utf-8-sig", newline="") as data:
        first = next(csv.DictReader(data))
    assert first["codigo_sector"] == "090150235005"
    assert "2.000" in first["ingreso_mensual_del_hogar_usd"]
    assert first["hogares_estimados_en_tramo"] == "53"

    # A sector card carries the exact area and chosen income bracket into the plan.
    page.goto(base + "?area=090150224002#ficha", wait_until="domcontentloaded")
    page.locator("#sector-profile-band").select_option("2")
    # This reproduces scrolling from the sector profile to the comparison,
    # without using the shortcut that applies a sector and a band immediately.
    panel.locator("summary").first.click()
    expect(band).to_have_value("2")
    expect(pending).to_be_visible()
    apply.click()
    expect(page.locator("#parish-applied-filters")).to_contain_text("$1.500")
    page.locator("#sector-profile-band").select_option("4")
    expect(band).to_have_value("4")
    expect(page.locator("#parish-applied-filters")).to_contain_text("$1.500")
    page.locator("#sector-parish-income").click()
    expect(page.locator("#parish-income-band")).to_have_value("4")
    expect(page.locator("#parish-income-origin")).to_contain_text("090150224002")
    expect(page.locator("#parish-query-mode")).to_have_value("target")
    expect(buttons.first).to_contain_text("Urdaneta")
    expect(buttons.first).to_contain_text("6,57 / 100")
    expect(page.locator("#campaign-income-heading")).to_contain_text("$2.000")
    expect(homes).to_contain_text("8")  # 7.0% of 116 households in the selected sector.

    # A shared single-sector campaign centers the comparison on the sector itself.
    page.goto(base + "?sectorCampana=240154001002#ingresos-parroquiales", wait_until="domcontentloaded")
    expect(page.locator("#parish-income-origin")).to_contain_text("240154001002", timeout=30000)
    page.locator("#parish-query-mode").select_option("nearby")
    apply.click()
    expect(buttons.first).to_contain_text("Manglaralto")
    expect(buttons.first).to_contain_text("0 km")


def check_province_targeting(page):
    page.locator("#building-select").select_option("velin-tower")
    page.locator("#plan-selected-project").click()
    panel = page.locator("#ingresos-parroquiales")
    if not panel.evaluate("el => el.open"):
        panel.locator("summary").first.click()

    mode = page.locator("#parish-query-mode")
    preset = page.locator("#parish-suit-preset")
    band = page.locator("#parish-income-band")
    apply = page.locator("#parish-apply")
    provinces = page.locator("#province-comparison-rows tr")
    parish = page.locator("#parish-income-list button strong").first
    expect(mode).to_have_value("target")
    expect(preset).to_have_value("balanced")
    band.select_option("0")
    apply.click()
    expect(provinces).to_have_count(2)
    expect(provinces.first.locator("th")).to_contain_text("Guayas")
    expect(provinces.first).to_contain_text("516.477")
    expect(parish).to_contain_text("Urdaneta")

    preset.select_option("tourism")
    expect(provinces.first.locator("th")).to_contain_text("Santa Elena")
    expect(provinces.first).to_contain_text("49.285")
    expect(parish).to_contain_text("Salinas")
    page.locator("#province-campaign-map").click()
    expect(page.locator("#map-view")).to_have_value("province-campaign")
    expect(page.locator("#legend")).to_contain_text("Santa Elena")
    map_legend = page.locator("#legend")
    before_map = map_legend.inner_text()
    polygons = page.locator(".leaflet-province-campaign-pane path")
    expect(polygons).to_have_count(2)
    before_colors = [polygon.get_attribute("fill") for polygon in polygons.all()]
    assert before_colors[0] != before_colors[1]

    band.select_option("4")
    expect(provinces.first.locator("th")).to_contain_text("Guayas")
    expect(provinces.first).to_contain_text("89.241")
    expect(provinces.last).to_contain_text("3.074")
    expect(parish).to_contain_text("García Moreno")
    expect(map_legend).not_to_have_text(before_map, use_inner_text=True)
    expect(polygons.first).to_have_attribute("fill", before_colors[1])
    expect(polygons.last).to_have_attribute("fill", before_colors[0])
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")

    # The bookmarked scenario recreates the province order and parish shortlist.
    expected = provinces.all_inner_texts()
    page.locator("#parish-share-query").click()
    url = page.locator("#share-url").input_value()
    query = parse_qs(urlsplit(url).query)
    assert query["comparar"] == ["prioridad"] and query["tramo"] == ["4"]
    assert query["modelo"] == ["tourism"]
    page.goto(url, wait_until="domcontentloaded")
    expect(provinces).to_have_text(expected, use_inner_text=True)
    expect(parish).to_contain_text("García Moreno")

    # Hold the project and income fixed while changing custom access weights.
    limit = page.locator("#parish-result-limit")
    names = page.locator("#parish-income-list button strong")
    expect(limit).to_have_value("5")
    preset.select_option("balanced")
    preset.select_option("custom")
    school = page.locator("#parish-suit-w-0")
    hospital = page.locator("#parish-suit-w-1")
    school.fill("70")
    hospital.fill("10")
    page.locator("#parish-suit-w-2").fill("20")
    expect(preset).to_have_value("custom")
    apply.click()
    expect(names).to_have_count(5)
    expect(names.first).to_contain_text("García Moreno")
    expect(page.locator("#parish-income-list button").first).to_contain_text("6,74 / 100")
    first_five = names.all_inner_texts()
    province_totals = provinces.all_inner_texts()
    limit.select_option("10")
    expect(names).to_have_count(10)
    expect(page.locator("#parish-income-status")).to_contain_text("10 parroquias")
    expect(page.locator("#parish-income-map .parish-income-number")).to_have_count(10)
    assert names.all_inner_texts()[:5] == first_five
    expect(provinces).to_have_text(province_totals, use_inner_text=True)

    school.fill("10")
    hospital.fill("70")
    hospital.press("Tab")  # Commit the last numeric edit.
    expect(names.first).to_contain_text("Urdaneta")
    expect(page.locator("#parish-income-list button").first).to_contain_text("6,8 / 100")
    expect(band).to_have_value("4")
    expanded = names.all_inner_texts()
    assert len(expanded) == 10 and expanded[:5] != first_five
    page.locator("#parish-share-query").click()
    url = page.locator("#share-url").input_value()
    query = parse_qs(urlsplit(url).query)
    assert query["limite"] == ["10"] and query["tramo"] == ["4"]
    assert query["pesos"] == ["10,70,20,0,0,0"]
    page.goto(url, wait_until="domcontentloaded")
    expect(limit).to_have_value("10")
    expect(names).to_have_text(expanded)

    # Empty parish matches still show both province estimates for this band.
    mode.select_option("minimum")
    page.locator("#parish-score-min").fill("100")
    apply.click()
    expect(page.locator("#parish-income-results")).to_be_hidden()
    expect(page.locator("#province-comparison")).to_be_visible()
    expect(provinces).to_have_count(2)
    expect(provinces.first).to_contain_text("89.241")
    expect(provinces.locator("th small")).to_have_count(2)


def check_campaign_scores(page, base):
    choose = page.locator("#building-select")
    choose.select_option("velin-tower")
    page.locator("#plan-selected-project").click()
    panel = page.locator("#ingresos-parroquiales")
    if not panel.evaluate("el => el.open"):
        panel.locator("summary").first.click()
    mode = page.locator("#parish-query-mode")
    group = page.locator("#parish-income-group")
    band = page.locator("#parish-income-band")
    minimum = page.locator("#parish-score-min")
    reference = page.locator("#parish-score-reference")
    results = page.locator("#parish-income-results")
    buttons = page.locator("#parish-income-list button")
    names = buttons.locator("strong")
    status = page.locator("#parish-income-status")

    apply = page.locator("#parish-apply")
    pending = page.locator("#parish-pending")

    # Mean scores were checked directly against the original 500 m grid cells.
    group.select_option("urban")
    band.select_option("2")
    mode.select_option("similar")
    expect(band).to_have_value("2")
    band.select_option("")
    apply.click()
    expect(reference).to_contain_text(re.compile("Tarqui", re.IGNORECASE))
    expect(reference).to_contain_text("42,16")
    expect(names).to_have_text([
        "1. La Libertad", "2. Pascuales", "3. Salinas", "4. Ximena", "5. José Luis Tamayo"
    ])
    expect(buttons.first.locator(".parish-result-score")).to_contain_text("37,5")
    expect(buttons.first.locator(".parish-score-difference")).to_be_visible()
    buttons.first.click()
    expect(buttons.first).to_have_attribute("aria-pressed", "true")

    # A minimum score and household income filter operate together on all areas.
    mode.select_option("minimum")
    minimum.fill("80")
    band.select_option("4")
    share = page.locator("#parish-income-min")
    share.fill("")
    apply.click()
    expect(names).to_have_text(["1. Urdaneta", "2. Sucre", "3. García Moreno", "4. Letamendi"])
    share.fill("7")
    expect(names).to_have_count(4)
    apply.click()
    expect(names).to_have_text(["1. Urdaneta", "2. García Moreno"])
    minimum.fill("101")
    apply.click()
    expect(minimum).to_have_attribute("aria-invalid", "true")
    expect(results).to_be_visible()
    expect(names).to_have_text(["1. Urdaneta", "2. García Moreno"])
    minimum.fill("100")
    apply.click()
    expect(minimum).to_have_attribute("aria-invalid", "false")
    expect(results).to_be_hidden()
    expect(status).to_contain_text(re.compile("ningun|ningún", re.IGNORECASE))
    minimum.fill("80")
    apply.click()
    expect(buttons).to_have_count(2)

    # Custom dollar bands and the integral score scale have separate limits.
    band.select_option("range")
    lower = page.locator("#parish-income-lower")
    upper = page.locator("#parish-income-upper")
    lower.fill("1800")
    upper.fill("2200")
    share.fill("")
    apply.click()
    expect(buttons).to_have_count(4)
    upper.fill("1700")
    apply.click()
    expect(results).to_be_visible()
    expect(buttons).to_have_count(4)
    upper.fill("2200")
    expect(results).to_be_visible()

    # The campaign follows changes in Aptitud's shared model at the same point.
    mode.select_option("similar")
    band.select_option("")
    page.locator("#parish-suit-preset").select_option("tourism")
    expect(page.locator("#suit-preset")).to_have_value("balanced")
    expect(buttons).to_have_count(4)
    apply.click()
    expect(page.locator("#suit-preset")).to_have_value("tourism")
    page.locator('#tool-menu a[href="#aptitud"]').click()
    expect(reference).to_be_visible()
    before_radius = reference.inner_text()
    page.locator("#suit-radius").select_option("10")
    expect(page.locator("#parish-suit-radius")).to_have_value("10")
    expect(reference).to_have_text(before_radius, use_inner_text=True)
    expect(pending).to_be_visible()
    apply.click()
    expect(reference).to_contain_text("77,61")
    expect(names.first).to_contain_text("Febres Cordero")
    page.locator("#suit-radius").select_option("2")
    apply.click()
    expect(reference).to_contain_text("20,26")
    page.locator("#suit-preset").select_option("balanced")
    page.locator("#suit-radius").select_option("5")
    apply.click()
    expect(reference).to_contain_text("42,16")
    group.select_option("census")
    apply.click()
    expect(reference).to_contain_text(re.compile("Guayaquil", re.IGNORECASE))
    assert all("Tarqui" not in name for name in names.all_text_contents())

    # A small urban parish with no grid centers cannot supply a zero-score target.
    choose.select_option("roca")
    page.locator("#plan-selected-project").click()
    group.select_option("urban")
    mode.select_option("similar")
    apply.click()
    expect(reference).to_contain_text(re.compile("Roca", re.IGNORECASE))
    expect(results).to_be_hidden()
    page.locator("#parish-score-source").select_option("gye-TARQUI")
    apply.click()
    expect(reference).to_contain_text("42,16")
    expect(buttons).to_have_count(5)
    page.locator("#selection-clear").click()
    page.locator("#parish-score-source").select_option("")
    apply.click()
    expect(results).to_be_hidden()
    page.locator("#parish-score-source").select_option("gye-TARQUI")
    apply.click()
    expect(reference).to_contain_text("42,16")
    expect(buttons).to_have_count(5)
    mode.select_option("minimum")
    minimum.fill("80")
    band.select_option("")
    apply.click()
    expect(buttons).to_have_count(4)
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")

    # A shared scenario overrides the view but preserves the viewer's saved settings.
    preset = page.locator("#parish-suit-preset")
    radius = page.locator("#parish-suit-radius")
    page.locator("#parish-suit-adjust > summary").click()
    preset.select_option("tourism")
    radius.select_option("2")
    apply.click()
    stored_scenario = "JSON.parse(localStorage.getItem('atlasLitoral.suitability.v2'))"
    before_link = page.evaluate(stored_scenario)
    assert before_link["radius"] == 2
    page.goto(base + "?comparar=puntaje&modelo=balanced&division=urban&minPuntaje=80"
              "&desde=1800&hasta=2200&porcentaje=4#ingresos-parroquiales", wait_until="domcontentloaded")
    expect(mode).to_have_value("minimum")
    expect(preset).to_have_value("balanced")
    expect(radius).to_have_value("5")
    expect(group).to_have_value("urban")
    expect(minimum).to_have_value("80")
    expect(band).to_have_value("range")
    expect(lower).to_have_value("1800")
    expect(upper).to_have_value("2200")
    expect(share).to_have_value("4")
    expect(names).to_have_text(["1. Urdaneta", "2. García Moreno", "3. Sucre", "4. Letamendi"])
    expect(buttons.first).to_contain_text("253 de 6.030")
    share.fill("4.19")
    expect(names).to_have_count(4)
    apply.click()
    expect(names).to_have_text(["1. Urdaneta", "2. García Moreno"])
    assert page.evaluate(stored_scenario) == before_link
    page.locator("#parish-suit-adjust > summary").click()
    radius.select_option("10")
    assert page.evaluate(stored_scenario) == before_link
    apply.click()
    page.wait_for_function(stored_scenario + ".radius === 10")
    assert page.evaluate(stored_scenario)["weights"] != before_link["weights"]
    page.locator("#parish-suit-w-0").fill("75")
    expect(preset).to_have_value("custom")
    minimum.fill("0")
    share.fill("3.75")
    apply.click()
    expect(buttons).to_have_count(5)
    expected_names = names.all_inner_texts()
    page.locator("#parish-share-query").click()
    copied = page.locator("#share-url").input_value()
    has_clipboard = page.evaluate("window.isSecureContext")
    if has_clipboard:
        page.context.grant_permissions(["clipboard-read", "clipboard-write"], origin=page.evaluate("location.origin"))
    page.locator("#copy-building").click()
    expect(page.locator("#copy-status")).to_contain_text(re.compile("copiado|seleccionado"))
    if has_clipboard:
        assert page.evaluate("navigator.clipboard.readText()") == copied
    query = parse_qs(urlsplit(copied).query)
    assert query["modelo"] == ["custom"] and query["radio"] == ["10"]
    assert query["pesos"][0].split(",")[0] == "75"
    assert query["desde"] == ["1800"] and query["hasta"] == ["2200"]
    assert query["porcentaje"] == ["3.75"]
    page.goto(copied, wait_until="domcontentloaded")
    expect(preset).to_have_value("custom")
    expect(radius).to_have_value("10")
    expect(names).to_have_text(expected_names)
    page.goto(base + "?comparar=similares#ingresos-parroquiales", wait_until="domcontentloaded")
    expect(mode).to_have_value("similar")
    expect(page.locator("#parish-score-source")).to_be_visible()

    # The map's parish card can supply a different reference from the current project.
    page.goto(base + "?area=240154#explorar", wait_until="domcontentloaded")
    page.locator("#geo-compare-parish").click()
    expect(mode).to_have_value("similar")
    expect(page.locator("#parish-score-source")).to_have_value("240154")
    expect(reference).to_contain_text("Manglaralto")
    expect(buttons).to_have_count(5)


def run(url, executable):
    base = (url or LOCAL_URL).rstrip("/") + "/"

    def handle_request(route):
        path = urlsplit(route.request.url)
        if path.netloc != urlsplit(base).netloc:
            return route.abort()  # Third-party map tiles are unnecessary for selection.
        if url:
            return route.continue_()
        asset = (DOCS / (unquote(path.path).lstrip("/") or "index.html")).resolve()
        if DOCS not in asset.parents or not asset.is_file():
            return route.fulfill(status=404, body="Missing asset")
        mime = mimetypes.guess_type(asset.name)[0] or "application/octet-stream"
        return route.fulfill(status=200, body=asset.read_bytes(), content_type=mime)

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=executable)
        errors = []

        def open_atlas(projects, width=1360, touch=False, fragment="#explorar"):
            context = browser.new_context(viewport={"width": width, "height": 880}, has_touch=touch)
            context.route("**/*", handle_request)
            seed = json.dumps({"items": projects}, ensure_ascii=False)
            context.add_init_script(
                f"localStorage.setItem('atlasLitoral.v1.buildings', {json.dumps(seed)})"
            )
            page = context.new_page()
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.goto(base + fragment, wait_until="domcontentloaded")
            return page

        page = open_atlas(PROJECTS)
        chooser = page.locator("#building-select")
        pins = page.locator("#map .project-map-pin")
        rows = page.locator("#selected-projects li")
        expect(chooser).to_be_enabled(timeout=30000)

        # A second project replaces the first in the default mode.
        expect(page.locator("#select-one-project")).to_be_checked()
        chooser.select_option("test-a")
        chooser.select_option("test-b")
        expect(pins).to_have_count(1)
        expect(pins).to_have_attribute("title", "Proyecto B")
        expect(rows).to_have_count(1)
        expect(rows).to_contain_text("Proyecto B")

        page.locator("#select-several-projects").check()
        chooser.select_option("test-a")
        expect(pins).to_have_count(2)
        expect(rows).to_have_count(2)
        page.locator('#map .project-map-pin[title="Proyecto B"]').press("Enter")
        expect(page.locator("#campaign-building")).to_have_value("test-b")
        page.locator("#plan-selected-project").click()
        expect(page.locator("#campaign-result-title")).to_contain_text("Proyecto B")
        expect(page.locator("#campaign-export")).to_be_enabled()
        open_disclosure(page, "#campaign-location-fields")
        project = page.locator("#campaign-building")
        project.select_option("test-a")
        expect(page.locator("#campaign-result-title")).to_contain_text("Proyecto A")
        project.select_option("test-b")
        expect(page.locator("#campaign-result-title")).to_contain_text("Proyecto B")

        page.locator("#select-one-project").check()
        expect(pins).to_have_count(1)
        expect(pins).to_have_attribute("title", "Proyecto B")
        page.locator("#selection-clear").click()
        expect(pins).to_have_count(0)
        expect(rows).to_have_count(0)
        expect(page.locator("#campaign-results")).to_be_hidden()
        expect(page.locator("#campaign-export")).to_be_disabled()
        assert not errors, errors
        page.context.close()

        for width, touch in ((1360, False), (390, True)):
            page = open_atlas(AREA_PROJECTS, width, touch)
            check_subdivisions(page, touch)
            assert not errors, errors
            page.context.close()
            page = open_atlas([], width, touch, fragment="")
            check_marketing_sectors(page)
            check_province_shortlist(page, base)
            assert not errors, errors
            page.context.close()
            page = open_atlas([], width, touch)
            check_province_targeting(page)
            check_marketing_subdivisions(page, base)
            assert not errors, errors
            page.context.close()
            page = open_atlas([VELIN_GUIDE, {
                "id": "roca", "name": "Punto en Roca", "lat": -2.186945, "lon": -79.88573
            }], width, touch)
            check_sector_scope(page, base, touch)
            check_campaign_parishes(page, base)
            check_campaign_scores(page, base)
            assert not errors, errors
            page.context.close()
        browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url", nargs="?", help="Atlas site root (defaults to this checkout)")
    parser.add_argument("--chromium", help="Use an installed Chromium executable")
    args = parser.parse_args()
    run(args.url, args.chromium)
    print("Project selection, campaigns, subdivisions, single-sector counts and parish queries passed.")

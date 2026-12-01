"""Proxy counter from file://, offline, including restoration after a restart."""
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
URL = (ROOT / "index.html").as_uri()
DECK_A = "Deck\n2 Thoughtseize (THS) 107\n1 THOUGHTSEIZE\n20 Swamp\nSideboard\n1 Duress"
DECK_B = "Name,Quantity,Section\nThoughtseize,1,Main\nThoughtseize,1,Sideboard\nDuress,2,Main\nIsland,20,Main"
DECK_C = "Deck\n2 Thoughtseize\n20 Forest"
EXPECTED = "4 Thoughtseize\n1 Duress"

with sync_playwright() as p, TemporaryDirectory(prefix="proxy-counter-browser-") as profile:
    errors, network = [], []

    def launch():
        context = p.chromium.launch_persistent_context(profile, headless=True, viewport={"width": 1360, "height": 1000}, accept_downloads=True)
        context.set_offline(True)

        def block(route):
            network.append(route.request.url)
            route.abort()

        context.route("https://**/*", block)
        context.route("http://**/*", block)
        page = context.pages[0]
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(URL)
        page.get_by_role("tab", name="Proxy counter", exact=True).click()
        expect(page.locator("#proxy-count")).to_be_enabled()
        return context, page

    context, page = launch()
    page.locator("#proxy-count").click()
    expect(page.locator("#proxy-status")).to_contain_text("no cards found")

    # Example button demonstrates the 4, 1, 2 -> 3 proxies case.
    page.locator("#proxy-example").click()
    expect(page.locator("#proxy-inputs textarea")).to_have_count(3)
    page.locator("#proxy-count").click()
    expect(page.locator("#proxy-output")).to_have_value("3 Thoughtseize\n2 Fatal Push\n1 Duress")
    assert page.locator("#proxy-stats strong").all_text_contents() == ["3", "3", "6", "7"]

    # Remove example decks and upload three deck files (TXT + CSV).
    for _ in range(3):
        page.get_by_role("button", name="Remove deck 1", exact=True).click()
    page.locator("#proxy-files").set_input_files([
        {"name": "deck-a.txt", "mimeType": "text/plain", "buffer": DECK_A.encode()},
        {"name": "deck-b.csv", "mimeType": "text/csv", "buffer": DECK_B.encode()},
        {"name": "deck-c.txt", "mimeType": "text/plain", "buffer": DECK_C.encode()},
    ])
    expect(page.locator("#proxy-inputs textarea")).to_have_count(3)
    expect(page.locator("#proxy-count")).to_be_enabled()
    page.locator("#proxy-count").click()
    expect(page.locator("#proxy-output")).to_have_value(EXPECTED)
    assert page.locator("#proxy-stats strong").all_text_contents() == ["3", "2", "5", "5"]

    # Breakdown table is immediately visible showing shared cards and copies per deck.
    expect(page.locator("#proxy-rows tr")).to_have_count(2)
    assert page.locator("#proxy-rows tr").nth(0).locator("td").all_text_contents() == ["Thoughtseize", "4", "3", "2", "2", "7"]
    assert page.locator("#proxy-rows tr").nth(1).locator("td").all_text_contents() == ["Duress", "1", "1", "2", "—", "3"]
    assert page.locator("#proxy-rows tr").nth(0).locator(".proxy-pill").get_attribute("title") == "Total 7 copies across decks − highest single-deck count 3 = 4 proxies"
    assert page.locator("#proxy-rows tr").nth(1).locator(".proxy-pill").get_attribute("title") == "Total 3 copies across decks − highest single-deck count 2 = 1 proxy"
    page.locator("#proxy-filter-all").click()
    expect(page.locator("#proxy-rows tr")).to_have_count(5)
    page.locator("#proxy-search").fill("duress")
    expect(page.locator("#proxy-rows tr")).to_have_count(1)
    assert page.locator("#proxy-rows tr").nth(0).locator("td").nth(0).text_content() == "Duress"
    page.locator("#proxy-search").fill("")
    page.locator("#proxy-filter-proxies").click()
    expect(page.locator("#proxy-rows tr")).to_have_count(2)

    page.locator("#proxy-copy").click()
    expect(page.locator("#proxy-status")).to_contain_text("cop")
    with page.expect_download() as download:
        page.locator("#proxy-download").click()
    assert download.value.suggested_filename == "proxy-list.txt"
    assert Path(download.value.path()).read_text().strip() == EXPECTED
    page.wait_for_function("async () => (await DeckFiles.loadMany('proxy-decks')).length === 3")
    context.close()

    # Restart browser and verify persistence + picker restoration.
    context, page = launch()
    expect(page.locator("#proxy-inputs textarea")).to_have_count(3)
    assert page.locator("#proxy-inputs textarea").nth(0).input_value() == DECK_A
    assert page.locator("#proxy-inputs textarea").nth(1).input_value() == DECK_B
    assert page.locator("#proxy-inputs textarea").nth(2).input_value() == DECK_C
    assert page.locator("#proxy-files").evaluate("input => [...input.files].map(file => file.name)") == ["deck-a.txt", "deck-b.csv", "deck-c.txt"]
    page.locator("#proxy-count").click()
    expect(page.locator("#proxy-output")).to_have_value(EXPECTED)

    # Add a 4th pasted deck, check invalid quantity error, then remove it.
    page.locator("#proxy-add").click()
    expect(page.locator("#proxy-results")).to_be_hidden()
    page.locator("#proxy-inputs textarea").nth(3).fill("4 Thoughtseize")
    page.locator("#proxy-count").click()
    expect(page.locator("#proxy-output")).to_have_value("7 Thoughtseize\n1 Duress")

    page.locator("#proxy-inputs textarea").nth(3).fill("1.5 Thoughtseize")
    expect(page.locator("#proxy-results")).to_be_hidden()
    expect(page.locator("#proxy-copy")).to_be_disabled()
    page.locator("#proxy-count").click()
    expect(page.locator("#proxy-status")).to_contain_text("Deck 4")
    page.get_by_role("button", name="Remove deck 4", exact=True).click()
    page.locator("#proxy-count").click()
    expect(page.locator("#proxy-output")).to_have_value(EXPECTED)

    # Re-selecting a filename replaces its saved copy.
    page.locator("#proxy-files").set_input_files({"name": "deck-a.txt", "mimeType": "text/plain", "buffer": b"4 Thoughtseize"})
    expect(page.locator("#proxy-inputs textarea")).to_have_count(3)
    page.locator("#proxy-count").click()
    expect(page.locator("#proxy-output")).to_have_value("4 Thoughtseize")

    # No shared cards disables copy/download and clears proxy output.
    for _ in range(3):
        page.get_by_role("button", name="Remove deck 1", exact=True).click()
    page.locator("#proxy-add").click()
    page.locator("#proxy-add").click()
    page.locator("#proxy-inputs textarea").nth(0).fill("4 Llanowar Elves")
    page.locator("#proxy-inputs textarea").nth(1).fill("4 Lightning Strike")
    page.locator("#proxy-count").click()
    expect(page.locator("#proxy-output")).to_have_value("")
    expect(page.locator("#proxy-copy")).to_be_disabled()
    expect(page.locator("#proxy-download")).to_be_disabled()
    expect(page.locator("#proxy-status")).to_contain_text("no proxies needed")
    expect(page.locator("#proxy-filter-all")).to_have_attribute("aria-pressed", "true")
    expect(page.locator("#proxy-rows tr")).to_have_count(2)

    # Mobile viewport overflow check.
    page.set_viewport_size({"width": 390, "height": 844})
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")

    assert not errors, errors
    assert not network, network
    context.close()

print("Proxy counter browser: passed (offline, example, multi-file, CSV, main/side sum, persistence, paste/remove, download, no-overlap, errors, mobile)")

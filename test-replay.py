# /// script
# dependencies = ["playwright"]
# ///
"""Run with uv run test-replay.py on Windows with Edge installed."""
from contextlib import contextmanager
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

from playwright.sync_api import sync_playwright, expect


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".mjs": "text/javascript"}

    def log_message(self, *args):
        pass


@contextmanager
def serve():
    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            yield f"http://127.0.0.1:{server.server_port}/?difficulty=complex&seed=rev4"
        finally:
            server.shutdown()


def play(page, budget, x):
    el = page.locator
    el("#budget").fill(str(budget))
    el("#start").click()
    el("#x").fill(str(x))
    for i in range(budget):
        assert el("#map .cpu-point").count() == 0
        assert el("#replay").is_hidden()
        el("#submit").click()
    expect(el("#replay-progress")).to_have_text(f"{budget} / {budget}")
    return sorted(el("#map .cpu-point").evaluate_all("pts=>pts.map(p=>p.getAttribute('aria-label'))"))


def check_zoom(page):
    el = page.locator
    el("#start").click()
    for _ in range(5):
        el("#zoom-in").click()
    expect(el("#zoom-level")).to_have_text("32×")
    board = el("#map")
    board.scroll_into_view_if_needed()
    box = board.bounding_box()
    w = box["width"]
    x, y = box["x"] + w/2, box["y"] + w/2
    select = page.touchscreen.tap if page.viewport_size["width"] == 375 else page.mouse.click
    select(x + w*.032, y + w*.032)
    expect(el("#x")).to_have_value("0.501")
    expect(el("#y")).to_have_value("0.499")
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + w*.32, y)
    page.mouse.up()
    expect(el("#x")).to_have_value("0.501")
    select(x, y)
    expect(el("#x")).to_have_value("0.490")
    el("#zoom-out").click()
    expect(el("#zoom-level")).to_have_text("16×")
    el("#zoom-reset").click()
    expect(board).to_have_attribute("viewBox", "0 0 1000 1000")
    expect(el("#x")).to_have_value("0.490")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")


def check(page):
    el = page.locator
    cpu = play(page, 3, 0.5)
    expect(el("#player-best")).to_have_text("95.47013")
    expect(el("#cpu-best")).to_have_text("93.26415")
    expect(el("#latest-trial")).to_contain_text("3試行")
    result = el("#result")
    expect(result).to_contain_text("CPUの勝ち")
    expect(result).to_contain_text("89.90648 ／ CPU 94.3772")
    original = result.inner_text()
    el("#reveal").click()
    assert el("#map .heat").count() == 1
    el("#reveal").click()

    def cpu_leads():
        def y(side):
            return float(el(f"#replay-chart circle.replay-{side}").get_attribute("cy"))
        return y("cpu") < y("you")

    assert original == result.inner_text()
    toggle = el("#replay-truth")
    assert not cpu_leads()
    if page.viewport_size["width"] == 375:
        toggle.tap()
    else:
        toggle.click()
    assert cpu_leads()
    expect(el("#replay-best")).to_contain_text("89.90648 ／ CPU 94.3772")
    el("#replay-frame").press("Home")
    expect(el("#replay-best")).to_contain_text("89.90648 ／ CPU 81.86736")
    assert not cpu_leads()
    assert el("#map .cpu-point").count() == 1
    el("#replay-play").click()
    expect(el("#replay-progress")).to_have_text("3 / 3")
    expect(el("#replay-best")).to_contain_text("89.90648 ／ CPU 94.3772")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert cpu_leads()
    toggle.click()
    assert not cpu_leads()
    expect(el("#replay-best")).to_contain_text("95.47013 ／ CPU 93.26415")
    el("#restart").click()
    assert cpu == play(page, 3, 0.1)
    el("#restart").click()
    long_cpu = play(page, 50, 0.1)
    assert len(long_cpu) == 50
    el("#restart").click()
    assert long_cpu == play(page, 50, 0.9)
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")


if __name__ == "__main__":
    with serve() as url, sync_playwright() as pw:
        browser = pw.chromium.launch(channel="msedge")
        for width in (1280, 375):
            page = browser.new_page(viewport={"width": width, "height": 800},
                                    has_touch=width == 375, reduced_motion="reduce")
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.goto(url)
            check_zoom(page)
            page.reload()
            check(page)
            assert not errors, errors
            page.close()
            print(width, "OK")
        browser.close()

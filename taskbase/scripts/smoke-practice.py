"""Run the offline practice page in an isolated Chromium profile."""
from pathlib import Path
import json
from playwright.sync_api import sync_playwright

url = (Path(__file__).resolve().parents[2] / 'docs/practice/index.html').as_uri()
with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(timezone_id='Asia/Shanghai', viewport={'width': 1280, 'height': 940})
    page.set_default_timeout(4000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda msg: errors.append(msg.text) if msg.type == 'error' else None)
    page.on('dialog', lambda d: d.accept())
    page.clock.install(time='2026-12-15T08:00:00Z')
    page.goto(url)
    page.wait_for_load_state('networkidle')
    assert not errors, errors
    def download(selector):
        with page.expect_download() as pending:
            page.click(selector)
        return pending.value.path().read_bytes()

    calendar = download('#calendar')
    assert calendar.count(b'BEGIN:VEVENT') == 5 and calendar.count(b'BEGIN:VALARM') == 5
    assert b'20261220T123000Z' in calendar and b'20270114T123000Z' in calendar
    assert max(map(len, calendar.splitlines())) <= 75
    assert not json.loads(download('#backup'))['entries']
    page.fill('#view', '先用两条依据')
    page.reload()
    assert page.input_value('#view') == '先用两条依据'
    page.set_input_files('#sources', {'name':'test.md','mimeType':'text/markdown',
        'buffer':'标题\n资料 <script>throw Error()</script>\n隐私内容'.encode()})
    page.fill('#query', '资料')
    page.get_by_text('用作依据').click()
    assert page.input_value('#source') == 'test.md 第 2 行'
    assert '隐私内容' not in download('#backup').decode()
    page.click('#entry .primary')
    assert not page.locator('#list details').evaluate('e => e.open')
    page.click('aside summary')
    assert '先用两条依据' in page.inner_text('aside')
    page.select_option('select', '决策')
    page.fill('textarea', '延后新增订阅源')
    page.click('form .primary')
    page.clock.fast_forward(7 * 86400000)
    page.reload()
    page.wait_for_selector('#list')
    assert '待回顾' in page.inner_text('#list')
    page.fill('textarea', '先试用')
    page.click('form .primary')
    page.click('#report')
    assert '影响决策 1 次' in page.inner_text('main')
    page.fill('#plan','保留每周回顾')
    page.click('#conclusion button')
    backup = download('#backup')
    assert '延后新增订阅源' in download('#export').decode()
    page.evaluate('localStorage.clear()')
    page.reload()
    for payload in [b'{}', backup]:
        page.set_input_files('#file',{'name':'backup.json','mimeType':'application/json','buffer':payload})
        if payload == b'{}':
            page.wait_for_selector('#warning')
    page.wait_for_selector('#list')
    page.click('#list summary')
    assert '延后新增订阅源' in page.inner_text('#list')
    page.clock.fast_forward(23 * 86400000)
    page.click('#report')
    assert '影响决策 1 次' in page.inner_text('main')
    page.clock.fast_forward(86400000)
    page.click('#report')
    assert '影响决策 0 次' in page.inner_text('main')
    for width in (390, 1024, 1440):
        page.set_viewport_size({'width':width,'height':840})
        for tab in ('write','review','report'):
            page.click('#'+tab)
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), (width,tab)
    assert not errors, errors
    print('Offline practice workflow passed')
    browser.close()

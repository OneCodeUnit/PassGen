import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit } from 'playwright';
import { Builder, By, until } from 'selenium-webdriver';
import sirv from 'sirv';

const root = fileURLToPath(new URL('../../PassGen.Web/bin/Release/net11.0/publish/wwwroot/', import.meta.url));
const engines = { chromium, firefox, webkit };

async function openBrowser(t, name) {
    if (name === 'safari') {
        const driver = await new Builder().forBrowser('safari').build();
        t.after(() => driver.quit());
        const find = css => driver.wait(until.elementLocated(By.css(css)), 15000);
        return {
            open: url => driver.get(url),
            click: async css => (await find(css)).click(),
            text: async css => (await find(css)).getProperty('textContent'),
            count: async css => (await driver.findElements(By.css(css))).length,
        };
    }

    const browser = await engines[name].launch();
    t.after(() => browser.close());
    const page = await browser.newPage();
    page.on('pageerror', error => t.diagnostic(error.message));
    return {
        open: url => page.goto(url),
        click: css => page.locator(css).click(),
        text: css => page.locator(css).textContent(),
        count: css => page.locator(css).count(),
    };
}

const browsers = process.argv.slice(2);
if (!browsers.length || browsers.includes('chromium')) {
    test('clipboard and history', { timeout: 90000 }, async t => {
        const server = createServer(sirv(root));
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        t.after(() => server.close());
        const browser = await chromium.launch();
        t.after(() => browser.close());
        const page = await browser.newPage();
        await page.goto('http://127.0.0.1:' + server.address().port);
        await page.click('.result .btn-primary');
        await page.evaluate(() => {
            Object.defineProperty(navigator, 'clipboard', {
                value: { writeText: () => new Promise(resolve => { window.finishCopy = resolve; }) },
            });
        });
        await page.click('.history-list button');
        await page.click('.history .btn-ghost');
        await page.evaluate(() => window.finishCopy());
        await page.waitForSelector('.toast[data-visible="true"]');
        assert.equal(await page.locator('.history-pw').count(), 0);

        await page.evaluate(() => { navigator.clipboard.writeText = async () => {}; });
        await page.click('button.password');
        assert.equal(await page.locator('.history-pw').count(), 1);
        await page.click('.result .btn-primary');
        await page.click('button.password');
        const copied = page.getByLabel('Пароль скопирован');
        assert.equal(await copied.count(), 1);
        await page.click('.history-list li:nth-child(2) button');
        assert.equal(await copied.count(), 0);

        for (const outcome of ['success', 'failure', 'exception']) {
            const result = await page.evaluate(async mode => {
                navigator.clipboard.writeText = async () => { throw Error('denied'); };
                document.execCommand = () => {
                    if (mode === 'exception') throw Error('unavailable');
                    return mode === 'success';
                };
                return window.passgen.copy('test');
            }, outcome);
            assert.equal(result, outcome === 'success');
            assert.equal(await page.locator('textarea').count(), 0);
        }
    });
}

for (const name of browsers.length ? browsers : Object.keys(engines)) {
    test(name, { timeout: 90000 }, async t => {
        const server = createServer(sirv(root));
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        t.after(() => server.close());
        const url = 'http://127.0.0.1:' + server.address().port;
        const page = await openBrowser(t, name);
        await page.open(url);

        const password = () => page.text('button.password');
        const initial = await password();
        assert.match(initial, /^(?=.*[A-Z])(?=.*[a-z])(?=.*[2-9])[A-Za-z2-9]{16}$/);
        await page.click('.result .btn-primary');
        assert.equal(await page.text('.history-pw'), initial);
        assert.notEqual(await password(), initial);

        await page.click('[aria-label="Скрыть пароль"]');
        assert.equal(await password(), '•'.repeat(16));
        assert.equal(await page.text('.history-pw'), '•'.repeat(16));
        await page.click('[aria-label="Показать пароль"]');
        assert.equal(await page.text('.history-pw'), initial);

        await page.click('[aria-label="Увеличить длину"]');
        assert.equal((await password()).length, 17);
        // Оставляем только цифры, затем отключаем последнюю категорию.
        const category = n => '.settings .options:first-of-type .option:nth-child(' + n + ') input';
        await page.click(category(1));
        await page.click(category(2));
        assert.match(await password(), /^[2-9]{17}$/);
        assert.equal(await page.count('.history-list li'), 1);
        await page.click(category(3));
        assert.match(await page.text('[role="alert"]'), /Выберите хотя бы одну категорию/);
        assert.equal(await page.count('.result .btn-primary:disabled'), 1);
        await page.click(category(3));
        assert.match(await password(), /^[2-9]{17}$/);
        await page.click('.history .btn-ghost');
        assert.equal(await page.count('.history-list li'), 0);

        await page.click('.result .btn-primary');
        assert.match(await page.text('.history-pw'), /^[2-9]{17}$/);
        await page.click('.theme-toggle');
        await page.open(url);
        assert.equal((await page.text('html[data-theme="light"] button.password')).length, 16);
        assert.equal(await page.count('.history-list li'), 0);
    });
}

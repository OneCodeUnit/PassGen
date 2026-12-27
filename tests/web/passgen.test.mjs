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

async function getEndpoint(t) {
    if (process.env.BASE_URL) return process.env.BASE_URL;
    const server = createServer(sirv(root));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    return 'http://127.0.0.1:' + server.address().port;
}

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
        const endpoint = await getEndpoint(t);
        const browser = await chromium.launch();
        t.after(() => browser.close());
        const page = await browser.newPage();
        await page.goto(endpoint);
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

        await page.evaluate(() => {
            window.expected = document.querySelector('button.password').textContent;
            navigator.clipboard.writeText = async text => { window.matchesPassword = text === window.expected; };
        });
        const checkCopy = async selector => {
            await page.evaluate(() => { window.matchesPassword = false; });
            await page.click(selector);
            assert.equal(await page.evaluate(() => window.matchesPassword), true);
        };
        await checkCopy('button.password');
        await page.click('[aria-label="Скрыть пароль"]');
        await checkCopy('button.password');
        await page.click('[aria-label="Показать пароль"]');
        assert.equal(await page.locator('.history-pw').count(), 1);
        await page.click('.result .btn-primary');
        const toast = page.locator('.toast[data-visible="true"]');
        assert.equal(await toast.count(), 0);
        await page.click('button.password');
        const copied = page.getByLabel('Пароль скопирован');
        assert.equal(await copied.count(), 1);
        await page.evaluate(() => {
            navigator.clipboard.writeText = text => new Promise(resolve => {
                window.matchesPassword = text === window.expected;
                window.finishCopy = resolve;
            });
        });
        await checkCopy('.history-list li:nth-child(2) button');
        assert.equal(await copied.count(), 0);
        assert.equal(await toast.count(), 0);
        await page.evaluate(() => window.finishCopy());
        await toast.waitFor();
        assert.match(await toast.textContent(), /Скопировано/);
        await page.evaluate(() => {
            navigator.clipboard.writeText = async () => { throw Error('denied'); };
            document.execCommand = () => false;
        });
        await page.click('button.password');
        assert.match(await toast.textContent(), /Не удалось/);
        assert.equal(await copied.count(), 0);

        for (const outcome of ['success', 'failure', 'exception']) {
            const result = await page.evaluate(async mode => {
                navigator.clipboard.writeText = async () => { throw Error('denied'); };
                let selected = false;
                document.execCommand = command => {
                    const area = document.querySelector('textarea');
                    selected = command === 'copy' && area.value.slice(area.selectionStart, area.selectionEnd) === 'test';
                    if (mode === 'exception') throw Error('unavailable');
                    return mode === 'success';
                };
                return { success: await window.passgen.copy('test'), selected };
            }, outcome);
            assert.deepEqual(result, { success: outcome === 'success', selected: true });
            assert.equal(await page.locator('textarea').count(), 0);
        }
    });
}

for (const name of browsers.length ? browsers : Object.keys(engines)) {
    test(name, { timeout: 90000 }, async t => {
        const endpoint = await getEndpoint(t);
        const url = endpoint;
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
        await page.click('.settings .options:last-child .option:last-child input');
        await page.click('[aria-label="Увеличить длину"]');
        assert.match(await page.text('.strength-text'), /Слабый\s*· 59 бит/);
        await page.click(category(1));
        await page.click(category(2));
        await page.click(category(4));
        await page.click('.settings .options:last-child .option:first-child input');
        for (let i = 0; i < 8; i++) await page.click('[aria-label="Уменьшить длину"]');
        assert.match(await page.text('.strength-text'), /Средний\s*· 60 бит/);
        await page.click('.theme-toggle');
        await page.open(url);
        assert.equal((await page.text('html[data-theme="light"] button.password')).length, 16);
        assert.equal(await page.count('.history-list li'), 0);
    });
}

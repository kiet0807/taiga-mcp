import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { expiredPage, homePage, loginPage, SCRIPT_HASH } from '../src/remote/pages.js';

const PUBLIC_URL = new URL('https://taiga.example.com');

describe('rendered pages', () => {
  it.each([
    ['en', 'Copy', 'Connect', 'What you can ask', 'Other AI apps'],
    ['vi', 'Sao chép', 'Kết nối', 'Bạn có thể hỏi gì', 'Ứng dụng AI khác'],
  ] as const)(
    'renders the %s front page without the header pill and with a labeled main copy button',
    (lang, copyLabel, connectHeading, asksHeading, otherAppsHeading) => {
      const html = homePage(lang, undefined, PUBLIC_URL, lang, true);

      expect(html).toContain(`<html lang="${lang}">`);
      expect(html).toContain('<main class="wide">');
      expect(html).not.toContain('class="pill"');
      expect(html).toContain('<nav class="lang" aria-label="Language">');
      expect(html).toContain(`<h2>${connectHeading}</h2>`);
      expect(html).toContain(`<h2>${asksHeading}</h2>`);
      expect(html).toContain(`<h2>${otherAppsHeading}</h2>`);

      // Primary MCP address snippet gets the prominent styling and visible copy button label.
      expect(html).toContain(
        `<div class="snippet snippet-main"><code id="copy-address">https://taiga.example.com/mcp</code>` +
          `<button type="button" class="copy" data-copy="copy-address" aria-label="${copyLabel}" title="${copyLabel}" hidden>`,
      );
      expect(html).toContain(`<span class="copy-label">${copyLabel}</span></button></div>`);
      expect(html.match(/class="copy-label"/g)).toHaveLength(1);

      // All 7 copy buttons (main address + 6 app snippets) remain present and start hidden.
      const escapedLabel = copyLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      expect(
        html.match(
          new RegExp(
            `<button type="button" class="copy" data-copy="[^"]+" aria-label="${escapedLabel}"`,
            'g',
          ),
        ),
      ).toHaveLength(7);
      expect(html.match(/class="copy"[^>]* hidden>/g)).toHaveLength(7);

      // Inline script hash matches CSP.
      const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? '');
      expect(scripts).toHaveLength(1);
      const hash = `'sha256-${createHash('sha256')
        .update(scripts[0] ?? '')
        .digest('base64')}'`;
      expect(hash).toBe(SCRIPT_HASH);
    },
  );

  it('keeps read-only vs read-write facts on the front page without a header pill', () => {
    const readOnly = homePage('en', 'taiga.acme.example', PUBLIC_URL, undefined, false);
    expect(readOnly).not.toContain('class="pill"');
    expect(readOnly).toContain('<strong>Read-only</strong>');
    expect(readOnly).toContain('taiga.acme.example');

    const readWrite = homePage('vi', undefined, PUBLIC_URL, undefined, true);
    expect(readWrite).not.toContain('class="pill"');
    expect(readWrite).toContain('<strong>Chỉ sửa khi bạn cho phép</strong>');
  });

  it('renders the sign-in and expired pages cleanly with no scripts', () => {
    const login = loginPage({
      lang: 'vi',
      fixedHost: undefined,
      address: '',
      app: 'Claude',
      returnsTo: 'claude.ai',
      request: 'sealed-request',
      operator: { name: 'Acme IT', url: 'mailto:it@acme.example' },
      serverHost: 'taiga.example.com',
      mayWrite: true,
    });
    expect(login).toContain('<main>');
    expect(login).toContain('<h1>Đăng nhập Taiga</h1>');
    expect(login).toContain('<p class="returns">');
    expect(login).toContain('<input type="checkbox" name="write">');
    expect(login).toContain('<p class="note operator">');
    expect(login).toContain('<details class="about">');
    expect(login).toContain('<p class="links">');
    expect(login).not.toMatch(/<script/i);

    const expired = expiredPage('en');
    expect(expired).toContain('<meta name="robots" content="noindex">');
    expect(expired).toContain('<h1>This sign-in page has expired</h1>');
    expect(expired).not.toMatch(/<script/i);
  });

  it('uses clean stylesheet rules without !important, heading gradients, or stale overrides', () => {
    const html = homePage('en', undefined, PUBLIC_URL);
    const css = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? '';

    expect(css).not.toContain('!important');
    expect(css).not.toContain('-webkit-text-fill-color');
    expect(css).not.toContain('background-clip: text');
    expect(css).not.toContain('--grad');
    expect(css).not.toContain('main::before');
    expect(css).not.toContain('.pill');
    expect(css).not.toContain('text-transform: uppercase');

    // Light and dark accent tokens plus responsive layout exist.
    expect(css).toContain('--accent-soft: #eff6ff;');
    expect(css).toContain('--accent-soft: #142c52;');
    expect(css).toContain('main.wide { max-width: 700px; padding: 34px 36px; }');
    expect(css).toContain('@media (max-width: 520px)');

    // .copy[hidden] must follow .snippet-main .copy so no-JS pages still hide the button.
    expect(css.indexOf('.copy[hidden]')).toBeGreaterThan(css.indexOf('.snippet-main .copy'));
  });
});

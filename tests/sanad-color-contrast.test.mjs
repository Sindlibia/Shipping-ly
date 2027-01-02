import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const css = await readFile(new URL('../assets/sanad-design-system.css', import.meta.url), 'utf8');
const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');

function variables(block) {
  return Object.fromEntries([...block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, key, value]) => [key, value.trim()]));
}

function color(hex) {
  assert.match(hex, /^#[\da-f]{6}$/i, `expected a six-digit hex color, got ${hex}`);
  return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(channel =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  );
}

function luminance(hex) {
  const [r, g, b] = color(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

const lightBlock = css.match(/:root\s*\{([^}]+)\}/)?.[1];
const darkBlock = css.match(/body\.dark-mode\s*\{([^}]+)\}/)?.[1];
assert.ok(lightBlock, 'light theme tokens must exist');
assert.ok(darkBlock, 'dark theme tokens must exist');
const themes = { light: variables(lightBlock), dark: variables(darkBlock) };

for (const [name, theme] of Object.entries(themes)) {
  test(`${name} theme has visible borders, readable secondary text, and clear focus indicators`, () => {
    for (const key of ['--border', '--card-bg', '--bg', '--bg-alt', '--text-muted', '--focus-ring']) {
      assert.ok(theme[key], `${name} theme must define ${key}`);
    }
    for (const surface of ['--card-bg', '--bg', '--bg-alt']) {
      assert.ok(contrast(theme['--border'], theme[surface]) >= 3,
        `${name} border against ${surface} must be at least 3:1 (got ${contrast(theme['--border'], theme[surface]).toFixed(2)}:1)`);
    }
    assert.ok(contrast(theme['--text-muted'], theme['--card-bg']) >= 4.5,
      `${name} secondary text on cards must be at least 4.5:1`);
    assert.ok(contrast(theme['--focus-ring'], theme['--card-bg']) >= 3,
      `${name} focus ring on cards must be at least 3:1`);
  });
}

test('homepage search surfaces use shared border and focus tokens in both themes', () => {
  assert.match(css, /#screen-home \.home-main-search\s*\{[^}]*border:\s*1px solid var\(--border\)/s);
  assert.match(css, /#screen-home \.home-main-search \.search-container\s*\{[^}]*border:\s*1px solid var\(--border\)/s);
  assert.match(css, /#screen-home \.home-search-hints span\s*\{[^}]*border:\s*1px solid var\(--border\)/s);
  assert.match(css, /#screen-home \.home-search-market\s*\{[^}]*border:\s*1px solid var\(--border\)/s);
  assert.match(css, /body\.dark-mode #screen-home \.home-main-search\s*\{[^}]*border-color:\s*var\(--border\)/s);
  assert.match(css, /body\.dark-mode #screen-home \.home-search-hints span, body\.dark-mode #screen-home \.home-search-market\s*\{[^}]*border-color:\s*var\(--border\)/s);
  assert.match(css, /body\.dark-mode #screen-home \.home-main-search \.search-container\s*\{[^}]*border-color:\s*var\(--border\)/s);
  assert.match(css, /#screen-home \.home-search-submit:focus-visible[^\n]*outline: 3px solid var\(--focus-ring\)/);
  assert.match(css, /#admin-screen \.admin-action-btn:focus-visible[^\n]*outline: 3px solid var\(--focus-ring\)/);
  assert.match(css, /#screen-product-details button:focus-visible[^\n]*outline: 3px solid var\(--focus-ring\)/);
});

test('HTML references the refreshed design-system stylesheet version', () => {
  assert.match(html, /href="\.\/assets\/sanad-design-system\.css\?v=17"/);
});

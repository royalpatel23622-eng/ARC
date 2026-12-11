import { describe, expect, it } from 'vitest';

function hexToRelativeLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;

  const toLinear = (c: number) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);

  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = hexToRelativeLuminance(hexA);
  const l2 = hexToRelativeLuminance(hexB);
  const bright = Math.max(l1, l2);
  const dark = Math.min(l1, l2);
  return (bright + 0.05) / (dark + 0.05);
}

describe('ARC 4-Color Editorial Palette WCAG AA Contrast', () => {
  it('ensures Charcoal (#222222) and Warm Ivory (#FAF3E1) / Soft Sand (#F5E7C6) exceed WCAG AAA', () => {
    expect(contrastRatio('#FAF3E1', '#222222')).toBeGreaterThan(14);
    expect(contrastRatio('#F5E7C6', '#222222')).toBeGreaterThan(12.5);
  });

  it('ensures Charcoal (#222222) ink on ARC Orange (#FF6D1F) meets WCAG AA >= 4.5', () => {
    expect(contrastRatio('#FF6D1F', '#222222')).toBeGreaterThanOrEqual(4.5);
  });

  it('ensures Dark Charcoal theme derived text & status tokens meet WCAG AA >= 4.5 on #222222', () => {
    expect(contrastRatio('#ADA38D', '#222222')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#52AD76', '#222222')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#E0A73B', '#222222')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#E46C64', '#222222')).toBeGreaterThanOrEqual(4.5);
  });

  it('ensures Light Warm Ivory / Sand theme derived text & status tokens meet WCAG AA >= 4.5 on #F5E7C6', () => {
    expect(contrastRatio('#423E36', '#F5E7C6')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#615A4B', '#F5E7C6')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#A93D04', '#F5E7C6')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#246840', '#F5E7C6')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#8B5608', '#F5E7C6')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#A62A24', '#F5E7C6')).toBeGreaterThanOrEqual(4.5);
  });
});

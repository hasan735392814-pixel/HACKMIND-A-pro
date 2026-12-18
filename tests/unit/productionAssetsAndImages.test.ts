import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const rootDir = process.cwd();
const srcDir = path.join(rootDir, 'src');

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectSourceFiles(full));
    } else if (/\.(ts|tsx|html)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe('Application-Wide Static Image & Asset Bundling Audit', () => {
  it('never references unbundled literal /src/assets/ paths in src or index.html', () => {
    const files = [...collectSourceFiles(srcDir), path.join(rootDir, 'index.html')];
    const offending: string[] = [];
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      if (content.includes('/src/assets/')) {
        offending.push(path.relative(rootDir, file));
      }
    }
    expect(offending).toEqual([]);
  });

  it('uses Neural Crystal vector and holographic visual assets cleanly in LandingPage.tsx without legacy unbundled asset strings', () => {
    const landingCode = fs.readFileSync(path.join(srcDir, 'pages', 'LandingPage.tsx'), 'utf8');
    expect(landingCode).toContain('HolographicBrainVisual');
    expect(landingCode).toContain('HybridAINodeVisual');
    expect(landingCode).toContain('EvidenceAuditCrystalVisual');
    expect(landingCode).toContain('<BrandLogo');
    expect(landingCode).not.toContain('/src/assets/');
  });
});

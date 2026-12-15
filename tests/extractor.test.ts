// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { extractCandidates } from '../src/content/extractor';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';

describe('DOM content extractor', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('extracts articles, links, captioned images, and videos without nested duplication', () => {
    document.body.innerHTML = `
      <nav><a href="/home">Navigation link that is quite long and should be ignored completely</a></nav>
      <main>
        <article id="post-1">
          <h2>Ragebait headline inside an article card</h2>
          <p>Everyone is furious about this sensational story designed to make you mad today!</p>
        </article>

        <figure id="fig-1">
          <img src="https://example.com/scene.jpg" alt="Disturbing dramatic protest scene at night" />
          <figcaption>Tense standoff downtown</figcaption>
        </figure>

        <video id="vid-1" aria-label="Terrifying storm footage breaking news clip" poster="https://example.com/poster.jpg"></video>

        <div id="link-wrap">
          <a id="link-1" href="https://example.com/doom">Breaking warning: why everything is going to collapse next month</a>
        </div>

        <p id="standalone-p">This standalone paragraph discusses a calm woodworking project built over several weekends.</p>

        <div contenteditable="true">
          <p>Drafting a personal reply inside an editable text box should never be scanned or blurred.</p>
        </div>
      </main>
    `;

    const candidates = extractCandidates(document.body, DEFAULT_SETTINGS, 'example.com');
    const ids = candidates.map((c) => c.element.id);
    const kinds = new Map(candidates.map((c) => [c.element.id, c.unit.kind]));

    expect(ids).toContain('post-1');
    expect(ids).toContain('fig-1');
    expect(ids).toContain('vid-1');
    expect(ids).toContain('link-1');
    expect(ids).toContain('standalone-p');

    // Children inside post-1 (h2, p) must NOT be extracted again as separate units
    expect(candidates.length).toBe(5);

    expect(kinds.get('post-1')).toBe('text');
    expect(kinds.get('fig-1')).toBe('image');
    expect(kinds.get('vid-1')).toBe('video');
    expect(kinds.get('link-1')).toBe('link');
    expect(kinds.get('standalone-p')).toBe('text');

    // Re-running extractor on same DOM yields 0 duplicates
    const secondPass = extractCandidates(document.body, DEFAULT_SETTINGS, 'example.com');
    expect(secondPass).toHaveLength(0);
  });

  it('respects scanTypes toggles', () => {
    document.body.innerHTML = `
      <a id="l1" href="https://example.com/a">A long standalone link headline that normally qualifies for scanning</a>
      <p id="p1">A long standalone paragraph that normally qualifies for text scanning on any site.</p>
    `;

    const candidates = extractCandidates(
      document.body,
      {
        ...DEFAULT_SETTINGS,
        scanTypes: { text: true, links: false, images: false, videos: false },
      },
      'example.com',
    );

    expect(candidates.map((c) => c.element.id)).toEqual(['p1']);
  });
});

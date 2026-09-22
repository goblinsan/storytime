import { describe, expect, it } from 'vitest';
import { renderPdf, rendersInFlight } from '../pdf.js';

describe('one render per print view at a time', () => {
  it('shares a render between requests for the same sheets, and counts what is in flight', async () => {
    let renders = 0;
    const render = async () => { const n = (renders += 1); await new Promise((r) => setTimeout(r, 20)); return Buffer.from(`%PDF-${n}`); };
    const a = renderPdf('http://x/print?a', { render });
    const b = renderPdf('http://x/print?a', { render });
    const c = renderPdf('http://x/print?b', { render });
    expect(rendersInFlight()).toBe(2);
    const [ra, rb, rc] = await Promise.all([a, b, c]);
    expect(renders).toBe(2);
    expect(ra).toBe(rb);
    expect(rc.toString()).not.toBe(ra.toString());
    expect(rendersInFlight()).toBe(0);
    // Once done, the same sheets render afresh.
    await renderPdf('http://x/print?a', { render });
    expect(renders).toBe(3);
  });

  it('lets a failed render go, so the next request tries again', async () => {
    let tries = 0;
    const render = async () => { tries += 1; throw new Error('no browser'); };
    await expect(renderPdf('http://x/print?fail', { render })).rejects.toThrow('no browser');
    await expect(renderPdf('http://x/print?fail', { render })).rejects.toThrow('no browser');
    expect(tries).toBe(2);
    expect(rendersInFlight()).toBe(0);
  });
});

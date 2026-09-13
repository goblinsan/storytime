import { describe, expect, it } from 'vitest';
import { mediaUrl } from '../mediaUrl';

describe('where a stored picture is fetched from', () => {
  it('puts the deployed base in front of a picture Contesora serves itself', () => {
    expect(mediaUrl('/media-files/f2c006ce4b51f1dc.png', '/storytime/')).toBe('/storytime/media-files/f2c006ce4b51f1dc.png');
    expect(mediaUrl('/reference/characters/lyra.png', '/storytime/')).toBe('/storytime/reference/characters/lyra.png');
  });

  it('changes nothing at the root, where a workstation serves it', () => {
    expect(mediaUrl('/media-files/a.png', '/')).toBe('/media-files/a.png');
  });

  it('leaves addresses that are already whole alone', () => {
    expect(mediaUrl('/storytime/media-files/a.png', '/storytime/')).toBe('/storytime/media-files/a.png');
    expect(mediaUrl('http://render.example/view?filename=x.png', '/storytime/')).toBe('http://render.example/view?filename=x.png');
    expect(mediaUrl('//cdn.example/x.png', '/storytime/')).toBe('//cdn.example/x.png');
    expect(mediaUrl('data:image/png;base64,AAAA', '/storytime/')).toBe('data:image/png;base64,AAAA');
    expect(mediaUrl(undefined, '/storytime/')).toBe('');
  });
});

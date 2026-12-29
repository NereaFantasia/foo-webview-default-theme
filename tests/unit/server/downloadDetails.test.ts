import { describe, expect, it, vi } from 'vitest';
import { startDownloadDetails } from '../../../src/server/downloadDetails.ts';
import { readMusicAbout } from '../../../src/server/musicFacts.ts';

describe('已下载曲目附带资料客户端', () => {
  it('读写附带资料并校验应答格式', async () => {
    const about = readMusicAbout({ bpm: 120, locale: 'en' });
    const request = vi.fn<(path: string, body: unknown, options?: unknown) => Promise<unknown>>(
      async (path) => {
        if (path === '/download-details/get') return { details: { about, facts: null } };
        return { success: true };
      },
    );
    const client = startDownloadDetails({ request });
    const ref = { platform: 'am', id: '10' } as const;
    await client.put(ref, { about, facts: null });
    expect(request).toHaveBeenCalledWith(
      '/download-details/put',
      { ref, details: { about, facts: null } },
      expect.objectContaining({ timeoutMs: 5000 }),
    );
    expect(await client.get(ref)).toEqual({ about, facts: null });

    request.mockResolvedValueOnce({ details: null });
    expect(await client.get(ref)).toBeNull();

    request.mockResolvedValueOnce({ details: { about: 'not-an-object', facts: null } });
    await expect(client.get(ref)).rejects.toThrow();
  });
});

import { describe, expect, it } from 'vitest';
import { newestFirst, orderAlbums } from '../../../../src/library/artists/albumOrder.ts';
import { albumRow } from '../../../fixtures/libraryRows.ts';

const identity = (album: ReturnType<typeof albumRow>) => album;

describe('newestFirst', () => {
  it('年份新的在前，没写年份的排最后，同一年保持原来的先后', () => {
    const albums = [
      albumRow('Old', 'X', { year: '2001' }),
      albumRow('Undated', 'X', { year: '' }),
      albumRow('New A', 'X', { year: '2010' }),
      albumRow('New B', 'X', { year: '2010' }),
    ];
    expect(newestFirst(albums, identity).map((album) => album.name)).toEqual([
      'New A',
      'New B',
      'Old',
      'Undated',
    ]);
    expect(albums[0]?.name).toBe('Old');
  });
});

describe('orderAlbums', () => {
  const albums = [
    albumRow('Mid', 'X', { year: '2005' }),
    albumRow('Undated', 'X', { year: '' }),
    albumRow('Old', 'X', { year: '1999' }),
    albumRow('New', 'X', { year: '2020' }),
  ];
  const names = (field: 'year' | 'name', descending: boolean) =>
    orderAlbums(albums, identity, field, descending).map((album) => album.name);

  it('年份升序时没写年份的仍排最后', () => {
    expect(names('year', false)).toEqual(['Old', 'Mid', 'New', 'Undated']);
  });

  it('按名称排序时年份不影响次序，方向照选择', () => {
    expect(names('name', false)).toEqual(['Mid', 'New', 'Old', 'Undated']);
    expect(names('name', true)).toEqual(['Undated', 'Old', 'New', 'Mid']);
  });
});

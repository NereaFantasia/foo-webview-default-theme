import { describe, expect, it } from 'vitest';
import { isPublicAddress } from '../../music/upstreamOpen.ts';

describe('区分公网与内网地址', () => {
  it.each([
    ['8.8.8.8', true],
    ['198.18.0.63', true],
    ['2001:4860:4860::8888', true],
    ['127.0.0.1', false],
    ['10.1.2.3', false],
    ['172.20.0.1', false],
    ['192.168.1.1', false],
    ['100.64.0.1', false],
    ['169.254.1.1', false],
    ['0.0.0.0', false],
    ['224.0.0.1', false],
    ['::1', false],
    ['::', false],
    ['fe80::1', false],
    ['fd00::1', false],
    ['::ffff:127.0.0.1', false],
    ['::ffff:192.168.1.1', false],
    ['music.126.net', false],
  ])('%s → %s', (address, expected) => {
    expect(isPublicAddress(address)).toBe(expected);
  });
});

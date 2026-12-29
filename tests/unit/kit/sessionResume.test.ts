import { describe, expect, it } from 'vitest';
import { reloadRecord, type ReloadRecordEnv } from '../../../src/kit/sessionResume.ts';

function memory(reloaded: boolean) {
  const values = new Map<string, string>();
  const env: ReloadRecordEnv = {
    storage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => void values.set(key, value),
      removeItem: (key) => void values.delete(key),
    },
    reloaded: () => reloaded,
  };
  return { values, env };
}

describe('reloadRecord', () => {
  it('重载打开时交出上一页写的记录，只交一次', () => {
    const { values, env } = memory(true);
    reloadRecord('k', env).put('saved');
    const record = reloadRecord('k', env);
    expect(record.take()).toBe('saved');
    expect(record.take()).toBeNull();
    expect(values.size).toBe(0);
  });

  it('不是重载打开的（切换模板、导航）：不交出记录，照样删掉', () => {
    const { values, env } = memory(false);
    values.set('k', 'saved');
    expect(reloadRecord('k', env).take()).toBeNull();
    expect(values.size).toBe(0);
  });

  it('存储被禁或写满：读答 null，写不抛', () => {
    const broken: ReloadRecordEnv = {
      storage: {
        getItem: () => {
          throw new Error('denied');
        },
        setItem: () => {
          throw new Error('full');
        },
        removeItem: () => {},
      },
      reloaded: () => true,
    };
    const record = reloadRecord('k', broken);
    expect(() => record.put('x')).not.toThrow();
    expect(record.take()).toBeNull();
    expect(reloadRecord('k', { storage: null, reloaded: () => true }).take()).toBeNull();
  });
});

import { createContext } from 'react';
import type { SongDeps } from './songSession.ts';

/** 声音数据与取词由 `app/` 接进来 */
export const SongContext = createContext<SongDeps | null>(null);

import { createContext, type ReactNode } from 'react';

/** 「常规」里的媒体库缓存卡：卡片由装配层放进来，设置页不认识媒体库镜像 */
export const LibraryMirrorSettingsContext = createContext<ReactNode>(null);

/** 「常规」里「应用」之后的媒体库一节（小节标题与卡片），同样由装配层放进来 */
export const LibrarySectionSettingsContext = createContext<ReactNode>(null);

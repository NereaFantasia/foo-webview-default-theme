import { createContext, type ReactNode } from 'react';

/** 「更新」分区的内容：由装配层放进来，设置页不认识更新服务 */
export const UpdateSettingsContext = createContext<ReactNode>(null);
/** 「关于」的诊断信息里本地服务的一行，同样由装配层放进来 */
export const BackendStatusContext = createContext<ReactNode>(null);

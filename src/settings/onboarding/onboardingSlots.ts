import { createContext, type ReactNode } from 'react';

// 引导里由装配层放进来的几块：它们用到的服务属于别的业务，引导不直接引用

/** 第 3 步的更新方式与主题更新卡 */
export const OnboardingUpdateContext = createContext<ReactNode>(null);

/** 第 4 步的本地服务状态与在线音乐模块 */
export const OnboardingModulesContext = createContext<ReactNode>(null);

/** 第 4 步的在线艺人简介开关 */
export const OnboardingBiographyContext = createContext<ReactNode>(null);

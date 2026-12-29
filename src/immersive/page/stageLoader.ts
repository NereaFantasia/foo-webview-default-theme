/**
 * Coverflow 舞台连同三维渲染库按需加载。指着或聚焦 Coverflow 键时先加载好，进入模式那一下就能同步挂上，
 * 平面样式的临时封面赶得上入场的视图过渡；没先加载的那一次走 `Suspense`，临时封面赶不上，封面淡入
 */
type StageModule = typeof import('./JewelCaseStage.tsx');

let loaded: StageModule | null = null;
let loading: Promise<StageModule> | null = null;

export function loadStage(): Promise<StageModule> {
  loading ??= import('./JewelCaseStage.tsx').then((module) => (loaded = module));
  return loading;
}

/** 用户按下入口时开始读模型，不等待解码就切换视图。预读失败由挂载时的正常读取重试 */
export function prepareStageModel(): void {
  void loadStage()
    .then((stage) => stage.loadCaseModel())
    .catch(() => undefined);
}

/** 已经加载好的舞台模块，还没有时为 null */
export const loadedStage = (): StageModule | null => loaded;

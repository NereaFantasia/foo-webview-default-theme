/** 轮询链接完成状态的间隔（毫秒），约一帧 */
const POLL_MS = 16;

/**
 * 等这几个程序编译、链接完成，之后再查链接结果、uniform 与 attribute 位置
 *
 * 链接没走完就查询，GPU 进程会停下来等编译。首次编译一等就是几百毫秒，这期间整页交不出帧。
 * 有 `KHR_parallel_shader_compile` 时按帧轮询完成状态，不让 GPU 进程停等；没有这个扩展时立即兑现，
 * 之后的查询照旧同步等待。上下文丢失时也立即兑现，由调用方查链接结果时处理
 */
export async function linkSettled(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  programs: readonly WebGLProgram[],
): Promise<void> {
  const parallel = gl.getExtension('KHR_parallel_shader_compile');
  if (!parallel) return;
  const done = (program: WebGLProgram): boolean =>
    gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR) === true;
  while (!gl.isContextLost() && !programs.every(done)) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

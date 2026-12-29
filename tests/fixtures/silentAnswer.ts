/** 音频路由答的是代替打不开的曲目的静音 */
export const isSilent = async (answer: Response | Promise<Response>): Promise<boolean> => {
  const { status, headers } = await answer;
  return status === 200 && headers.get('content-type') === 'audio/wav';
};

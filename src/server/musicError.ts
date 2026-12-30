import type { MusicFailureCode } from './musicProtocol.ts';

const MESSAGES: Readonly<Record<MusicFailureCode, string>> = {
  'invalid-request': '音乐请求无效',
  'not-configured': '尚未配置音源服务',
  'not-installed': '尚未安装提供这个平台的模块',
  'invalid-config': '音源服务配置无效',
  'catalog-unavailable': '无法读取或保存在线曲目记录',
  'track-missing': '未找到曲目记录，请重新搜索',
  'not-found': '音源里没有这张专辑、这个歌单或这位艺人',
  cancelled: '音乐请求已取消',
  timeout: '音源服务请求超时',
  authentication: '音源服务需要认证',
  'reauth-required': '音源平台要求重新登录',
  'terms-required': '音源平台要求先接受服务条款',
  'upstream-unavailable': '音源服务请求失败',
  'rate-limited': '音源服务提示请求过于频繁',
  'license-refused': '播放许可未通过，设备数量可能已达上限',
  'invalid-upstream': '音源服务返回的数据无法识别',
  unplayable: '未取得可用的播放地址',
  'audio-too-large': '音频超过模块的大小限制',
  'no-compatible-audio': '未找到兼容的音频格式',
  'membership-required': '需要会员才能播放',
  'unblock-missing': '第三方来源也没有这首曲目',
  'settings-unavailable': '无法保存音乐设置',
  'source-rejected': '这份音源脚本无法导入',
  'favorites-full': '本地收藏已满，先取消一些再收',
  'verification-required': '音源平台要求安全验证',
  unsupported: '音源不支持这项操作',
};

/** 失败应答的 HTTP 状态；未列出的错误码答 503 */
const HTTP_STATUS: Partial<Record<MusicFailureCode, number>> = {
  'invalid-request': 400,
  'not-found': 404,
  'rate-limited': 429,
  'favorites-full': 409,
  unsupported: 501,
  timeout: 504,
};

export function httpStatus(code: MusicFailureCode): number {
  return HTTP_STATUS[code] ?? 503;
}

export class MusicError extends Error {
  /** `detail` 是上游失败应答的 JSON 正文，没读到或不是 JSON 时没有 */
  constructor(
    readonly code: MusicFailureCode,
    readonly detail?: unknown,
  ) {
    super(MESSAGES[code]);
  }
}

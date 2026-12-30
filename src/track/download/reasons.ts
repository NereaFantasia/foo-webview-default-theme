// 失败与停下的原因的文案键

import type { MessageKey } from '../../i18n/en.ts';
import type { MusicFailureCode } from '../../server/musicProtocol.ts';
import type { DownloadReason } from './records.ts';

const KEYS: Partial<Readonly<Record<DownloadReason, MessageKey>>> = {
  'membership-required': 'download.reason.membership',
  preview: 'download.reason.preview',
  'not-found': 'download.reason.notFound',
  'track-missing': 'download.reason.notFound',
  unplayable: 'download.reason.unplayable',
  'audio-too-large': 'download.reason.tooLarge',
  'no-compatible-audio': 'download.reason.noFormat',
  'invalid-upstream': 'download.reason.notAudio',
  timeout: 'download.reason.network',
  'upstream-unavailable': 'download.reason.network',
  'license-refused': 'download.reason.license',
  'settings-unavailable': 'download.reason.settings',
  unsupported: 'download.reason.unsupported',
  'tag-failed': 'download.reason.tag',
  'path-too-long': 'download.reason.path',
  'replace-failed': 'download.reason.replace',
};

export const reasonKey = (reason: DownloadReason | undefined): MessageKey =>
  (reason && KEYS[reason]) ?? 'download.reason.other';

const STOPS: Partial<Readonly<Record<MusicFailureCode, MessageKey>>> = {
  authentication: 'download.stop.authentication',
  'rate-limited': 'download.stop.rateLimited',
  'verification-required': 'download.stop.verification',
  'not-installed': 'download.stop.notInstalled',
  'license-refused': 'download.stop.licenseRefused',
  'membership-required': 'download.stop.membership',
  'settings-unavailable': 'download.stop.settings',
};

/** 一个平台的下载为什么停下，整句，带参数 `platform` */
export const stopKey = (code: MusicFailureCode): MessageKey =>
  STOPS[code] ?? 'download.stop.rateLimited';

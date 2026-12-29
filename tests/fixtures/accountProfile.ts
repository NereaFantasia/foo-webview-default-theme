import type { MusicAccountProfile } from '../../src/server/musicAccount.ts';

/** 一份用到资料各部分的账号资料：连签、按日与每日奖励三种任务，图片与字形两种徽章 */
export const ACCOUNT_PROFILE: MusicAccountProfile = {
  avatar: 'https://cdn.example.test/avatar.jpg',
  nickname: '测试用户',
  badges: [
    {
      kind: 'glyph',
      font: 'https://cdn.example.test/level.woff2',
      glyph: '',
      label: 'LV6',
    },
    { kind: 'image', src: 'https://cdn.example.test/vip.png', label: '会员' },
  ],
  meta: 'Lv.10',
  background: { src: 'https://cdn.example.test/bg.jpg', layout: 'hero' },
  stats: [
    { label: '关注', value: '61' },
    { label: '粉丝', value: '22' },
  ],
  tags: [
    { text: '签名', accent: false },
    { text: '晨起DJ师', accent: true },
  ],
  level: {
    badge: { kind: 'image', src: 'https://cdn.example.test/s7.png', label: 'S7' },
    title: '乐力等级',
    detail: '乐力值 26812',
    progress: { from: 'S7', to: 'S8', ratio: 0.3 },
    note: '再得 11688 乐力值升到 S8',
  },
  tasksTitle: '每日签到',
  tasks: [
    {
      id: 'daily',
      title: '已连签 2 天',
      detail: [
        { text: '再签 ', accent: false },
        { text: '1', accent: true },
        { text: ' 天可领奖', accent: false },
      ],
      progress: {
        kind: 'streak',
        nodes: [
          { label: '1天', tag: null },
          { label: '3天', tag: null },
          { label: '7天', tag: null },
          { label: '28天', tag: 'VIP' },
        ],
        reached: 1,
        fill: 0.22,
      },
      action: { label: '签到', doneLabel: '已签到', done: false },
    },
    {
      id: 'vip',
      title: '黑胶乐签',
      detail: [{ text: '今日可得 3 成长值', accent: false }],
      progress: {
        kind: 'days',
        days: [
          { label: '7日', done: true, today: false },
          { label: '今天', done: false, today: true },
        ],
      },
      action: { label: '打卡', doneLabel: '已打卡', done: false },
    },
    {
      id: 'watch',
      title: '每日观看',
      detail: [],
      progress: {
        kind: 'reward',
        value: '5',
        done: true,
        caption: '5 经验已到手',
        color: '#23ade5',
      },
      action: null,
    },
  ],
  rows: [
    { label: '用户 ID', detail: null, value: '26652967', badge: null, copy: true },
    {
      label: '大会员',
      detail: '2026 年 1 月 21 日已到期',
      value: null,
      badge: { kind: 'image', src: 'https://cdn.example.test/vip.png', label: '大会员' },
      copy: false,
    },
  ],
};

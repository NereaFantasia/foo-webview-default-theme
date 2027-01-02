/**
 * 设置项与其选项名用到的汉字，按不带声调的拼音列出。多音字在每个读音下各列一次；ü 写作 v，也收 u 的写法。
 * 设置文案用到新的汉字时补在对应的音节后面
 */
const SYLLABLES = `
an安按暗 bai白 ban板版 bao包饱保宝 bei贝备背 ben本 bi闭蔽比哔 bian边变 biao标表 bie别 bing并 bo波播 bu补不步部
cai材菜 cang藏 cao操 ce侧测 cha查 chang常场唱长 che撤 chen沉 cheng程 chi持 chong冲重 chu出除础处 chuan串 chuang窗 chun纯
ci词次 cong从 cou凑 cun存 da打大 dai带代 dan单弹淡 dang当 dao到道导 de的地 deng登 di地底第 dian点 diao调 die叠 ding顶定
dong动 du读度渡杜 duan短段断 dui队对 duo多 er耳 fa发法 fan翻反范 fang方放 fei非 fen分粉份 feng封 fu服浮符复 gai改
gan感 gang刚 gao高 ge歌格隔 gen跟 geng更 gou狗构 guan关观管 guang光 gui归规轨 gun滚 guo果过 hai还 han含韩
hang行 hao好号 he合和盒 heng衡 hou后 hu糊 hua化画 huan缓换还 huang簧 hui恢回 hun混 huo活或 ji基激即辑脊计记机击 jia加夹
jian间减检简件建渐键 jiao角脚校教 jie接节结捷解介界 jin金仅紧进浸 jing景静 ju居局句距 jun均 kai开 ke颗可刻 kong空控
kou口 ku库酷 kuai块快 kuan宽 kuang框 kui馈 la拉 lai来 lan栏览 le乐 li离理立粒哩 lian连链 liang亮量 lie列
liu浏流留 lu录路律率绿 lue略 luo络 lv律率绿 lve略 mei没媒每 mi密迷 mian面眠 miao描秒 ming名明命 mo模磨默 mu模目幕
nei内 neng能 ni尼你 niu钮 nong浓 pai拍 pan盘 pei配 pian偏片 pin频 ping平评屏 pu谱 qi齐其启起器 qian签前浅
qiang强 qing青轻清 qu区曲取渠 quan权全 que确 ran染 ren人认 ri日 rong容 rou柔 ru入 ruo弱 san三 se色
sha砂 shan山闪 shang上 she设 shen深 sheng声剩 shi时识使始示式视 shou收手首 shu输属术 shuai衰率 shuang双 shui睡 sou搜
su速 sui随 suo缩索锁 ta他 tai台态钛 tan弹 ti提题体替 tiao条跳调 ting听停 tong同统 tou头投透 tu图
tui退 tuo托 wai外 wan完 wang网 wei围为未位 wen文纹问 wu无务 xi析息系 xia下 xian先显线限 xiang相项响 xiao消销小效校
xie谢写 xin新信 xing行形醒性 xu许续 xuan悬选渲 ya雅压 yan言颜 yang样扬 yao钥 ye页 yi一移已义艺译易益
yin阴音隐 ying影 yong用 you优有右 yu于余与语预域 yuan原圆源远 yue乐 yun晕云运 zai在载 zan暂 ze择
zeng增 zhan展 zhang章长账张 zhao照罩找 zhe遮 zhen帧诊 zheng整正 zhi纸志质致置址制智 zhong中终重 zhu逐主珠 zhuan专转
zhuang装 zhuo桌 zi字自 zong总 zu阻组 zui最 zuo左作做
`;

const READINGS = new Map<string, string[]>();
for (const [, syllable = '', characters = ''] of SYLLABLES.matchAll(/([a-z]+)(\P{ASCII}+)/gu)) {
  for (const character of characters) {
    READINGS.set(character, [...(READINGS.get(character) ?? []), syllable]);
  }
}

/** 字表里有没有这个汉字 */
export function hasPinyin(character: string): boolean {
  return READINGS.has(character);
}

/** 从 `characters[at]` 起逐字匹配 `query`。每个字匹配整个音节，`initials` 为真时也可以只匹配首字母；最后一个音节可以不完整 */
function reads(
  characters: readonly string[],
  at: number,
  query: string,
  initials: boolean,
): boolean {
  const character = characters[at];
  if (character === undefined) return false;
  return (READINGS.get(character) ?? [character]).some(
    (syllable) =>
      syllable.startsWith(query) ||
      (query.startsWith(syllable) &&
        reads(characters, at + 1, query.slice(syllable.length), initials)) ||
      (initials &&
        query.startsWith(syllable.charAt(0)) &&
        reads(characters, at + 1, query.slice(1), initials)),
  );
}

const HAN = /\p{Script=Han}/u;

/**
 * `query` 能不能按拼音匹配 `text` 中连续的几个字，可以从任意一个汉字或单词的开头开始。`full` 是全拼，
 * `initials` 是首字母或两者混用。`query` 是小写字母
 */
export function matchPinyin(text: string, query: string): 'full' | 'initials' | null {
  if (!HAN.test(text)) return null;
  const characters = [...text.toLowerCase()].filter((character) => /[\p{L}\p{N}]/u.test(character));
  const starts = characters.flatMap((character, at) =>
    HAN.test(character) || HAN.test(characters[at - 1] ?? '一') ? [at] : [],
  );
  const matches = (initials: boolean) =>
    starts.some((at) => reads(characters, at, query, initials));
  return matches(false) ? 'full' : matches(true) ? 'initials' : null;
}

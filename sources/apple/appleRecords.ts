import {
  isInteger,
  isRecord,
  MV_TRACK_PREFIX,
  mvTrackRef,
  REVISION_LIMIT,
  type MusicAlbum,
  type MusicAlbumCredit,
  type MusicAlbumKind,
  type MusicAlbumSubType,
  type MusicArtist,
  type MusicArtistCredit,
  type MusicPlaylist,
  type MusicPlaylistKind,
  type MusicQuality,
  type MusicRef,
  type MusicTrack,
  isHttpUrl,
  type MusicMotion,
} from '../../src/server/musicObjects.ts';
import type { MusicShelfItem, MusicStation } from '../../src/server/musicPersonal.ts';
import {
  MUSIC_NOTES_LIMIT,
  MUSIC_RELATED_LIMIT,
  type MusicAlbumAbout,
} from '../../src/server/musicProtocol.ts';
import type { MusicSourceBrand } from '../../src/server/musicSource.ts';
import {
  MUSIC_VIDEO_DESCRIPTION_LIMIT,
  MUSIC_VIDEO_TAG_LIMIT,
  type MusicVideoInfo,
} from '../../src/server/musicVideo.ts';

/** Apple Music 的来源包平台码；与后端 `MUSIC_PLATFORMS` 中的 `am` 对应 */
export const APPLE_PLATFORM = 'am' as const;
/** 原生设备登录支持 AAC 256（高）、ALAC 无损（≤48 kHz）与 ALAC Hi-Res（≤192 kHz） */
export const APPLE_QUALITY: MusicQuality = '320k';
export const APPLE_QUALITIES: readonly MusicQuality[] = ['320k', 'flac', 'flac24bit'];
export const APPLE_BRAND: MusicSourceBrand = {
  color: '#fa233b',
  logo: 'https://music.apple.com/assets/favicon/favicon-180.png',
  lossless: {
    viewBox: '0 0 613 386',
    path: 'M366.7 375.5C363 371.5 358.7 367.5 354.5 363.9C346.1 365.6 337.8 367.4 329.5 363.7C262.9 334.2 242.4 63.7 149.5 9.5C134.1 0.5 115.2 -1.9 97.9 2.5C91.7 4.1 85.4 6.1 79.9 9.5C33.9 37.7 17.4 125.4 7.9 174.5C6.7 181 0.1 216.4 0.4 220.5C0.5 221.5 0.8 222.8 1.4 223.5C3.4 225.8 4.9 224.7 7.5 224.8C8.3 223.9 9 223.7 9.5 222.5C11.3 218.2 13.3 195.6 14.5 189C22.5 142.7 40.7 58.1 80.5 29C184 -46.7 192.9 366.3 320.5 385.1C335 387.2 355.4 385.3 366.7 375.5ZM450.4 375.5C446.8 371.5 442.5 367.8 438.5 364C427.7 365.2 421.2 368.1 410.5 362.1C340.4 323.2 320.7 18.9 210.5 1C196.4 -1.3 181.3 0.9 168.5 7C167.4 7.6 165.4 8.2 164.5 9C164.1 9.4 164.1 10.1 163.7 10.5C167.4 14.4 171.5 18.2 175.5 21.8C184 20.6 192.1 18.5 200.5 22.2C273 54.2 292.1 367.2 403.5 385C418.5 387.5 438.6 385.6 450.4 375.5ZM610.5 160.7C607.5 161.2 606 160.3 604.4 163.5C603.6 165.3 597.9 206.3 596.8 212.5C588.9 255.6 569 332.8 530.9 358.5C524.8 362.6 517.9 365.8 510.5 366C498.3 366.3 488.3 359.6 480.5 350.6C446.2 310.6 417.1 189.8 396.5 135.6C383.2 100.5 368.8 63.6 344.5 34.4C335.4 23.5 324.8 12.1 311.5 6.3C307.9 4.7 304.2 3.7 300.5 2.6C282.9 -2.8 263.4 0.9 247.4 9.5C250.1 14.2 255.2 18.2 259.5 21.8C268 20.6 276.1 18.4 284.5 22.2C351.9 53 371.6 324.7 466.5 378C479.6 385.4 494.8 387.2 509.5 385C571.6 375.9 591.4 281.9 602 231.5C605.2 216.2 607.9 201 610.3 185.5C611.1 180.2 612.5 174.9 612.9 169.5C613.3 163.2 613.7 164.5 610.5 160.7ZM223.4 57.5C221.8 53.2 219.4 47.8 215.4 45.5C211.3 51.5 207.7 58.6 205.7 65.5C207.7 69.8 209.5 74.4 212.5 77.8C216.7 71.5 219.9 64.3 223.4 57.5ZM139.6 57.5C138.6 54.3 136.4 48.6 133.4 46.5C132.8 46.1 132.1 46 131.5 45.6C106.4 88.7 95.5 149.4 87.7 198.5C86.4 206.6 82.9 216.2 85.5 224C90.8 225.6 92.8 225.6 94 219.5C96.4 207.2 97.2 193.8 99.5 181.2C107.6 136.3 118.7 98 139.6 57.5ZM178.5 158C176.8 166.5 166.9 216.8 168 221.5C168.4 223.4 169.2 223.6 170.5 224.9C173.1 224.7 174.1 225.5 176.3 223.5C177.7 222.2 177.4 220.1 177.7 218.5C178.3 215 184.6 174 184.6 173.5C184.5 171.8 181.3 160.2 180.5 159.1C179.9 158.2 178.9 158.5 178.5 158ZM444.5 161.5C441.6 160.9 439.6 159.8 437.5 162.7C435.6 165.3 432.8 193 431.9 198.5C431.2 202.9 429.1 208 429.2 212.5C429.4 217.2 433.1 224.4 434.5 229.1C436.7 223.8 446.8 170.2 446.2 165.5C446 163.7 445.2 163.1 444.5 161.5ZM527.5 161C526.8 161 526.2 160.7 525.5 160.7C523 160.5 521.9 161.4 520.7 163.5C519.6 165.5 516 196.2 515.1 201.5C508.9 236.3 500.5 272.1 486.4 304.5C482.7 313 477.7 321.1 474.1 329.5C475.5 331.9 478.5 338.1 480.5 339.6C481.1 340.1 482 340 482.5 340.5C506 302.8 518 237.6 525.3 193.5C526.2 188.1 530.7 167.5 529.6 163.5C529.3 162.4 528.2 161.8 527.5 161ZM408.3 320.5C407.1 317.7 404.7 310.4 402.5 308.5C402.2 308.3 401.2 308.6 401.2 308.5C397.4 314.8 393.9 321.9 390.6 328.5C392.3 332.7 394.7 336.5 397.5 340.3C398 339.8 398.9 339.9 399.4 339.5C401.5 338 407.3 323.4 408.3 320.5Z',
  },
  // 上下各留一点空：图形是实心的，占满高度会显得比无损的波形大
  lossy: {
    viewBox: '0 0 900 875',
    path: 'M303.3233,824.7663C49.4166,632.7343-53.8431,383.682,26.9785,215.0306C129.621,0.8454,505.5394,4.5692,900,171.8304l-0.0005,51.3195C528.4957,73.7881,236.7076,89.261,161.8008,259.3755c-70.279,159.6048,41.9483,380.5191,290.2694,565.3908H303.3233zM665.3373,824.3784C475.8158,695.65,352.3943,532.4337,422.7097,390.201c58.9637-119.2709,239.4234-146.6585,477.29-64.3578L900,276.4183c-271.7839-108.146-529.3785-88.5495-596.7435,57.2711c-71.9893,155.8307,46.8804,339.9081,249.6097,491.0769L665.3373,824.3784zM900,824.7663V369.6705c-171.2302-50.5197-311.469-19.9585-361.6393,76.0256c-58.8984,112.6824,66.6989,282.0642,229.3578,379.0701C767.7185,824.7663,900,824.7663,900,824.7663z',
  },
  editions: {
    // 高度取大写字母的，字母 y 的下伸部分画到框外，字才与旁边的图形居中对齐
    'Dolby Atmos': {
      viewBox: '0 0 325 34',
      path: 'M291.944398,9.81507374 C298.975883,9.81507374 303.999873,14.8548536 303.999873,21.8286533 C303.999873,28.780508 298.952974,33.8868569 291.944398,33.8868569 C284.97378,33.8868569 279.933979,28.7730679 279.933979,21.8286533 C279.933979,14.8622416 284.950947,9.81507374 291.944398,9.81507374 Z M316.541908,9.83760666 C319.987608,9.83760666 322.940986,11.3009261 324.458171,13.8808238 L324.919288,14.6649311 L321.408097,17.1738448 L320.857031,16.2391043 C319.973963,14.7412087 318.381579,13.8497914 316.451797,13.8497914 C314.271564,13.8497914 312.724548,14.8493292 312.724548,16.4985138 C312.724548,17.9657012 313.554947,18.6424499 316.374847,19.3374555 L316.86345,19.4535975 L317.412003,19.5772992 C322.497054,20.7463822 325,22.793878 325,26.5287548 C325,31.1907874 321.304559,33.864324 316.407183,33.864324 C312.775054,33.864324 309.539958,32.3390366 307.62523,29.5149617 L307.083238,28.7155658 L310.650295,26.1429862 L311.217226,27.0250315 C312.301079,28.7113197 314.276877,29.8066315 316.407183,29.8066315 C318.951212,29.8066315 320.584106,28.695837 320.584106,26.7085763 C320.584106,25.2515327 319.641903,24.6198132 316.499544,23.7669243 L315.312038,23.4520868 L314.797844,23.3113424 L314.376691,23.1904069 C312.739174,22.7082778 311.655039,22.2382662 310.699135,21.5197346 C309.199015,20.3921283 308.398323,18.8035469 308.398323,16.6787771 C308.398323,12.3558606 311.908183,9.83760666 316.541908,9.83760666 Z M241.148963,9.81507374 L245.501431,9.81507374 L245.591015,10.9954173 C245.603576,11.1817379 245.616054,11.3893754 245.628193,11.611435 L245.672259,12.5132801 L245.827163,12.3566021 C247.394749,10.8049513 249.520886,9.86203855 251.742727,9.81678051 L251.910256,9.81507374 C254.925479,9.81507374 257.243313,11.0581852 258.684139,13.5344192 L258.74502,13.6412515 L258.809168,13.5480006 C260.452298,11.1964455 262.98417,9.86780999 266.026528,9.81661073 L266.209678,9.81507374 C271.861666,9.81507374 274.98316,13.6551299 274.98316,19.5343051 L274.982684,33.8546039 L270.566823,33.8546039 L270.566823,20.4338215 C270.566823,16.1878548 269.031549,13.8268167 265.850117,13.8268167 C262.413395,13.8268167 260.323733,16.8265376 260.323733,21.377995 L260.323733,33.8546039 L255.863225,33.8546039 L255.863225,19.9840468 C255.863225,15.7981998 254.65678,13.8268167 251.505639,13.8268167 C248.374048,13.8268167 245.889586,16.7864306 245.889586,21.64839 L245.889586,33.8546039 L241.428699,33.8546039 L241.42757,15.8215162 L241.423845,15.3791025 C241.419697,14.9968305 241.412975,14.5846086 241.403928,14.1726973 L241.389768,13.5992998 L241.376779,13.1650397 C241.345999,12.2144094 241.304503,11.4301939 241.253876,10.904488 L241.148963,9.81507374 Z M229.489782,0 L229.489782,9.81463192 L235.470255,9.81507374 L235.470255,13.8723243 L229.489782,13.8718825 L229.489782,26.8782359 C229.489782,29.0466077 230.118392,29.7247855 231.72388,29.7510453 L231.823399,29.7518456 C232.514501,29.7518456 233.314815,29.5672244 233.962906,29.2620173 L235.285145,28.6393319 L235.560202,32.954641 L234.860946,33.2092289 C233.691486,33.6350109 232.499038,33.8541621 231.193504,33.8541621 C227.576751,33.8541621 225.073888,31.6724704 225.073888,27.4627663 L225.073888,13.8718825 L220.666828,13.8723243 L220.666828,9.81507374 L225.028391,9.81463192 L225.028391,0 L229.489782,0 Z M206.468816,0.0225329174 L220.848686,33.8541621 L215.852173,33.8541621 L212.254343,25.262935 L196.535226,25.262935 L192.937838,33.8541621 L187.929133,33.8541621 L202.595746,0.0225329174 L206.468816,0.0225329174 Z M291.944398,13.9173902 C287.453831,13.9173902 284.439984,17.1966363 284.439984,21.8286533 C284.439984,26.4489992 287.444159,29.6948506 291.944398,29.6948506 C296.483866,29.6948506 299.494309,26.4548606 299.494309,21.8286533 C299.494309,17.1907203 296.474169,13.9173902 291.944398,13.9173902 Z M204.453533,6.30303137 L198.312715,20.936173 L210.485688,20.936173 L204.453533,6.30303137 Z M161.965519,10.3784602 L168.522513,25.1247443 L175.079972,10.3784602 L180.897839,10.3784602 L167.637231,40.0179461 C166.130351,43.3961347 162.156343,44.9247301 158.788024,43.4216087 L156.909318,42.5831967 L159.059668,37.7562629 L159.89631,38.1294952 C161.167314,38.6966868 162.667986,38.1505 163.282387,36.9054396 L163.399856,36.646672 L165.613857,31.6600875 L156.148551,10.3784602 L161.965519,10.3784602 Z M125.476419,0.02904468 L125.476419,33.8928176 L120.151734,33.8928176 L120.151734,0.02904468 L125.476419,0.02904468 Z M136.731902,0.02904468 L136.731906,12.3657533 L136.746101,12.3562703 C138.597969,11.1150698 140.761665,10.4208194 143.026888,10.3744159 L143.269969,10.3719277 C149.752245,10.3719277 155.024487,15.6452173 155.024487,22.1291064 C155.024487,28.6126892 149.752085,33.8862851 143.269969,33.8862851 C140.997575,33.8862851 138.819376,33.2347302 136.945649,32.0324214 L136.732373,31.8919928 L136.732373,33.8928176 L131.396959,33.8928176 L131.396959,0.02904468 L136.731902,0.02904468 Z M103.639593,10.3705279 C110.121476,10.3705279 115.393645,15.6438905 115.393645,22.1277066 C115.393645,28.6115226 110.121476,33.8848853 103.639593,33.8848853 C97.156924,33.8848853 91.8846088,28.6116686 91.8846088,22.1277066 C91.8846088,15.6437446 97.156924,10.3705279 103.639593,10.3705279 Z M71.3110559,0.0229787466 C80.6355844,0.0229787466 88.22185,7.61096157 88.22185,16.9376006 C88.22185,26.2646336 80.6356571,33.8526891 71.3110559,33.8526891 L59.0634424,33.8526891 L59.0634424,0.0229787466 L71.3110559,0.0229787466 Z M48.0103281,0.0234453569 L48.0103281,33.8526891 L42.9389555,33.8526891 C33.6223576,33.8526891 26.0281614,26.256774 26.0281614,16.9380673 C26.0281614,7.61936055 33.6223576,0.0234453569 42.9389555,0.0234453569 L48.0103281,0.0234453569 Z M5.07183849,0.0234453569 C14.3884365,0.0234453569 21.9826331,7.61936055 21.9826331,16.9380673 C21.9826331,26.256774 14.3884365,33.8526891 5.07183849,33.8526891 L0,33.8526891 L0,0.0234453569 L5.07183849,0.0234453569 Z M143.269969,15.1845459 C140.286076,15.1845459 137.657483,17.1099515 136.726395,19.9075793 C136.491449,20.6130511 136.369432,21.3438188 136.369432,22.0861782 C136.369432,22.8246053 136.491508,23.5543447 136.726406,24.2601446 C137.657478,27.058689 140.274455,28.9882772 143.269969,28.9882772 C147.071118,28.9882772 150.17004,25.9015765 150.17004,22.0861782 C150.17004,18.2992026 147.056088,15.1845459 143.269969,15.1845459 Z M103.639593,15.1826795 C99.8382117,15.1826795 96.7390565,18.2696137 96.7390565,22.0847784 C96.7390565,25.8871838 99.8249875,28.9868774 103.639593,28.9868774 C107.440439,28.9868774 110.539664,25.9000154 110.539664,22.0847784 C110.539664,18.2975695 107.425479,15.1826795 103.639593,15.1826795 Z M71.3110559,5.34980147 L64.3890595,5.34933486 L64.3890595,28.5253998 L71.3110559,28.5258664 C77.6933446,28.5258664 82.8962329,23.3216574 82.8962329,16.9376006 C82.8962329,10.5539389 77.693273,5.34980147 71.3110559,5.34980147 Z',
    },
    // 上下各超出一点，与左边的字标看着一样大
    'Apple Digital Master': {
      viewBox: '0 4 53 41',
      path: 'M52.9954506,8.29942373 C53.002836,12.4376003 53,25.3523044 52.9974648,33.9321647 L52.996122,40.7263688 C52.996122,45.1251805 50.9725287,47.2088997 49.2752348,48.1813474 C48.4688859,48.6440937 47.4429899,49 46.196204,49 C44.2457931,49 41.7542355,48.1296287 38.7141458,45.4382147 L26.8868004,35.6722268 C25.9032025,34.8590183 25.7554949,33.3925209 26.557144,32.3955749 C27.3581217,31.3986289 28.8056556,31.2495974 29.7899249,32.0607644 L41.6474833,41.8532921 C41.668968,41.8709854 41.6897813,41.8886786 41.7099233,41.9077329 C43.963806,43.9091105 45.9451012,44.7379707 47.0132953,44.1275539 C47.3926351,43.9104715 48.4010748,43.3320387 48.4010748,40.7263688 L48.4024175,33.9314842 C48.4044317,25.3543459 48.4077887,12.4444054 48.4004034,8.30758984 C48.3977178,6.61244136 47.8082304,5.32559841 46.8246325,4.86489367 C44.6446035,3.84412983 42.043608,6.68797788 41.027783,7.95712759 C41.0009271,7.99115305 40.9727284,8.024498 40.9438583,8.05648194 C38.7906852,10.457999 29.7724686,22.9181229 23.1880693,32.0165313 C18.9300638,37.900214 15.2461036,42.9911035 13.9550054,44.6392969 C10.5114056,49.5396438 7.05706335,49.4321234 4.76021112,48.4732859 C1.73489218,47.2116218 0,44.0009792 0,39.665455 L0.000671397902,24.7500537 C0.0543832301,20.6942188 1.37435151,18.0824244 4.03577279,16.7343356 C7.91846686,14.7676639 11.3519957,17.171903 13.5951361,19.1515043 L18.0552324,22.9977425 C19.021374,23.8306858 19.1388686,25.3005857 18.3164062,26.280519 C17.4939437,27.2590913 16.0437243,27.3781804 15.0775827,26.5452371 L10.5986873,22.6813057 C7.67072103,20.0987732 6.60319837,20.639778 6.09025037,20.9004131 C5.61892904,21.1385913 4.63801671,21.6360435 4.59504724,24.7820377 L4.59571864,32.0859432 L4.59504724,39.665455 C4.59504724,41.0482497 4.84413586,43.4722236 6.50987406,44.1670235 C6.96441044,44.3568856 8.17292666,44.8625039 10.2415036,41.8954837 C10.2670167,41.8580557 10.2938726,41.8219887 10.3220713,41.7866022 C11.5164882,40.2704277 15.2085053,35.16865 19.4832957,29.2618299 C26.816975,19.1290475 35.1228384,7.65225946 37.4989156,4.97377514 C42.5625986,-1.31957417 47.051565,-0.157944927 48.7495303,0.63620934 C51.4022234,1.87677766 52.989408,4.7417215 52.9954506,8.29942373',
    },
  },
};

const TEXT_LIMIT = 2048;
const GENERIC_GENRES = new Set(['音乐', 'music']);

export interface ApplePage<T> {
  readonly items: readonly T[];
  readonly nextCursor: string | null;
  readonly discardedCount: number;
}

export type AppleSongPage = ApplePage<MusicTrack>;

export const isAppleCatalogId = (value: string): boolean => /^\d{1,20}$/.test(value);
export const isAppleSongId = isAppleCatalogId;
export const isAppleMvTrackId = (value: string): boolean => /^mv_\d{1,20}$/.test(value);
export const isAppleCatalogPlaylistId = (value: string): boolean =>
  /^pl\.[A-Za-z0-9._-]{1,120}$/.test(value);
export const isAppleLibraryPlaylistId = (value: string): boolean =>
  /^p\.[A-Za-z0-9._-]{1,120}$/.test(value);
export const isApplePlaylistId = (value: string): boolean =>
  isAppleCatalogPlaylistId(value) || isAppleLibraryPlaylistId(value);

export const isAppleStationId = (value: string): boolean =>
  /^ra\.[A-Za-z0-9_-]{1,120}$/.test(value);

/** 从 `mv_<数字>` 曲目 ID 抽出 Apple 目录 MV ID，不是 MV 引用时答 null */
export function appleMvIdOf(value: string): string | null {
  if (!value.startsWith(MV_TRACK_PREFIX)) return null;
  const raw = value.slice(MV_TRACK_PREFIX.length);
  return isAppleCatalogId(raw) ? raw : null;
}

const APPLE_MEDIA_HOSTS = new Set([
  'aod-ssl.itunes.apple.com',
  'aod.itunes.apple.com',
  'audio-ssl.itunes.apple.com',
  'audio.itunes.apple.com',
  'mvod-ssl.itunes.apple.com',
  'mvod.itunes.apple.com',
  'video-ssl.itunes.apple.com',
  'video.itunes.apple.com',
  'streamingaudio.itunes.apple.com',
  'streamingvideo.itunes.apple.com',
]);

/** 校验是否为 Apple 官方音视频 CDN 主机名 */
export function isAppleMediaHost(host: string): boolean {
  const lower = host.toLowerCase();
  if (APPLE_MEDIA_HOSTS.has(lower)) return true;
  return (
    lower.endsWith('.v.aaplimg.com') ||
    lower.endsWith('.applemusic.com') ||
    lower.endsWith('.mzstatic.com') ||
    lower.endsWith('.cdn-apple.com')
  );
}

/** 校验音视频流地址是否指向允许的 Apple HTTPS 媒体 CDN */
export function isAppleMediaUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (
      parsed.protocol !== 'https:' ||
      parsed.username ||
      parsed.password ||
      (parsed.port !== '' && parsed.port !== '443')
    )
      return false;
    return isAppleMediaHost(parsed.hostname);
  } catch {
    return false;
  }
}

export function clipText(value: unknown, limit = TEXT_LIMIT): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.length <= limit ? trimmed : trimmed.slice(0, limit).trim();
}

export function appleRef(id: string): MusicRef {
  return { platform: APPLE_PLATFORM, id };
}

const CROP = /^[a-z]{2,3}(?:\.[a-z0-9]{1,16})?$/i;
const LANGUAGE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,2}$/i;
const OVERLAY = /^img[a-z0-9]{0,16}=[\w.%-]{1,600}(?:&img[a-z0-9]{0,16}=[\w.%-]{1,600}){0,7}$/i;

/**
 * 封面地址，尺寸段是 `宽x高` 加裁切方式。Apple 指定了裁切方式时照用，没有指定时整图不裁：
 * 歌单封面的原图可能是横幅，按 `bb` 要正方形只得到一条横图；`SC.` 开头的由图床印上标题，标题的语言在 `l` 参数里
 */
export function appleArtwork(value: unknown, size = '600x600'): string | null {
  if (!isRecord(value) || typeof value.url !== 'string') return null;
  const crop = typeof value.crop === 'string' && CROP.test(value.crop) ? value.crop : 'bb';
  const language =
    typeof value.cropLanguage === 'string' && LANGUAGE.test(value.cropLanguage)
      ? `l=${value.cropLanguage}`
      : '';
  // 拼图的参数由图床自己解释，如艺人电台封面里几张头像的地址
  const overlay =
    typeof value.overlay === 'string' && OVERLAY.test(value.overlay) ? value.overlay : '';
  const query = [overlay, language].filter(Boolean).join('&');
  try {
    const url = new URL(value.url);
    if (
      url.protocol !== 'https:' ||
      (url.hostname !== 'mzstatic.com' && !url.hostname.endsWith('.mzstatic.com')) ||
      url.username ||
      url.password ||
      url.port ||
      url.search ||
      url.hash ||
      !url.pathname.startsWith('/image/')
    )
      return null;
    const base = decodeURIComponent(url.pathname).replace(
      /\/(?:\{w\}x\{h\}(?:\{c\})?\.\{f\}|\d{1,5}x\d{1,5}[a-z]{0,3}\.(?:png|jpe?g|webp))$/i,
      '',
    );
    return `${url.origin}${base}/${size}${crop}.jpg${query && `?${query}`}`;
  } catch {
    return null;
  }
}

/** Apple Music 网页把边长不小于它的艺人图按脸部裁成头图；实测归纳，Apple 没有公开规则 */
const WIDE_AVATAR = 2400;

/** 艺人页头部的宽幅图，取法与 Apple Music 网页一致：有专用宽幅图用它，否则裁够大的艺人图 */
export function appleArtistHero(value: unknown): string | null {
  if (!isRecord(value)) return null;
  const banner = isRecord(value.artworks) ? value.artworks.centeredFullscreenBackground : null;
  if (isRecord(banner)) return appleArtwork({ url: banner.url, crop: 'sr' }, '1600x900');
  const avatar = value.image;
  return isRecord(avatar) && Number(avatar.width) >= WIDE_AVATAR
    ? appleArtwork({ url: avatar.url, crop: 'vf' }, '1600x900')
    : null;
}

export function readAppleDate(value: unknown): string | null {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null;
}

export function readAppleTimestamp(value: unknown): number | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const ms = Date.parse(value);
  return Number.isSafeInteger(ms) && ms > 0 ? ms : null;
}

export function appleArtists(value: Record<string, unknown>): MusicArtistCredit[] {
  const artists: MusicArtistCredit[] = [];
  if (Array.isArray(value.artists)) {
    for (const artist of value.artists) {
      if (!isRecord(artist)) continue;
      const name = clipText(artist.name);
      if (!name) continue;
      const id = typeof artist.id === 'string' && isAppleCatalogId(artist.id) ? artist.id : null;
      artists.push({ ref: id ? appleRef(id) : null, name });
    }
  }
  if (artists.length === 0) {
    const fallback = clipText(value.artistName);
    if (fallback) artists.push({ ref: null, name: fallback });
  }
  return artists.slice(0, 100);
}

const explicitOf = (value: Record<string, unknown>): { explicit?: true } =>
  value.rating === 'explicit' ? { explicit: true } : {};

/**
 * 把 Apple 目录歌曲或带目录 ID 的媒体库歌曲转成通用曲目。
 * 艺人或专辑带有效目录 ID 时附带可跳转引用，缺失时回落为无引用名称
 */
export function readAppleSong(
  value: unknown,
  fallbackAlbum?: MusicAlbumCredit | null,
): MusicTrack | null {
  if (!isRecord(value)) return null;
  const id =
    value.kind === 'songs'
      ? value.id
      : value.kind === 'library-songs'
        ? value.catalogId
        : undefined;
  const title = clipText(value.name);
  if (typeof id !== 'string' || !isAppleCatalogId(id) || !title) return null;
  const artists = appleArtists(value);
  if (artists.length === 0) return null;

  const durationMs =
    typeof value.durationMs === 'number' &&
    Number.isFinite(value.durationMs) &&
    value.durationMs > 0
      ? Math.round(value.durationMs)
      : null;
  const albumTitle = clipText(value.albumName);
  const albumId =
    typeof value.albumId === 'string' && isAppleCatalogId(value.albumId) ? value.albumId : null;
  const album: MusicAlbumCredit | null = albumTitle
    ? {
        ref: albumId ? appleRef(albumId) : (fallbackAlbum?.ref ?? null),
        title: albumTitle,
      }
    : (fallbackAlbum ?? null);
  const releaseDate = readAppleDate(value.releaseDate);
  const mvId = typeof value.mvId === 'string' && isAppleCatalogId(value.mvId) ? value.mvId : null;
  const qualities = appleTrackQualities(value.traits);
  const playable = value.playable === false ? undefined : qualities.at(-1);
  return {
    ref: appleRef(id),
    title,
    subtitle: null,
    artists,
    album,
    durationMs,
    artwork: appleArtwork(value.image),
    qualities,
    ...(playable ? { playable } : {}),
    access: value.playable === false ? 'unavailable' : null,
    ...(mvId ? { mv: appleRef(mvId) } : {}),
    ...(releaseDate ? { releaseDate } : {}),
    ...(isInteger(value.discNumber, 1) ? { disc: value.discNumber } : {}),
    ...(isInteger(value.trackNumber, 1) ? { trackNumber: value.trackNumber } : {}),
    ...explicitOf(value),
    ...(value.instrumental === true ? { instrumental: true } : {}),
  };
}

/** 把 Apple 目录 MV 或带目录 ID 的媒体库 MV 转成作为视频曲目入队的 `MusicTrack` */
export function readAppleMusicVideo(value: unknown): MusicTrack | null {
  if (!isRecord(value)) return null;
  const id =
    value.kind === 'music-videos'
      ? value.id
      : value.kind === 'library-music-videos'
        ? value.catalogId
        : undefined;
  const title = clipText(value.name);
  if (typeof id !== 'string' || !isAppleCatalogId(id) || !title) return null;
  const artists = appleArtists(value);
  if (artists.length === 0) return null;
  const durationMs =
    typeof value.durationMs === 'number' &&
    Number.isFinite(value.durationMs) &&
    value.durationMs > 0
      ? Math.round(value.durationMs)
      : null;
  const releaseDate = readAppleDate(value.releaseDate);
  const playable = value.playable === false ? undefined : APPLE_QUALITY;
  return {
    ref: mvTrackRef(appleRef(id)),
    title,
    subtitle: null,
    artists,
    album: null,
    durationMs,
    artwork: appleArtwork(value.image, '960x540'),
    qualities: [APPLE_QUALITY],
    ...(playable ? { playable } : {}),
    access: value.playable === false ? 'unavailable' : null,
    video: { qualities: [480, 720, 1080] },
    ...(releaseDate ? { releaseDate } : {}),
  };
}

/** 版本与母带标记的名称，与 `APPLE_BRAND.editions` 的键一致 */
export function readAppleEditions(value: Record<string, unknown>): readonly string[] {
  const traits: readonly unknown[] = Array.isArray(value.traits) ? value.traits : [];
  return [
    ...(traits.includes('atmos') ? ['Dolby Atmos'] : []),
    ...(value.master === true ? ['Apple Digital Master'] : []),
  ];
}

/** 流派去重；有具体流派时略去泛称「音乐」 */
export function readAppleGenres(value: unknown): readonly string[] {
  const genres = [
    ...new Set((Array.isArray(value) ? value : []).flatMap((item) => clipText(item, 64) ?? [])),
  ];
  const specific = genres.filter((genre) => !GENERIC_GENRES.has(genre.toLocaleLowerCase()));
  return specific.length > 0 ? specific : genres;
}

/** 从 Apple MV 详情构造视频页信息区内容，含编辑简介、流派标签与关联原曲 */
export function readAppleVideoInfo(value: unknown): MusicVideoInfo | null {
  if (!isRecord(value)) return null;
  const description = isRecord(value.biography)
    ? clipText(value.biography.text, MUSIC_VIDEO_DESCRIPTION_LIMIT)
    : null;
  const tags = readAppleGenres(value.genres).slice(0, MUSIC_VIDEO_TAG_LIMIT);
  let song: MusicTrack | null = null;
  if (
    isRecord(value.shelves) &&
    isRecord(value.shelves.songs) &&
    Array.isArray(value.shelves.songs.items)
  ) {
    for (const item of value.shelves.songs.items) {
      const parsed = readAppleSong(item);
      if (parsed) {
        song = parsed;
        break;
      }
    }
  }
  return {
    followers: null,
    publishedAt: null,
    description,
    plays: null,
    likes: null,
    coins: null,
    favorites: null,
    tags,
    original: null,
    series: null,
    song,
  };
}

/** 按目录 `traits` 推导曲目可选档位；缺少该字段（如媒体库曲目）时保留完整三档由播放期按实回退 */
function appleTrackQualities(raw: unknown): readonly MusicQuality[] {
  if (!Array.isArray(raw) || raw.length === 0) return APPLE_QUALITIES;
  const traits = new Set(
    raw
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.toLowerCase()),
  );
  const out: MusicQuality[] = ['320k'];
  if (traits.has('lossless') || traits.has('hi-res-lossless')) out.push('flac');
  if (traits.has('hi-res-lossless')) out.push('flac24bit');
  return out;
}

export interface AppleAlbumOverrides {
  readonly kind?: MusicAlbumKind;
  readonly subType?: MusicAlbumSubType;
}

/** 竖版海报的取图尺寸 */
export const POSTER_SIZE = '600x800';

/**
 * 上沿有缺陷的短片：榜单封面上新旧两个 Apple Music 标志叠印在一起。按素材的文件名认，
 * Apple 换上新素材后文件名会变，整幅画面随之恢复播放
 */
const FLAWED_CLIPS = /\/(?:P1500249614|P1500408935)_/;
/** 标题与标志占的高度，下面是色块；与静态封面的版式相同 */
const FLAWED_TOP = 0.34;

function motionOf(clip: unknown, size?: string): MusicMotion | null {
  if (!isRecord(clip) || !isHttpUrl(clip.video)) return null;
  return {
    video: clip.video,
    frame: appleArtwork(clip.poster, size),
    ...(FLAWED_CLIPS.test(clip.video) ? { skipTop: FLAWED_TOP } : {}),
  };
}

/** 3:4 的竖版海报与它的动态图。有动态图时海报用它的首帧，开始播放时画面不变 */
export function applePoster(value: Record<string, unknown>): {
  poster?: string;
  posterMotion?: MusicMotion;
} {
  const motions = isRecord(value.motions) ? value.motions : {};
  const posterMotion = motionOf(motions.motionTallVideo3x4, POSTER_SIZE);
  const poster = posterMotion?.frame ?? appleArtwork(value.poster, POSTER_SIZE);
  return poster ? { poster, ...(posterMotion ? { posterMotion } : {}) } : {};
}

/** Apple 编好的电台。正在直播的电台没有曲目可取，不收 */
export function readAppleStation(value: unknown): MusicStation | null {
  if (!isRecord(value) || value.kind !== 'stations' || value.live === true) return null;
  const title = clipText(value.name);
  if (typeof value.id !== 'string' || !isAppleStationId(value.id) || !title) return null;
  return {
    kind: 'station',
    ref: appleRef(value.id),
    title,
    artwork: appleArtwork(value.image),
    ...appleMotion(value),
    ...applePoster(value),
  };
}

/** 方形动态封面。Apple 给两份：`motionSquareVideo1x1` 与静态封面是同一幅画，另一份可能换了构图，缺前者时才用 */
function appleMotion(value: Record<string, unknown>): { motion?: MusicMotion } {
  const motions = isRecord(value.motions) ? value.motions : {};
  const motion = motionOf(motions.motionSquareVideo1x1) ?? motionOf(motions.motionDetailSquare);
  return motion ? { motion } : {};
}

/** 把 Apple 目录专辑或带目录 ID 的媒体库专辑转成通用专辑 */
export function readAppleAlbum(
  value: unknown,
  overrides: AppleAlbumOverrides = {},
): MusicAlbum | null {
  if (!isRecord(value)) return null;
  const id =
    value.kind === 'albums'
      ? value.id
      : value.kind === 'library-albums'
        ? value.catalogId
        : undefined;
  const title = clipText(value.name);
  if (typeof id !== 'string' || !isAppleCatalogId(id) || !title) return null;
  const trackCount = isInteger(value.trackCount, 1) ? value.trackCount : null;
  let kind: MusicAlbumKind | null = overrides.kind ?? null;
  if (kind === null) {
    // 多曲单曲与 EP 的 `single` 是 false，Apple 只在标题末尾注明
    const suffix = / - (Single|EP)$/.exec(title)?.[1];
    if (value.compilation === true) kind = 'compilation';
    else if (suffix) kind = suffix === 'EP' ? 'ep' : 'single';
    else if (value.single === true) kind = /\bEP\b/i.test(title) ? 'ep' : 'single';
    else if (trackCount !== null && trackCount >= 7) kind = 'album';
  }
  const subType = overrides.subType ?? (value.live === true ? 'live' : undefined);
  return {
    ref: appleRef(id),
    title,
    artists: appleArtists(value),
    artwork: appleArtwork(value.image),
    releaseDate: readAppleDate(value.releaseDate),
    trackCount,
    kind,
    ...(subType ? { subType } : {}),
    ...explicitOf(value),
    ...appleMotion(value),
  };
}

/** 专辑详情里曲目之外的内容；相关专辑不含这张专辑自己 */
export function readAppleAlbumAbout(value: unknown): MusicAlbumAbout | null {
  if (!isRecord(value)) return null;
  const shelves = isRecord(value.shelves) ? value.shelves : {};
  const related = <T extends { readonly ref: MusicRef }>(
    name: string,
    read: (item: unknown) => T | null,
  ): readonly T[] => {
    const shelf = shelves[name];
    if (!isRecord(shelf) || !Array.isArray(shelf.items)) return [];
    const found = new Map<string, T>();
    for (const item of shelf.items) {
      const entry = read(item);
      if (entry && entry.ref.id !== value.id) found.set(entry.ref.id, entry);
    }
    return [...found.values()].slice(0, MUSIC_RELATED_LIMIT);
  };
  const label = clipText(value.label);
  const editions = readAppleEditions(value);
  return {
    description: isRecord(value.biography)
      ? clipText(value.biography.text, MUSIC_NOTES_LIMIT)
      : null,
    summary: isRecord(value.biography) ? clipText(value.biography.summary) : null,
    genre: Array.isArray(value.genres) ? clipText(value.genres[0]) : null,
    copyright: clipText(value.copyright),
    ...(label ? { label } : {}),
    ...(editions.length ? { editions } : {}),
    popular: (Array.isArray(value.popular) ? value.popular : []).filter(
      (id): id is string => typeof id === 'string' && isAppleCatalogId(id),
    ),
    versions: related('other-versions', readAppleAlbum),
    more: related('more-by-artist', readAppleAlbum),
    similar: related('you-might-also-like', readAppleAlbum),
    playlists: related('appears-on', readApplePlaylist),
    videos: related('related-videos', readAppleMusicVideo),
  };
}

/** 把 Apple 目录艺人或带目录 ID 的媒体库艺人转成通用艺人 */
export function readAppleArtist(value: unknown): MusicArtist | null {
  if (!isRecord(value)) return null;
  const id =
    value.kind === 'artists'
      ? value.id
      : value.kind === 'library-artists'
        ? value.catalogId
        : undefined;
  const name = clipText(value.name);
  if (typeof id !== 'string' || !isAppleCatalogId(id) || !name) return null;
  return {
    ref: appleRef(id),
    name,
    avatar: appleArtwork(value.image),
    albumCount: null,
    trackCount: null,
  };
}

/** 把 Apple 目录歌单或媒体库歌单转成通用歌单；自建歌单沿用 `p.` 开头的媒体库 ID */
export function readApplePlaylist(
  value: unknown,
  kind: MusicPlaylistKind = 'playlist',
): MusicPlaylist | null {
  if (!isRecord(value)) return null;
  let id: string | null = null;
  if (value.kind === 'playlists' && typeof value.id === 'string' && isApplePlaylistId(value.id)) {
    id = value.id;
  } else if (value.kind === 'library-playlists') {
    const catalogId =
      typeof value.catalogId === 'string' && isAppleCatalogPlaylistId(value.catalogId)
        ? value.catalogId
        : null;
    const ownedId =
      typeof value.id === 'string' && isAppleLibraryPlaylistId(value.id) ? value.id : null;
    id = value.editable === true ? (ownedId ?? catalogId) : (catalogId ?? ownedId);
  }
  const title = clipText(value.name);
  if (!id || !title) return null;
  const bio = isRecord(value.biography) ? clipText(value.biography.text, MUSIC_NOTES_LIMIT) : null;
  const summary = isRecord(value.biography) ? clipText(value.biography.summary) : null;
  const curator = clipText(value.curator);
  const revision = clipText(value.modified, REVISION_LIMIT);
  const updatedAt = readAppleTimestamp(value.modified);
  const trackCount = isInteger(value.trackCount) ? value.trackCount : null;
  return {
    ref: appleRef(id),
    title,
    cover: appleArtwork(value.image),
    trackCount,
    kind,
    description: bio,
    playCount: null,
    updateNote: null,
    ...(curator ? { creator: { ref: null, name: curator } } : {}),
    ...(revision ? { revision } : {}),
    ...appleMotion(value),
    ...(updatedAt === null ? {} : { updatedAt }),
    ...applePoster(value),
    ...(summary ? { summary } : {}),
  };
}

/** 读 Apple 列表页并按对象 ID 去重，重复与不可读项计入 `discardedCount` */
export function readApplePage<T extends { readonly ref: MusicRef }>(
  value: unknown,
  read: (item: unknown) => T | null,
): ApplePage<T> | null {
  if (!isRecord(value) || !Array.isArray(value.items)) return null;
  const items: T[] = [];
  const seen = new Set<string>();
  let discardedCount = 0;
  for (const raw of value.items) {
    const item = read(raw);
    if (!item || seen.has(item.ref.id)) {
      discardedCount += 1;
      continue;
    }
    seen.add(item.ref.id);
    items.push(item);
  }
  const next = value.nextOffset;
  return {
    items,
    nextCursor: isInteger(next) && next > 0 ? String(next) : null,
    discardedCount,
  };
}

/** 读 Apple 搜索或详情返回的曲目页 */
export function readAppleSongPage(
  value: unknown,
  fallbackAlbum?: MusicAlbumCredit | null,
): AppleSongPage | null {
  return readApplePage(value, (item) => readAppleSong(item, fallbackAlbum));
}

/** 搜索游标是 Apple 的偏移；空串表示第一页，其他非数字游标不接收 */
export function readAppleOffset(cursor: string | null): number | null {
  if (cursor === null) return 0;
  if (!/^\d{1,9}$/.test(cursor)) return null;
  const offset = Number(cursor);
  return Number.isSafeInteger(offset) ? offset : null;
}

/** 一组推荐里的一项：专辑、歌单或电台，别的种类答 null */
export function readAppleShelfItem(raw: unknown): MusicShelfItem | null {
  const album = readAppleAlbum(raw);
  if (album) return { kind: 'album', album };
  const playlist = readApplePlaylist(raw);
  if (playlist) return { kind: 'playlist', playlist };
  const station = readAppleStation(raw);
  return station && { kind: 'station', station };
}

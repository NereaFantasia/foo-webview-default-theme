/**
 * 「流动亮片」背景的着色器
 *
 * 亮片铺在地面上，镜头倾斜俯视。长度以镜头离地高度为 1，地面坐标的 xy 对应世界坐标的 xz。每帧依次绘制：
 * 界面的让位与投影遮罩、漩涡速度图、颜料图、亮片位移图、地面颜色、亮片、景深虚化与填补、泛光与色调映射。
 * 亮片着色器输出线性高动态范围颜色，alpha 为离焦程度，供虚化与合成使用
 */

/** 颜料图覆盖的正方形地面的半边长，中心为镜头的注视点 */
const HALF = 4.8;
/** 竖直方向的半视角，度 */
const HALF_FOV = 21;
/** 焦距，以画面半高为 1 */
export const ZOOM = 1 / Math.tan((HALF_FOV * Math.PI) / 180);
/** 大、小漩涡的个数 */
export const VORTICES = { large: 13, small: 14 };
/** 界面区域的数量上限，与 `BackdropRole` 的种类数相同 */
export const REGIONS = 6;
const ALL_VORTICES = VORTICES.large + VORTICES.small;

export const VERTEX = `#version 300 es
out vec2 uv;
void main() {
  uv = vec2(gl_VertexID == 1 ? 2.0 : 0.0, gl_VertexID == 2 ? 2.0 : 0.0);
  gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
}`;
const HEAD = `#version 300 es
precision highp float;
precision highp int;
in vec2 uv;
out vec4 color;
const float HALF = ${HALF.toFixed(3)};
const float ZOOM = ${ZOOM.toFixed(5)};
vec2 toWorld(vec2 at) { return (at * 2.0 - 1.0) * HALF; }
vec2 toMap(vec2 q) { return q / HALF * 0.5 + 0.5; }
vec3 rnd(ivec2 cell, uint salt) {
  uvec3 v = uvec3(uvec2(cell + 32768), salt) * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return vec3(v) / 4294967296.0;
}
/** 平滑的数值噪声；x 为数值，yz 为梯度 */
vec3 hill(vec2 p) {
  ivec2 c = ivec2(floor(p));
  vec2 f = p - vec2(c);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0), du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  float a = rnd(c, 5u).x, b = rnd(c + ivec2(1, 0), 5u).x, d = rnd(c + ivec2(0, 1), 5u).x, e = rnd(c + ivec2(1, 1), 5u).x;
  float k = a - b - d + e;
  return vec3(a + (b - a) * u.x + (d - a) * u.y + k * u.x * u.y, du * (vec2(b - a, d - a) + k * u.yx));
}
`;
// 界面遮罩：x 为让位程度，y 为投影浓度。长度以画面高度为 1
export const MASK_FRAGMENT = `${HEAD}
uniform float uAspect;
uniform vec4 uBox[${REGIONS}];  // 中心与半宽、半高
uniform vec4 uLook[${REGIONS}]; // 让位程度、投影浓度、羽化宽度
float outside(vec2 p, vec4 box, float round_) {
  vec2 q = abs(p - box.xy) - box.zw + round_;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - round_;
}
void main() {
  vec2 p = vec2(uv.x * uAspect, uv.y);
  vec2 open_ = vec2(1.0);
  for (int i = 0; i < ${REGIONS}; i += 1) {
    float feather = uLook[i].z;
    float round_ = min(feather, min(uBox[i].z, uBox[i].w));
    float quiet = 1.0 - smoothstep(-0.3 * feather, feather, outside(p, uBox[i], round_));
    // 投影向下偏移，近边缘处最浓
    float under = 1.0 - smoothstep(-0.2 * feather, feather, outside(p + vec2(0.0, 0.03), uBox[i], round_));
    open_ *= 1.0 - vec2(quiet, under * under) * uLook[i].xy;
  }
  color = vec4(1.0 - open_, 0.0, 1.0);
}`;
// 以 Catmull-Rom 插值采样，避免多次推进后图像模糊
const CRISP = `
vec4 crisp(sampler2D map, vec2 at) {
  vec2 size = vec2(textureSize(map, 0));
  vec2 p = at * size - 0.5;
  vec2 f = fract(p);
  vec2 base = floor(p) + 0.5;
  vec2 f2 = f * f, f3 = f2 * f;
  vec2 before = -0.5 * f3 + f2 - 0.5 * f;
  vec2 after = 0.5 * f3 - 0.5 * f2;
  vec2 near = 1.5 * f3 - 2.5 * f2 + 1.0;
  vec2 middle = 1.0 - before - after;
  vec2 inner = (base + (middle - near) / middle) / size;
  vec2 low = (base - 1.0) / size, high = (base + 2.0) / size;
  vec4 sum = textureLod(map, inner, 0.0) * middle.x * middle.y;
  sum += textureLod(map, vec2(low.x, inner.y), 0.0) * before.x * middle.y;
  sum += textureLod(map, vec2(high.x, inner.y), 0.0) * after.x * middle.y;
  sum += textureLod(map, vec2(inner.x, low.y), 0.0) * middle.x * before.y;
  sum += textureLod(map, vec2(inner.x, high.y), 0.0) * middle.x * after.y;
  return sum / (middle.x * middle.y + (before.x + after.x) * middle.y + middle.x * (before.y + after.y));
}
`;
export const DYE_FRAGMENT = `${HEAD}
uniform sampler2D uDye, uField;
uniform float uStep, uTime, uFresh;

${CRISP}
/**
 * 大理石纹：将坐标沿噪声的等值线多次偏移，尺度由大到小，形成相互交错的条纹。
 * 噪声的采样位置沿大圆缓慢移动，花纹不会往返重复。
 * 输出仅包含花纹：x 决定主色的明暗，y、w 是两层独立的噪声，决定其他颜色的位置，z 为颜料的覆盖率。
 * 颜色在绘制地面时分配，因此换封面时各色的面积随颜色一起渐变
 */
vec4 marble(vec2 q) {
  vec2 far = 3.0 * vec2(cos(uTime * 0.006), sin(uTime * 0.006));
  vec2 p = q * 1.05;
  for (int i = 0; i < 3; i += 1) {
    vec3 n = hill(p * 0.9 + far + float(i) * 7.3);
    p += 0.3 * vec2(n.z, -n.y) / (0.35 + length(n.yz));
  }
  for (int i = 0; i < 3; i += 1) {
    vec3 n = hill(p * 2.1 - far.yx + float(i) * 5.1);
    p += 0.1 * vec2(n.z, -n.y) / (0.35 + length(n.yz));
  }
  float body = smoothstep(0.42, 0.62, 0.72 * hill(p * 0.62 + 11.0).x + 0.28 * hill(p * 1.8 + 3.0).x);
  return vec4(
    hill(p * 1.05 + 23.0).x,
    hill(p * 1.8 + 61.0).x,
    body * (0.45 + 0.75 * hill(p * 2.6 + 8.0).x),
    hill(p * 4.2 + 37.0).x);
}
void main() {
  vec2 q = toWorld(uv);
  vec4 target = marble(q);
  if (uFresh > 0.5) { color = target; return; }
  vec2 middle = q - 0.5 * uStep * texture(uField, uv).xy;
  vec2 from = q - uStep * texture(uField, toMap(middle)).xy;
  color = mix(clamp(crisp(uDye, toMap(from)), 0.0, 1.0), target, 1.0 - exp(-uStep / 9.0));
}`;
// 地面视为一块流动的布。silk 将地面坐标换算为布面坐标，rx、ry 分别是布面横、纵坐标对地面坐标的梯度。
// 每一步仅沿一个方向剪切，面积保持不变，因此亮片的密度处处相同
const SILK = `
uniform vec4 uWave;
uniform float uSilk, uTurn;
uniform vec2 uDrift;
void slip(inout vec2 along, vec2 across, float slope) { along += slope * across; }
vec2 silk(vec2 q, out vec2 rx, out vec2 ry) {
  float c = cos(uTurn), s = sin(uTurn);
  rx = vec2(c, -s); ry = vec2(s, c);
  vec2 p = vec2(dot(rx, q), dot(ry, q)) + uDrift;
  float a;
  a = 1.15 * p.y + uWave.x; p.x += uSilk * 0.56 * sin(a); slip(rx, ry, uSilk * 0.644 * cos(a));
  a = 1.25 * p.x + uWave.y; p.y += uSilk * 0.5 * sin(a); slip(ry, rx, uSilk * 0.625 * cos(a));
  a = 2.2 * p.y + uWave.z; p.x += uSilk * 0.22 * sin(a); slip(rx, ry, uSilk * 0.484 * cos(a));
  a = 2.5 * p.x + uWave.w; p.y += uSilk * 0.18 * sin(a); slip(ry, rx, uSilk * 0.45 * cos(a));
  return p;
}
/** 将布面坐标换算为地面坐标，为 silk 的逆变换 */
vec2 unsilk(vec2 p) {
  p.y -= uSilk * 0.18 * sin(2.5 * p.x + uWave.w);
  p.x -= uSilk * 0.22 * sin(2.2 * p.y + uWave.z);
  p.y -= uSilk * 0.5 * sin(1.25 * p.x + uWave.y);
  p.x -= uSilk * 0.56 * sin(1.15 * p.y + uWave.x);
  p -= uDrift;
  float c = cos(uTurn), s = sin(uTurn);
  return vec2(c * p.x + s * p.y, c * p.y - s * p.x);
}
`;
// 由花纹计算各颜料的占比：返回值依次为主色与三种辅色，bright 为主色中亮部的占比。
// 每种辅色取各自噪声中高于阈值的区域，形成与主色相邻的独立色块；若按同一条色带划分，小面积的颜色会变成大色块边缘的细条
const PIGMENTS = `
uniform vec3 uCuts;
// 阈值越高，能着色的峰越少。将部分颜色分给细纹，保留原色块的主体。停用的辅色不参与
vec3 fineShare(vec3 cuts) {
  return 0.42 * smoothstep(0.76, 0.85, cuts) * (1.0 - smoothstep(1.0, 1.03, cuts));
}
vec4 pigments(vec4 dye, vec2 fine, vec3 cuts, out float bright) {
  bright = smoothstep(0.44, 0.6, dye.x);
  vec3 isle = smoothstep(cuts - 0.03, cuts + 0.03, vec3(dye.y, dye.w, 1.0 - dye.w));
  vec3 flecks = smoothstep(cuts - 0.03, cuts + 0.03, vec3(fine, 1.0 - fine.y));
  isle = mix(isle, flecks, fineShare(cuts));
  vec4 w = mix(vec4(1.0, 0.0, 0.0, 0.0), vec4(0.0, 1.0, 0.0, 0.0), isle.x);
  w = mix(w, vec4(0.0, 0.0, 1.0, 0.0), isle.y);
  w = mix(w, vec4(0.0, 0.0, 0.0, 1.0), isle.z);
  return w * dye.z;
}
`;
// 地面颜色：rgb 为颜料的颜色，a 为到清晰区域边界的有符号距离，区域内为正。弧线形变在此处施加，不会使颜料图模糊。
// `uBacked` 为 1 时绘制换曲后的颜色，a 改为该处开始翻转的时刻（秒）
export const SHEET_FRAGMENT = `${HEAD}
uniform sampler2D uDye, uField;
uniform float uLead, uRim, uSharp, uSpread;
uniform vec3 uColor[5], uBase, uRimColor;
uniform float uBacked, uAspect, uWay; // uWay 为推进方向，-1 向左，1 向右，0 没有方向
uniform vec3 uTiming; // 扫过画面的时长、水流弯曲的程度、各颜色的间隔
uniform vec3 uFrontCuts, uEye, uRight, uFwd;
${PIGMENTS}
${SILK}
// 颜料图按固定步长推进。两种尺度分别按取样处的流速补算步间位移，避免细纹跳动
vec4 dyeAt(vec2 p) {
  vec2 at = toMap(p - textureLod(uField, toMap(p), 0.0).xy * uLead);
  return textureLod(uDye, at, 0.0);
}
/** 该处开始翻转的时刻，秒。沿推进方向流动的位置提前，主色先翻，辅色依次滞后。stream_ 为该处液体在画面上向右、向远处的流向 */
float when(vec4 dye, vec2 fine, vec2 p, vec2 stream_) {
  float spare;
  vec4 kind = pigments(dye, fine, uFrontCuts, spare);
  // 颜料稀薄处按主色处理
  kind.yzw /= max(dot(kind, vec4(1.0)), 0.05);
  vec2 q = toWorld(uv);
  vec3 to = vec3(q.x - uEye.x, -uEye.y, q.y - uEye.z);
  float deep = max(dot(to, uFwd), 0.3);
  float side = clamp(ZOOM * dot(to, uRight) / (uAspect * deep), -1.2, 1.2);
  float order = dot(kind.yzw, vec3(1.0, 2.0, 3.0));
  if (uWay == 0.0)
    return max(0.0, uTiming.x * (0.4 + 0.7 * (hill(p * 1.3 + 90.0).x - 0.5) - uTiming.y * (length(stream_) - 0.6)) + uTiming.z * order);
  float across = 0.5 + 0.5 * uWay * side - uTiming.y * uWay * stream_.x;
  return max(0.0, uTiming.x * across + uTiming.z * order);
}
void main() {
  vec2 rx, ry;
  vec2 p = silk(toWorld(uv), rx, ry) / uSpread;
  vec4 dye = dyeAt(p);
  vec2 fine = dye.yw;
  if (any(greaterThan(fineShare(uCuts) + fineShare(uFrontCuts), vec3(0.0)))) {
    // 旋转后以 2.5 倍频率取样，用原花纹扰动坐标，减弱重复感。先将坐标镜像折回图内，再取流速
    vec2 q = mat2(2.0, 1.5, -1.5, 2.0) * p + 0.5 * (dye.xy - 0.5);
    q = HALF - abs(mod(q + HALF, 4.0 * HALF) - 2.0 * HALF);
    fine = dyeAt(q).yw;
  }
  float bright;
  vec4 w = pigments(dye, fine, uCuts, bright);
  float body = min(1.0, dot(w, vec4(1.0)));
  vec3 c = mix(uColor[0], uColor[1], bright) * w.x + uColor[2] * w.y + uColor[3] * w.z + uColor[4] * w.w;
  c += uBase * (1.0 - body);
  // 在色块边缘添加描边
  c += uRimColor * uRim * smoothstep(0.0, 0.04, body) * smoothstep(0.12, 0.05, body);
  if (uBacked > 0.5) {
    vec2 v = mat2(ry.y, -ry.x, -rx.y, rx.x) * texture(uField, toMap(p)).xy;
    v = vec2(dot(v, uRight.xz), dot(v, normalize(uFwd.xz)));
    color = vec4(c, when(dye, fine, p, v / sqrt(dot(v, v) + 0.0009)));
    return;
  }
  // 清晰区域使用布面坐标，随布面一起移动
  float n = 0.75 * hill(p * 1.5 + 51.0).x + 0.25 * hill(p * 3.1 + 17.0).x;
  color = vec4(c, n - 0.5 + (uSharp - 0.5) * 0.7);
}`;
// 内容滚动对液体的带动：xy 为栏内当前行处上移一个画面高度时，亮片在颜料图坐标中的位移，z 为受影响的程度。
// 液体沿地面平移，近处在画面上移动较快，亮片的大小随远近正常变化；若使画面各处等速，亮片会忽大忽小。
// 位移由流函数求得，面积不变：栏内向上，栏外两侧为较慢的回流
export const DRAG_FRAGMENT = `${HEAD}
uniform vec2 uRes, uColumn; // uColumn 为栏的中心横坐标与半宽，以画面高度为 1
uniform vec3 uEye, uRight, uUp, uFwd;
uniform float uSpread;
${SILK}
const float ANCHOR = 0.63; // 当前行在画面中的高度比例
float nearer, along; // 当前行处的深度，与沿流向每单位长度增加的深度
/** 沿流向的强弱：靠近镜头处减慢，避免画面下方移动过快；远处逐渐停止 */
float span(float b) {
  return pow(clamp((nearer + b * along) / nearer, 0.25, 1.0), 0.8) * (1.0 - smoothstep(1.6, 3.6, b));
}
void main() {
  vec2 rx, ry;
  vec2 q = unsilk(toWorld(uv) * uSpread);
  silk(q, rx, ry);
  float dip = -uFwd.y, level = uUp.y;
  vec2 ahead = normalize(uFwd.xz);
  // 栏的中心线在画面上竖直，在地面上是一条斜线；沿这条线平移，画面上即为竖直移动
  float lean = 2.0 * (uColumn.x - 0.5 * uRes.x / uRes.y) / ZOOM;
  float rise = (2.0 * ANCHOR - 1.0) / ZOOM;
  float reach = (level + rise * dip) / (dip - rise * level);
  nearer = reach * level + dip;
  vec2 flow = normalize(uRight.xz * lean * level + ahead);
  vec2 side = normalize(uRight.xz - flow * dot(uRight.xz, flow));
  along = dot(flow, ahead) * level;
  vec2 from = q - (uEye.xz + uRight.xz * lean * nearer + ahead * reach);
  float wide = 2.3 * uColumn.y * nearer / ZOOM;
  float a = dot(from, side) / wide, b = dot(from, flow);
  float bell = exp(-0.5 * a * a);
  float slope = (span(b + 0.02) - span(b - 0.02)) / 0.04;
  vec2 ground = flow * (1.0 - a * a) * bell * span(b) - side * a * wide * bell * slope;
  ground *= 2.0 * nearer / (ZOOM * (dip - rise * level) * dot(flow, ahead));
  color = vec4(vec2(dot(rx, ground), dot(ry, ground)) / uSpread, min(1.0, 1.8 * bell * span(b)), 1.0);
}`;
// 拖动的行带出的尾流：xy 为颜料图坐标中的速度，z 为暂停逐拍翻转的程度。每帧先衰减，再叠加行所在处的推动。
// 流函数取自画面坐标，在地面上求旋度，面积因此不变：行内随行移动，两侧为回流
export const WAKE_FRAGMENT = `${HEAD}
uniform sampler2D uPast;
uniform vec2 uRes;
uniform vec3 uEye, uRight, uUp, uFwd;
uniform float uSpread, uKeep;
uniform vec4 uRow;   // 影响范围的中心与半径，以画面高度为 1
uniform vec3 uShove; // 画面上向右、向上的速度，与暂停翻转的程度
${SILK}
/** 地面上一点相对范围中心的画面位置；镜头后方的点视为无穷远 */
vec2 seen(vec2 ground) {
  vec3 to = vec3(ground.x, 0.0, ground.y) - uEye;
  float deep = dot(to, uFwd);
  if (deep < 0.1) return vec2(1e3);
  return 0.5 * ZOOM * vec2(dot(to, uRight), dot(to, uUp)) / deep + 0.5 * vec2(uRes.x / uRes.y, 1.0) - uRow.xy;
}
float bell(vec2 r) { r /= uRow.zw; return exp(-0.5 * dot(r, r)); }
float psi(vec2 ground) {
  vec2 r = seen(ground);
  return (uShove.x * r.y - uShove.y * r.x) * bell(r);
}
void main() {
  vec4 past = uKeep * texelFetch(uPast, ivec2(gl_FragCoord.xy), 0);
  if (uShove.z == 0.0) { color = past; return; }
  vec2 rx, ry;
  vec2 q = unsilk(toWorld(uv) * uSpread);
  silk(q, rx, ry);
  const vec2 E = vec2(0.01, 0.0);
  vec2 ground = vec2(psi(q + E.yx) - psi(q - E.yx), psi(q - E.xy) - psi(q + E.xy)) / (2.0 * E.x);
  // 除以范围中心处地面到画面的面积比，换算为地面上的速度
  vec2 aim = (2.0 * uRow.xy - vec2(uRes.x / uRes.y, 1.0)) / ZOOM;
  vec3 dir = uFwd + uRight * aim.x + uUp * aim.y;
  float deep = uEye.y / max(-dir.y, 0.05);
  ground *= 4.0 * deep * deep * deep / (ZOOM * ZOOM * uEye.y);
  color = vec4(past.xy + vec2(dot(rx, ground), dot(ry, ground)) / uSpread,
    min(1.0, past.z + uShove.z * bell(seen(q))), 1.0);
}`;
// 漩涡速度：xy 为速度，由流函数求旋度得到，散度为 0，亮片密度因此保持不变
export const FIELD_FRAGMENT = `${HEAD}
uniform vec4 uVortex[${ALL_VORTICES}];
float psi(vec2 c) {
  float sum = 0.0;
  for (int i = 0; i < ${ALL_VORTICES}; i += 1) {
    vec2 d = c - uVortex[i].xy;
    float rr = uVortex[i].z * uVortex[i].z;
    sum -= 0.5 * uVortex[i].w * rr * exp(-dot(d, d) / rr);
  }
  return sum;
}
void main() {
  const float E = 0.02;
  vec2 c = toWorld(uv);
  color = vec4(
    psi(c - vec2(0.0, E)) - psi(c + vec2(0.0, E)),
    psi(c + vec2(E, 0.0)) - psi(c - vec2(E, 0.0)),
    0.0, 2.0 * E) / (2.0 * E);
}`;
// 亮片位移：xy 为自重置以来的位移，z 为剪切带来的翻转角度，w 为逐拍翻转的角度，均随液体移动。
// 单张图累积过久时亮片会被拉伸成细条，因此使用两张图，相隔半个周期交替重置
export const CARRY_FRAGMENT = `${HEAD}
uniform sampler2D uPast, uField, uDrag, uWake;
uniform float uTravel, uFresh, uTwirl, uTurn, uPull, uHold, uSpan;
${CRISP}
void main() {
  if (uFresh > 0.5) { color = vec4(0.0); return; }
  const float FAR = 0.06 / HALF;
  vec2 c = toWorld(uv);
  // 内容滚动带动时不附加翻转：亮片只在很小的角度内反光，边走边翻会使光斑很快熄灭，看不出移动
  vec3 trail = texture(uWake, uv).xyz;
  vec2 pulled = uPull * texture(uDrag, uv).xy + uSpan * trail.xy;
  vec2 middle = c - 0.5 * (uTravel * texture(uField, uv).xy + pulled);
  vec2 moved = uTravel * texture(uField, toMap(middle)).xy + uPull * texture(uDrag, toMap(middle)).xy
    + uSpan * texture(uWake, toMap(middle)).xy;
  vec4 past = crisp(uPast, toMap(c - moved));
  vec2 vx = texture(uField, uv + vec2(FAR, 0.0)).xy - texture(uField, uv - vec2(FAR, 0.0)).xy;
  vec2 vy = texture(uField, uv + vec2(0.0, FAR)).xy - texture(uField, uv - vec2(0.0, FAR)).xy;
  float shear = length(vec2(vx.x - vy.y, vx.y + vy.x)) / (4.0 * FAR * HALF);
  color = vec4(past.xy + moved, past.z + uTravel * shear * uTwirl,
    past.w + uTurn * (1.0 - max(uHold * texture(uDrag, uv).z, uSpan > 0.0 ? trail.z : 0.0)) * (0.1 + 0.9 * smoothstep(0.02, 0.08, shear)));
}`;
export const FLAKE_FRAGMENT = `${HEAD}
uniform sampler2D uSheet;
uniform vec2 uRes;
uniform vec3 uEye, uRight, uUp, uFwd;
uniform vec3 uKey, uBack;       // 主光位于镜头一侧，背光位于对侧
uniform vec3 uLens;             // 对焦深度、光圈、最低虚化程度
uniform float uCell, uSpin, uGloss, uPower, uPlain, uEmber, uFeather, uSheen;
uniform vec3 uGlint, uEmberColor;
uniform sampler2D uMask, uEdge;
uniform vec4 uCover;            // 封面的中心与半宽、半高，以画面高度为 1
uniform vec2 uCast;             // 封面映色的亮度与影响范围
uniform vec3 uMelt;             // 满幅封面的羽化处，亮片改取封面颜色的程度、封面颜色的亮度倍率、两缘都羽化的程度
uniform vec4 uBleed, uImage;    // 满幅封面的区域与整张封面图，中心与半宽、半高
uniform sampler2D uCarryA, uCarryB;
uniform sampler2D uBackside;        // 换曲后的颜色与各处开始翻转的时刻
uniform float uAge;             // 翻转开始至今的秒数，没有翻转时为负
uniform vec4 uFlip;             // 翻滚轴的世界坐标 xz、各颗错开的范围、单颗的时长
uniform vec3 uGlintBack, uEmberBack;
uniform vec4 uLegs;             // 两张位移图的占比，与各自的重置编号
uniform float uSpread;
${SILK}
const int KINDS = 5;

vec3 pigmentAt(vec2 q) { return textureLod(uSheet, toMap(q), 0.0).rgb; }
// 同一像素的亮片共用视线和光源。xyz 存半程向量，w 存与亮片朝向无关的光照系数
vec4 keyHalf, backHalf, castHalf;
vec4 halfVector(vec3 light, vec3 view) {
  vec3 h = normalize(light + view);
  float lh = max(dot(light, h), 0.1);
  return vec4(h, 0.25 / (3.14159265 * lh * lh));
}
/** 微表面高光，a 为粗糙度的平方 */
float lobe(vec3 n, vec3 light, vec4 h, float a) {
  float nh = max(dot(n, h.xyz), 0.0), nl = max(dot(n, light), 0.0);
  float k = nh * nh * (a * a - 1.0) + 1.0;
  return nl * a * a * h.w / (k * k);
}
vec3 sum = vec3(0.0);
float left = 1.0, depth = 0.0;
vec2 here, cloth, clothX, clothY; // 视线与地面的交点、对应的布面坐标与梯度
vec3 d;
float pixel, top, enter, leave, sheen, under, text; // under 为投影浓度，text 为文字处的让位程度
bool hasCast;
vec3 cast_, castFrom; // 封面映到此处的颜色与光的来向
vec3 melted;          // 封面在此处的颜色
float melt;           // 亮片取用 melted 的程度

/** 沿视线由近到远叠加一张位移图对应的亮片。portion 为这张图的占比，leg 为重置编号，每次重置后亮片重新随机分布 */
void walk(sampler2D carry, float portion, float leg) {
  if (portion < 0.005) return;
  vec2 mapped = toMap(cloth / uSpread);
  vec2 ex = vec2(1.0 / float(textureSize(carry, 0).x), 0.0), ey = ex.yx;
  vec2 gx = (texture(carry, mapped + ex).xy - texture(carry, mapped - ex).xy) / (4.0 * ex.x * HALF);
  vec2 gy = (texture(carry, mapped + ey).xy - texture(carry, mapped - ey).xy) / (4.0 * ex.x * HALF);
  // 将视线与镜头换算到亮片的初始坐标。换算仅取一阶近似，亮片层很薄，误差小于一颗亮片
  vec2 there = cloth - texture(carry, mapped).xy * uSpread;
  vec2 rx = (1.0 - gx.x) * clothX - gy.x * clothY, ry = (1.0 - gy.y) * clothY - gx.y * clothX;
  mat2 back = mat2(ry.y, -ry.x, -rx.y, rx.x) / max(0.2, rx.x * ry.y - rx.y * ry.x);
  mat2 toCloth = mat2(clothX.x, clothY.x, clothX.y, clothY.y) * back;
  uint seed = uint(leg) * 7919u;
  vec2 shift = rnd(ivec2(int(leg), 7), 3u).xy * 40.0;
  vec3 ray = vec3(dot(rx, d.xz), d.y, dot(ry, d.xz));
  vec3 eye = vec3(there.x + dot(rx, uEye.xz - here), uEye.y, there.y + dot(ry, uEye.xz - here));
  // 不反光的亮片大多与液面平行，坡度将光反射到镜头的位置形成光带，并随液体移动。
  // 0.27 为两层噪声叠加后梯度的均方根，用于归一化
  vec2 ridge = 0.6 * hill(there * 1.9 + 71.0 + shift).yz + 0.25 * hill(there * 4.7 + 13.0 + shift).yz;
  float tip = dot(ridge, normalize(uRight.xz * 0.6 + uFwd.xz * 0.8)) / 0.27;

  vec2 p = (eye.xz + ray.xz * enter) / uCell;
  ivec2 cell = ivec2(floor(p));
  vec2 slope = ray.xz / uCell;
  slope = mix(slope, vec2(1e-5), lessThan(abs(slope), vec2(1e-5)));
  vec2 way = sign(slope);
  vec2 next = (vec2(cell) + max(way, 0.0) - p) / slope;
  vec2 stride = abs(1.0 / slope);
  // 按像素尺寸计算每颗亮片的覆盖率，避免边缘锯齿与转动时的抖动
  for (int step_ = 0; step_ < 26; step_ += 1) {
    for (int k = 0; k < KINDS; k += 1) {
      uint salt = uint(k) * 613u + 17u + seed;
      vec3 h = rnd(cell, salt);
      // 两张位移图各提供一部分亮片，占比变化时逐颗替换，避免整层淡入淡出
      float grown = clamp((portion * 1.2 - fract(h.x * 5.3 + h.y * 3.1)) / 0.2, 0.0, 1.0);
      if (grown <= 0.0) continue;
      float half_ = uCell * (0.24 + 0.15 * h.z) * grown;
      vec3 center = vec3((float(cell.x) + 0.1 + 0.8 * h.x) * uCell, top * (1.0 - (float(k) + h.z) / float(KINDS)), (float(cell.y) + 0.1 + 0.8 * h.y) * uCell);
      // 液体只改变亮片的位置，不改变形状与大小：将中心换算到世界坐标后，按未变形的方片求交
      vec2 off = center.xz - there, offset = back * off;
      vec3 to = vec3(here.x + offset.x, center.y, here.y + offset.y) - uEye;
      vec3 miss = cross(to, d);
      float far = length(to);
      float reach = 1.42 * half_ + pixel * far;
      if (dot(miss, miss) > 4.0 * reach * reach) continue;
      // 一阶近似在流向变化急剧处有误差，相邻像素对同一颗亮片的位置估计不一致，亮片会被拖长。
      // 用亮片所在处的位移校正一次
      vec2 settled = cloth + toCloth * off;
      vec4 carried = texture(carry, toMap(settled / uSpread));
      offset += back * (off - (settled - carried.xy * uSpread - there));
      to = vec3(here.x + offset.x, center.y, here.y + offset.y) - uEye;
      miss = cross(to, d);
      if (dot(miss, miss) > reach * reach) continue;
      // 每颗亮片绕各自的随机轴转动，速度与方向各不相同
      vec3 r = rnd(cell, salt + 101u), g = rnd(cell, salt + 211u);
      float lift = r.x * 2.0 - 1.0, around = 6.2831853 * r.y;
      vec3 axis = vec3(sqrt(1.0 - lift * lift) * vec2(cos(around), sin(around)), lift);
      // 自转角度之外，叠加剪切与拍点带来的翻转角度
      float angle = 6.2831853 * r.z + (uSpin * (0.65 + 0.7 * g.x) + carried.z + carried.w) * (g.y < 0.5 ? -1.0 : 1.0);
      float c = cos(angle), sn = sin(angle);
      vec3 a = vec3(c, 0.0, 0.0) + axis * axis.x * (1.0 - c) + sn * vec3(0.0, axis.z, -axis.y);
      vec3 b = vec3(0.0, c, 0.0) + axis * axis.y * (1.0 - c) + sn * vec3(-axis.z, 0.0, axis.x);
      vec3 n = cross(a, b);
      vec4 reverse = vec4(0.0);
      float rolling = 0.0;
      bool turned = false;
      if (uAge >= 0.0) {
        reverse = textureLod(uBackside, toMap(here + offset), 0.0);
        float phi = clamp((uAge - reverse.a - uFlip.z * fract(g.x * 5.7 + r.z * 3.3)) / uFlip.w, 0.0, 1.0);
        phi = 3.14159265 * phi * phi * (3.0 - 2.0 * phi);
        turned = phi > 1.5707963;
        rolling = sin(phi);
        // 绕最接近翻滚轴的一条边翻转 180 度。方片关于边对称，翻完后的姿态与翻转前相同
        float alongA = dot(a.xz, uFlip.xy), alongB = dot(b.xz, uFlip.xy);
        vec3 before = n;
        if (abs(alongA) > abs(alongB)) {
          float sp = rolling * sign(alongA);
          n = cos(phi) * n - sp * b;
          b = cos(phi) * b + sp * before;
        } else {
          float sp = rolling * sign(alongB);
          n = cos(phi) * n + sp * a;
          a = cos(phi) * a - sp * before;
        }
      }
      float facing = dot(d, n);
      if (abs(facing) < 0.02) continue;
      float t = dot(to, n) / facing;
      vec3 at = d * t - to;
      vec2 place = vec2(dot(at, a), dot(at, b)) / half_;
      vec2 blur = pixel * t / half_ * vec2(length(a - n * dot(d, a) / facing), length(b - n * dot(d, b) / facing));
      vec2 cover = clamp((1.0 - abs(place)) / blur + 0.5, 0.0, 1.0);
      float share = cover.x * cover.y * min(1.0, 2.0 / max(blur.x, 1e-3));
      if (share < 0.01) continue;
      if (facing > 0.0) n = -n;

      vec3 pigment = (turned ? reverse.rgb : pigmentAt(here + offset)) * (0.62 + 0.76 * g.z + 0.16 * (vec3(g.z, g.x, r.z) - 0.5));
      pigment = mix(pigment, melted * (0.75 + 0.5 * g.z), melt);
      vec3 lit = pigment * (0.16 + 0.16 * max(n.y, 0.0));
      bool shiny = k < 3 && fract(g.z * 7.13 + r.x) < uGloss;
      float roughnessSquared = shiny ? 0.055 : 0.62;
      float lighting = 9.0 * lobe(n, uKey, keyHalf, roughnessSquared)
        + 4.0 * lobe(n, uBack, backHalf, roughnessSquared);
      if (shiny) {
        // 少数亮片明显更亮；一部分亮片使用闪光颜色，其余使用所在位置的颜料颜色
        float strong = pow(fract(g.x * 11.7 + r.y), 3.0);
        vec3 metal = fract(g.z * 3.7 + h.x) < uPlain
          ? mix(fract(h.x * 9.1 + g.x) < uEmber ? (turned ? uEmberBack : uEmberColor) : (turned ? uGlintBack : uGlint), vec3(0.9), 0.05 + 0.25 * h.y) * (0.06 + 0.9 * strong)
          : pigment * 2.4 * (0.5 + 1.2 * strong);
        metal = mix(metal, pigment * 2.4 * (0.5 + 1.2 * strong), melt);
        // 翻转时文字处的反光减弱，避免干扰阅读
        lit += (1.0 - 0.8 * text * rolling) * metal * uPower * lighting;
      } else {
        lit += pigment * 2.4 * lighting;
        // 光带内提亮，光带外压暗，平均亮度保持不变
        float off = (abs(tip) - 1.0 + 0.4 * (g.y - 0.5)) / 0.36;
        lit *= 1.0 + sheen * (exp(-off * off) * (0.6 + 0.8 * g.x) - 0.36);
      }
      // 投影只挡住主光与背光；朝向封面的亮片仍反射封面边缘的颜色
      lit *= 1.0 - under;
      // 亮度主要取决于朝向，补上封面自身的亮度，羽化处才不会比封面暗
      lit += melted * melt * (0.45 + 0.5 * g.x) * (1.0 + 0.6 * uMelt.z);
      if (hasCast) lit += cast_ * (shiny ? 6.0 : 1.2) * lobe(n, castFrom, castHalf, 0.3);
      sum += left * share * lit;
      depth += left * share * t;
      left *= 1.0 - share;
    }
    float edge = enter + min(next.x, next.y);
    if (left < 0.03 || edge >= leave) break;
    if (next.x < next.y) { next.x += stride.x; cell.x += int(way.x); }
    else { next.y += stride.y; cell.y += int(way.y); }
  }
}
void main() {
  vec2 s = (2.0 * gl_FragCoord.xy - uRes) / uRes.y;
  d = normalize(uRight * s.x + uUp * s.y + uFwd * ZOOM);
  pixel = 2.0 / (uRes.y * ZOOM);
  top = 3.2 * uCell;
  enter = (top - uEye.y) / d.y; leave = -uEye.y / d.y;

  here = uEye.xz + d.xz * (0.5 * top - uEye.y) / d.y;
  cloth = silk(here, clothX, clothY);
  // 画面下方减弱光带，避免影响按键的辨认
  vec2 veil = texture(uMask, gl_FragCoord.xy / uRes).xy;
  text = veil.x;
  under = veil.y;
  vec2 spot = gl_FragCoord.xy / uRes.y;
  vec2 rim = clamp(spot, uCover.xy - uCover.zw, uCover.xy + uCover.zw);
  vec2 gap = spot - rim;
  float far = length(gap);
  float near = max(0.0, 1.0 - far / uCast.y);
  cast_ = texture(uEdge, (rim - uCover.xy) / uCover.zw * 0.47 + 0.5).rgb * uCast.x * near * near * near;
  // 画面的上方对应地面的远处
  vec2 toward = -gap / max(far, 1e-4);
  castFrom = normalize(uRight * toward.x + normalize(vec3(uFwd.x, 0.0, uFwd.z)) * toward.y + vec3(0.0, 0.6, 0.0));
  hasCast = near > 0.0 && uCast.x > 0.0;
  // 满幅封面的羽化处：亮片取封面同一位置的颜色，越往右越暗，到文字之前换回自己的颜料。
  // 封面居中时两缘都羽化，边缘的颜色向两侧抹开，到窗口边缘前褪完。分界的起伏取自布面坐标，随液体移动
  vec2 into = (spot - uBleed.xy) / uBleed.zw * 0.5 + 0.5;
  float sway = hill(cloth * 2.6).x - 0.5;
  float ragged = into.x + 0.24 * sway, away = abs(into.x * 2.0 - 1.0) + 0.55 * sway;
  // 封面以外按左右边界作镜像，与封面自身的延续一致
  vec2 pick = (spot - uImage.xy) / uImage.zw * 0.5 + 0.5 + vec2(0.0, 0.12 * sway * uMelt.z);
  pick.x = 1.0 - abs(1.0 - abs(pick.x));
  vec4 seen = texture(uEdge, clamp(pick, 0.03, 0.97));
  melted = seen.rgb * uMelt.y * mix(
    mix(1.0, 0.16, smoothstep(0.5, 1.1, ragged)),
    mix(1.0, 0.35, smoothstep(0.9, 1.75, away)), uMelt.z);
  // 封面缩略图尚未读到时不透明度为 0，不取色
  melt = uMelt.x * seen.a * (1.0 - mix(smoothstep(0.62, 1.18, ragged), smoothstep(1.0, 1.95, away), uMelt.z));
  sheen = uSheen * mix(0.6, 1.0, smoothstep(0.0, 0.35, gl_FragCoord.y / uRes.y));

  keyHalf = halfVector(uKey, -d);
  backHalf = halfVector(uBack, -d);
  castHalf = halfVector(castFrom, -d);
  walk(uCarryA, uLegs.x, uLegs.z);
  walk(uCarryB, uLegs.y, uLegs.w);
  vec4 ground = textureLod(uSheet, toMap(uEye.xz + d.xz * leave), 0.0);
  if (uAge >= 0.0) {
    vec4 reverse = textureLod(uBackside, toMap(uEye.xz + d.xz * leave), 0.0);
    ground.rgb = mix(ground.rgb, reverse.rgb, smoothstep(0.0, uFlip.z + uFlip.w, uAge - reverse.a));
  }
  sum += left * mix(ground.rgb * 0.25, melted * 0.8, melt) * (1.0 - under);
  depth += left * leave;
  // 远处的地面在画面上被压缩，羽化宽度随距离增大；最远处始终虚化，避免出现硬边
  float feather = uFeather * max(1.0, leave * leave / 4.0);
  float clear = smoothstep(-feather, feather, ground.a) * (1.0 - smoothstep(2.8, 5.2, leave));
  // 文字区域不绘制清晰的亮片
  clear *= 1.0 - text;
  float z = depth * dot(d, uFwd);
  color = vec4(min(sum, vec3(60.0)), min(length(vec2((z - uLens.x) / z * uLens.y, uLens.z)), 1.0) * (1.0 - clear));
}`;
export const BLUR_FRAGMENT = `${HEAD}
uniform sampler2D uScene;
uniform vec2 uRes;
uniform float uMaxBlur;
const int TAPS = 120;
void main() {
  vec4 here = textureLod(uScene, uv, 0.0);
  float own = abs(here.a) * uMaxBlur;
  float reach = max(own, uMaxBlur * 0.05);
  vec2 shape = vec2(uRes.y / uRes.x, 1.0);
  float lod = clamp(log2(reach * uRes.y * 2.0 * 0.2), 0.0, 2.2);
  vec3 sum = vec3(0.0);
  float total = 0.0;
  for (int i = 0; i < TAPS; i += 1) {
    float r = sqrt((float(i) + 0.5) / float(TAPS));
    float t = float(i) * 2.39996323;
    vec2 at = uv + shape * reach * r * vec2(cos(t), sin(t));
    vec4 tap = textureLod(uScene, at, lod);
    // 仅计入光斑能够覆盖当前像素的采样点
    float w = smoothstep(r * reach * 0.86, r * reach * 1.02 + 1e-5, min(abs(tap.a) * uMaxBlur, reach) + 0.0006);
    sum += tap.rgb * w;
    total += w;
  }
  color = vec4(sum / max(total, 1e-3), own);
}`;
// 在光斑半径的一小部分范围内再次平均，填补采样点之间的空隙。
// 远处的亮片不足一个像素，单点采样会随画面移动时有时无，使虚化后的光斑闪烁，因此画面上方的离焦部分与前几帧平均。
// 近处移动较快，跨帧平均会产生拖尾，因此不使用
export const FILL_FRAGMENT = `${HEAD}
uniform sampler2D uSoft, uKept;
uniform vec2 uRes;
uniform vec3 uCalm; // 开始平均与完全平均的画面高度比例，当前帧的权重
void main() {
  vec4 here = textureLod(uSoft, uv, 0.0);
  vec2 r = vec2(uRes.y / uRes.x, 1.0) * here.a * 0.11;
  vec3 sum = here.rgb;
  for (int i = 0; i < 8; i += 1) {
    float t = float(i) * 0.785398;
    sum += textureLod(uSoft, uv + r * vec2(cos(t), sin(t)), 0.0).rgb;
  }
  float calm = smoothstep(uCalm.x, uCalm.y, uv.y) * smoothstep(1.0, 8.0, here.a * uRes.y);
  vec3 kept = textureLod(uKept, uv, 0.0).rgb;
  color = vec4(mix(sum / 9.0, kept, calm * (1.0 - uCalm.z)), here.a);
}`;
export const FINAL_FRAGMENT = `${HEAD}
uniform sampler2D uScene, uSoft, uMask;
uniform vec2 uRes;
uniform float uBloom, uMaxBlur;
uniform float uDim;  // 让位区域的压暗比例
uniform float uCap;  // 全画面的高光压缩比例
vec3 tent(float lod) {
  vec2 r = exp2(lod) / vec2(textureSize(uSoft, 0));
  vec3 sum = textureLod(uSoft, uv, lod).rgb * 4.0;
  for (int i = 0; i < 4; i += 1) {
    vec2 side = vec2(i == 0 ? 1.0 : i == 1 ? -1.0 : 0.0, i == 2 ? 1.0 : i == 3 ? -1.0 : 0.0);
    sum += textureLod(uSoft, uv + r * side, lod).rgb * 2.0;
    sum += textureLod(uSoft, uv + r * vec2(i < 2 ? 1.0 : -1.0, i % 2 == 0 ? 1.0 : -1.0), lod).rgb;
  }
  return sum / 16.0;
}
vec3 filmic(vec3 x) { return clamp(x * (2.51 * x + 0.03) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
void main() {
  vec4 sharp = textureLod(uScene, uv, 0.0);
  vec4 soft = textureLod(uSoft, uv, 0.0);
  float blur = abs(sharp.a) * uMaxBlur * uRes.y;
  vec3 c = mix(sharp.rgb, soft.rgb, smoothstep(0.6, 2.2, blur));
  vec3 glow = 0.4 * tent(1.5) + 0.3 * tent(2.8) + 0.2 * tent(4.0) + 0.1 * tent(5.2);
  c += uBloom * max(glow - 0.12, 0.0);
  c *= 1.0 - texture(uMask, uv).x * uDim;
  float bright = max(c.r, max(c.g, c.b));
  c *= mix(1.0, 1.0 / (1.0 + max(bright - 0.18, 0.0) * 5.0), uCap);
  // 逐通道色调映射会使高光偏色，因此以按最亮通道等比缩放为主，混入三成逐通道结果以保留高光褪色
  c *= 0.8;
  float top = max(max(c.r, c.g), max(c.b, 1e-4));
  c = mix(filmic(c), c * filmic(vec3(top)).r / top, 0.7);
  c = mix(1.055 * pow(max(c, vec3(1e-6)), vec3(1.0 / 2.4)) - 0.055, c * 12.92, lessThanEqual(c, vec3(0.0031308)));
  float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
  color = vec4(c + dither / 255.0, 1.0);
}`;

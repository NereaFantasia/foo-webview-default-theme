import { expect, test } from '@playwright/test';
import { openAppleVideo, openVideo, routeVideoSample } from '../fixtures/videoPage.ts';
import { choosePlayerBar } from '../fixtures/playerPage.ts';
import { hostFailure } from '../fixtures/hostAnswers.ts';
import { makeTrack } from '../fixtures/tracks.ts';

test('播放栏视频键切换开关，Esc 先关闭菜单再返回且保留音频状态', async ({ page }) => {
  const fixture = await openVideo(page);
  const entry = page.locator('[data-video-entry]');
  const region = page.getByRole('region', { name: '视频', exact: true });
  await expect(entry).toHaveAttribute('aria-pressed', 'true');
  await entry.click();
  await expect(region).toHaveCount(0);
  await expect(page.locator('video')).toHaveCount(0);
  await expect(entry).toHaveAttribute('aria-pressed', 'false');
  await entry.click();
  await expect(region).toBeVisible();
  await page.getByRole('button', { name: '画面适配', exact: true }).click();
  await expect(page.getByRole('menuitemradio', { name: '填满', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menuitemradio', { name: '填满', exact: true })).toBeHidden();
  await expect(region).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(region).toHaveCount(0);
  expect(fixture.state.state).toBe('paused');
  expect(fixture.host.callsTo('playback.stop')).toEqual([]);
  await page.keyboard.press('Alt+ArrowRight');
  await expect(region).toBeVisible();
  // 用键盘按：全窗口后控制条重新排版，鼠标停处的按键会出悬停提示，第一下 Esc 先关提示
  await page.getByRole('button', { name: '全窗口', exact: true }).press('Enter');
  await expect(page.locator('section[data-expanded]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('section[data-expanded]')).toHaveCount(0);
  await expect(region).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(region).toHaveCount(0);
});

test('真实媒体加载、静音、比例与跳转命令', async ({ page }) => {
  const fixture = await openVideo(page);
  const video = page.locator('video');
  await expect
    .poll(() => video.evaluate((element: HTMLVideoElement) => element.readyState))
    .toBeGreaterThan(1);
  expect(await video.evaluate((element: HTMLVideoElement) => element.muted)).toBe(true);
  expect(await video.evaluate((element: HTMLVideoElement) => element.videoWidth)).toBe(320);
  expect(
    await video.evaluate((element: HTMLVideoElement) => {
      const canvas = document.createElement('canvas');
      canvas.width = 32;
      canvas.height = 18;
      const context = canvas.getContext('2d');
      if (!context) return 0;
      context.drawImage(element, 0, 0, 32, 18);
      return new Set(context.getImageData(0, 0, 32, 18).data).size;
    }),
  ).toBeGreaterThan(10);
  await page.getByRole('button', { name: '画面适配', exact: true }).click();
  await page.getByRole('menuitemradio', { name: '填满', exact: true }).click();
  await expect(video).toHaveAttribute('data-fit', 'cover');
  // 内嵌时播放控制在全局播放栏里，进退 5 秒的键在全窗口的控制条上
  await page.getByRole('button', { name: '全窗口', exact: true }).click();
  await expect(page.locator('section[data-expanded]')).toBeVisible();
  const seek = page.locator('[data-video-controls]').getByRole('slider');
  await page.getByRole('button', { name: '前进 5 秒', exact: true }).click();
  await expect.poll(() => fixture.state.position).toBe(10);
  await expect(seek).toHaveAttribute('aria-valuenow', '10');
  await page.getByRole('button', { name: '后退 5 秒', exact: true }).click();
  await expect.poll(() => fixture.state.position).toBe(5);
  await expect(seek).toHaveAttribute('aria-valuenow', '5');
  await page.getByRole('region', { name: '视频', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => fixture.state.position).toBe(10);
  await expect(seek).toHaveAttribute('aria-valuenow', '10');
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => fixture.state.position).toBe(5);
  await expect(seek).toHaveAttribute('aria-valuenow', '5');
  await page.keyboard.press('ArrowLeft');
  await expect(seek).toHaveAttribute('aria-valuenow', '0');
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => fixture.state.position).toBe(0);
});

test('播放画面前进，空闲隐藏但键盘焦点留在控件时不隐藏', async ({ page }) => {
  const fixture = await openVideo(page);
  const video = page.locator('video');
  await expect
    .poll(() => video.evaluate((element: HTMLVideoElement) => element.readyState))
    .toBeGreaterThan(1);
  fixture.state.state = 'playing';
  await fixture.host.emit('playback:stateChanged', {
    state: 'playing',
    position: 5,
    duration: 60,
    canSeek: true,
    hostTime: Date.now(),
  });
  await expect
    .poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime))
    .toBeGreaterThan(5.3);
  // 进退 5 秒的键在全窗口的控制条上
  await page.getByRole('button', { name: '全窗口', exact: true }).click();
  await expect(page.locator('section[data-expanded]')).toBeVisible();
  const region = page.getByRole('region', { name: '视频', exact: true });
  await region.focus();
  await expect(page.locator('[data-video-controls]')).toBeHidden({ timeout: 6000 });
  await region.hover();
  const next = page.getByRole('button', { name: '前进 5 秒', exact: true });
  await page.keyboard.press('Tab');
  await next.focus();
  await page.waitForTimeout(3300);
  await expect(page.locator('[data-video-controls]')).toBeVisible();
  await page.getByRole('button', { name: '画面适配', exact: true }).click();
  await page.getByRole('menuitemradio', { name: '填满', exact: true }).focus();
  await page.waitForTimeout(3300);
  await expect(page.locator('[data-video-controls]')).toBeVisible();
  await page.keyboard.press('Escape');
  // 指针停在控制条上算活动：移回画面中央再等它隐藏
  await region.hover();
  await region.focus();
  await expect(page.locator('[data-video-controls]')).toBeHidden({ timeout: 6000 });
  await region.hover();
  await next.click();
  await expect(next).toBeFocused();
  // 用鼠标点过的键不留住控件
  await region.hover();
  await expect(page.locator('[data-video-controls]')).toBeHidden({ timeout: 6000 });
  await expect(region).toBeFocused();
  // 跳转键只出按键提示，不唤出控件
  await page.keyboard.press('ArrowRight');
  await expect(region.locator('[role="status"][data-shown]')).toHaveText('前进 5 秒');
  await expect(page.locator('[data-video-controls]')).toBeHidden();
});

test('解码失败保留音频控制、禁用画面操作并可重试', async ({ page }) => {
  await openVideo(page);
  await page.route('**/video-sample.webm', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'video/webm',
      body: 'invalid media',
    }),
  );
  // 刷新后回到刷新前的视频页
  await page.reload();
  await expect(page.getByText('无法播放这种视频格式')).toBeVisible();
  await expect(page.getByRole('button', { name: '全窗口', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: '重新加载' })).toBeEnabled();
  // 内嵌时播放控制在全局播放栏里
  await expect(page.getByRole('button', { name: '播放', exact: true })).toBeEnabled();
});

test('来源读取失败与播放失败分开提示，重试重新读取来源', async ({ page }) => {
  const fixture = await openVideo(page);
  fixture.host.answer('media.getContainerInfo', hostFailure('OPERATION_FAILED'));
  fixture.state.track = makeTrack({
    path: 'E:\\unavailable.webm',
    handle: 'E:\\unavailable.webm',
    subsong: 0,
  });
  await fixture.host.emit('playback:trackChanged', fixture.state.track);
  await expect(page.getByText('视频来源读取失败', { exact: true })).toBeVisible();
  await expect(page.getByText('视频播放失败', { exact: true })).toHaveCount(0);
  fixture.host.answer('media.getContainerInfo', {
    success: true,
    recognized: true,
    tracks: [],
    attachments: [],
  });
  await page.getByRole('button', { name: '重新加载', exact: true }).click();
  // 没有视频时只留入口按钮，状态写在占位画面的分组名上，不另写说明文字
  await expect(page.getByRole('group', { name: '此曲目没有视频', exact: true })).toBeVisible();
  await expect(page.getByText('视频来源读取失败', { exact: true })).toHaveCount(0);
});

test('全窗口和全屏退出不新增历史，切换时画面不重新加载，离页释放视频', async ({ page }) => {
  const fixture = await openVideo(page);
  const video = page.locator('video');
  await video.evaluate((element) => Reflect.set(element, 'kept', true));
  const issued = fixture.host.callsTo('media.getStreamUrl').length;
  await page.getByRole('button', { name: '全窗口', exact: true }).click();
  await expect(page.locator('section[data-expanded]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('section[data-expanded]')).toHaveCount(0);
  // 切换只搬动页面，同一个 video 元素留着已加载的数据，不另要播放地址
  expect(await video.evaluate((element) => Reflect.get(element, 'kept'))).toBe(true);
  expect(fixture.host.callsTo('media.getStreamUrl')).toHaveLength(issued);
  await page.getByRole('button', { name: '全屏', exact: true }).click();
  await expect.poll(() => fixture.host.callsTo('window.enterFullscreen').length).toBe(1);
  await expect(page.locator('section[data-expanded]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('section[data-expanded]')).toHaveCount(0);
  await expect.poll(() => fixture.host.callsTo('window.exitFullscreen').length).toBe(1);
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(page.locator('video')).toHaveCount(0);
});

test('390 胶囊入口与控件保持在视口内，子曲目不加载画面', async ({ page }) => {
  await choosePlayerBar(page, 'capsule');
  const fixture = await openVideo(page, 390, 2);
  await expect(page.getByText('暂不支持子曲目的视频')).toBeVisible();
  expect(fixture.host.callsTo('media.getStreamUrl')).toEqual([]);
  const controls = await page.locator('[data-video-controls]').boundingBox();
  expect(controls).not.toBeNull();
  expect(controls?.x).toBeGreaterThanOrEqual(0);
  expect((controls?.x ?? 0) + (controls?.width ?? 0)).toBeLessThanOrEqual(390);
  await expect(page.getByRole('button', { name: '全窗口', exact: true })).toBeDisabled();
});

test('窄窗单行控件、溢出菜单与宽窗恢复', async ({ page }) => {
  await choosePlayerBar(page, 'capsule');
  const fixture = await openVideo(page, 390);
  // 内嵌时画面上只有工具条，进度条与播放控制在全窗口的控制条上
  await page.getByRole('button', { name: '全窗口', exact: true }).click();
  await expect(page.locator('section[data-expanded]')).toBeVisible();
  const controls = page.locator('[data-video-controls]');
  const more = controls.getByRole('button', { name: '更多', exact: true });
  await expect(more).toBeVisible();
  for (const width of [390, 600]) {
    await page.setViewportSize({ width, height: 800 });
    const boxes = await controls
      .locator('button:visible, [role="slider"]:visible')
      .evaluateAll((elements) =>
        elements.map((element) => {
          const { x, y, width, height } = element.getBoundingClientRect();
          return { x, y, width, center: y + height / 2 };
        }),
      );
    expect(boxes).toHaveLength(5);
    expect(
      Math.max(...boxes.map((box) => box.center)) - Math.min(...boxes.map((box) => box.center)),
    ).toBeLessThan(2);
    for (const box of boxes) {
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(box.width).toBeGreaterThan(20);
    }
  }
  await more.click();
  await page.getByRole('menuitem', { name: /^前进 5 秒/ }).click();
  await expect.poll(() => fixture.state.position).toBe(10);
  await more.click();
  await page.getByRole('menuitem', { name: '画面适配', exact: true }).click();
  await page.getByRole('menuitemradio', { name: '填满', exact: true }).click();
  await expect(page.locator('video')).toHaveAttribute('data-fit', 'cover');
  await controls.getByRole('slider').focus();
  await page.keyboard.press('Home');
  await expect.poll(() => fixture.state.position).toBe(0);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(more).toBeHidden();
  await expect(controls.getByRole('button', { name: '画面适配', exact: true })).toBeVisible();
  await expect(controls.getByRole('button', { name: '前进 5 秒', exact: true })).toBeVisible();
});

test('悬停标题弹出的信息卡不拿走焦点，指针离开标题或卡就关上；内嵌与全窗口都是', async ({
  page,
}) => {
  await openVideo(page);
  const card = page.locator('[data-video-info]');
  // 窗口右下角：离标题与卡都远
  const away = () => page.mouse.move(1260, 780);
  for (const expanded of [false, true]) {
    if (expanded) {
      await page.getByRole('button', { name: '全窗口', exact: true }).click();
      await expect(page.locator('section[data-expanded]')).toBeVisible();
    }
    const title = page.locator('[data-video-title]');
    await title.hover();
    await expect(card).toBeVisible();
    expect(await card.evaluate((element) => element.contains(document.activeElement))).toBe(false);
    await away();
    await expect(card).toHaveCount(0);
    await title.hover();
    await expect(card).toBeVisible();
    await card.hover();
    await away();
    await expect(card).toHaveCount(0);
  }
});

test('播放栏在标题栏时，页头的标题与操作键让开导航胶囊且点得到', async ({ page }) => {
  await choosePlayerBar(page, 'titlebar');
  await openVideo(page);
  const region = page.getByRole('region', { name: '视频', exact: true });
  const title = region.getByText('Video sample', { exact: true });
  const actions = [
    region.getByRole('button', { name: '浏览视频', exact: true }),
    region.getByRole('button', { name: '打开所在文件夹', exact: true }),
  ];
  // 几何本身就是被测行为：导航胶囊浮在卡片顶部，页头的字与键不能落在它们底下
  for (const width of [1280, 700, 400]) {
    await page.setViewportSize({ width, height: 800 });
    // 换宽度后页头要等量到新宽度才换档重排：导航键与页头在同一刻量，重试到落点稳定
    await expect(async () => {
      const keys = await page.locator('[data-nav-row] button').evaluateAll((elements) =>
        elements.map((element) => {
          const { x, y, width: w, height: h } = element.getBoundingClientRect();
          return { x, y, right: x + w, bottom: y + h };
        }),
      );
      expect(keys.length).toBeGreaterThan(0);
      for (const part of [title, ...actions]) {
        await expect(part).toBeVisible();
        const box = await part.boundingBox();
        expect(box).not.toBeNull();
        const hit = keys.some(
          (key) =>
            box!.x < key.right &&
            key.x < box!.x + box!.width &&
            box!.y < key.bottom &&
            key.y < box!.y + box!.height,
        );
        expect(hit, `${width} 宽下页头被导航键盖住`).toBe(false);
      }
    }).toPass();
    // 悬停会核对落点：被别的元素盖住时等不到，用例超时
    for (const action of actions) await action.hover();
  }
});

test('深浅主题下视频浮层有底色、工具栏模糊及按钮位置正确', async ({ page }) => {
  await openVideo(page);
  // 音量键在全窗口的控制条上
  await page.getByRole('button', { name: '全窗口', exact: true }).click();
  await expect(page.locator('section[data-expanded]')).toBeVisible();
  const controls = page.locator('[data-video-controls]');
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'no-preference' });
    const fit = controls.getByRole('button', { name: '画面适配', exact: true });
    const volume = controls.locator('[data-player-key="volume"]');
    const fitBox = await fit.boundingBox();
    const volumeBox = await volume.boundingBox();
    expect(fitBox).not.toBeNull();
    expect(volumeBox).not.toBeNull();
    expect(fitBox!.x).toBeLessThan(volumeBox!.x);
    expect(await controls.evaluate((el) => getComputedStyle(el).backdropFilter)).toMatch(
      /^blur\(24px\)/,
    );
    await volume.click();
    const surface = page.locator('[data-volume-popover]');
    await expect(surface).toBeVisible();
    // 控件固定深色，弹出的音量浮层跟整窗的深浅，铺不透明的底
    const surfaceStyle = await surface.locator('[data-menu-backplate]').evaluate((el) => {
      const style = getComputedStyle(el);
      return { scheme: style.colorScheme, background: style.backgroundColor };
    });
    expect(surfaceStyle.scheme).toBe(colorScheme);
    expect(surfaceStyle.background).not.toBe('rgba(0, 0, 0, 0)');
    await page.keyboard.press('Escape');
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect
    .poll(() => controls.evaluate((el) => getComputedStyle(el.parentElement!).transitionDuration))
    .toBe('0.001s, 0.001s, 0s');
});

test('音轨可读但画面解不了的文件不黑屏，提示不支持并释放媒体元素', async ({ page }) => {
  await openVideo(page);
  await routeVideoSample(page, 'video-undecodable.mp4', 'video/mp4');
  // 刷新后回到刷新前的视频页
  await page.reload();
  await expect(page.getByText('无法播放这种视频格式')).toBeVisible();
  const video = page.locator('video');
  await expect(video).not.toHaveAttribute('data-visible');
  await expect(video).not.toHaveAttribute('src');
  await expect(page.getByRole('button', { name: '全窗口', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: '播放', exact: true })).toBeEnabled();
});

test('宿主不认的封装仍有入口，提示封装名且不提供重试', async ({ page }) => {
  const fixture = await openVideo(page);
  fixture.host.answer('media.getContainerInfo', {
    success: true,
    recognized: false,
    tracks: [],
    attachments: [],
  });
  fixture.state.track = makeTrack({ path: 'E:\\clip.avi', handle: 'E:\\clip.avi', subsong: 0 });
  await fixture.host.emit('playback:trackChanged', fixture.state.track);
  await expect(page.getByText('暂不支持 AVI 格式的视频', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '重新加载' })).toHaveCount(0);
  await expect(page.locator('[data-video-entry]')).toBeVisible();
  await expect(page.locator('video')).not.toHaveAttribute('data-visible');
});

test('章节子曲目从章节起点出画面，同一文件换章节沿用已加载的资源', async ({ page }) => {
  const chapters = [
    { start: 0, end: 20, subsong: 1 },
    { start: 20, end: 60, subsong: 2 },
  ];
  const fixture = await openVideo(page, 1280, 2, chapters);
  const time = () =>
    page.locator('video').evaluate((element: HTMLVideoElement) => element.currentTime);
  await expect.poll(time).toBeCloseTo(25, 0);
  // 测试入口包了 StrictMode，挂载会重复一遍，所以比较换章节前后的次数，不写死绝对值
  const issued = fixture.host.callsTo('media.getStreamUrl').length;
  const probed = fixture.host.callsTo('media.getContainerInfo').length;
  fixture.state.track = makeTrack({
    title: 'Video sample',
    path: 'E:\\video.webm',
    handle: 'E:\\video.webm|subsong:1',
    subsong: 1,
    duration: 20,
  });
  fixture.host.answer('playback.getPosition', () => ({
    success: true,
    position: fixture.state.position,
    duration: 20,
    path: 'E:\\video.webm',
    subsong: 1,
    hostTime: Date.now(),
  }));
  await fixture.host.emit('playback:trackChanged', fixture.state.track);
  // 换曲后时钟把位置归零，等宿主下一次推送才有真实位置
  await fixture.host.emit('playback:stateChanged', {
    state: 'paused',
    position: 5,
    duration: 20,
    canSeek: true,
    hostTime: Date.now(),
  });
  await expect.poll(time).toBeCloseTo(5, 0);
  expect(fixture.host.callsTo('media.getStreamUrl')).toHaveLength(issued);
  expect(fixture.host.callsTo('media.getContainerInfo')).toHaveLength(probed);
});

test('键位：M 静音、数字与 Home 跳转、J / L 跳 10 秒、Shift+N / Shift+P 切曲', async ({ page }) => {
  const fixture = await openVideo(page);
  await page.getByRole('region', { name: '视频', exact: true }).focus();
  await page.keyboard.press('m');
  await expect.poll(() => fixture.calls('playback.toggleMute').length).toBe(1);
  // 时长 60 秒：数字 n 跳到 n0%
  for (const [key, position] of [
    ['5', 30],
    ['l', 40],
    ['j', 30],
    ['Home', 0],
    ['9', 54],
  ] as const) {
    await page.keyboard.press(key);
    await expect.poll(() => fixture.state.position).toBe(position);
  }
  await page.keyboard.press('Shift+N');
  await expect.poll(() => fixture.calls('playback.next').length).toBe(1);
  await page.keyboard.press('Shift+P');
  await expect.poll(() => fixture.calls('playback.previous').length).toBe(1);
  expect(fixture.calls('playback.toggleMute')).toHaveLength(1);
});

test('按住空格只切换一次播放状态', async ({ page }) => {
  const fixture = await openVideo(page);
  await page.getByRole('region', { name: '视频', exact: true }).focus();
  // 同一个键连续 down 就是自动重复
  for (let count = 0; count < 4; count += 1) await page.keyboard.down(' ');
  await page.keyboard.up(' ');
  await expect.poll(() => fixture.calls('playback.playOrPause').length).toBe(1);
  expect(fixture.calls('playback.playOrPause')).toHaveLength(1);
});

test('点过全局播放栏上的键后，方向键仍跳转、空格仍暂停', async ({ page }) => {
  const fixture = await openVideo(page);
  await page
    .locator('[data-player-bar]')
    .getByRole('button', { name: '下一首', exact: true })
    .click();
  await expect.poll(() => fixture.calls('playback.next').length).toBe(1);
  const position = fixture.state.position;
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => fixture.state.position).toBe(position + 5);
  await page.keyboard.press(' ');
  await expect.poll(() => fixture.calls('playback.playOrPause').length).toBe(1);
  expect(fixture.calls('playback.next')).toHaveLength(1);
});

test('画面上单击播放 / 暂停、双击全屏、滚轮调音量；控制条上的点击不算', async ({ page }) => {
  const fixture = await openVideo(page);
  const picture = page.locator('video[data-visible]');
  await expect(picture).toBeVisible();
  await picture.click();
  await expect.poll(() => fixture.calls('playback.playOrPause').length).toBe(1);
  await picture.dblclick();
  await expect.poll(() => fixture.host.callsTo('window.enterFullscreen').length).toBe(1);
  // 单击推迟 250 ms 才执行，双击要撤销它：等过这段时间再确认没有多出播放命令
  await page.waitForTimeout(400);
  expect(fixture.calls('playback.playOrPause')).toHaveLength(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('section[data-expanded]')).toHaveCount(0);

  await picture.hover();
  await page.mouse.wheel(0, -100);
  await expect.poll(() => fixture.calls('playback.volumeUp').length).toBe(1);
  // 触控板的小幅滚动累计到一档才算
  for (let count = 0; count < 3; count += 1) await page.mouse.wheel(0, 40);
  await expect.poll(() => fixture.calls('playback.volumeDown').length).toBe(1);

  await page.getByRole('button', { name: '全窗口', exact: true }).click();
  await expect(page.locator('section[data-expanded]')).toBeVisible();
  await page
    .locator('[data-video-controls]')
    .getByRole('button', { name: '前进 5 秒', exact: true })
    .click();
  await expect.poll(() => fixture.state.position).toBe(10);
  await page.waitForTimeout(400);
  expect(fixture.calls('playback.playOrPause')).toHaveLength(1);
});

test('开着右键菜单时点画面只关菜单，不切换播放；内嵌与全窗口都是', async ({ page }) => {
  const fixture = await openVideo(page);
  const picture = page.locator('video[data-visible]');
  for (const expanded of [false, true]) {
    if (expanded) {
      await page.getByRole('button', { name: '全窗口', exact: true }).click();
      await expect(page.locator('section[data-expanded]')).toBeVisible();
    }
    await expect(picture).toBeVisible();
    const box = await picture.boundingBox();
    if (!box) throw new Error('画面没有画出来');
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
    await expect(page.getByRole('menu')).toBeVisible();
    // 菜单从画面中央往右下弹出，点画面左侧中部落在菜单外
    await page.mouse.click(box.x + 40, box.y + box.height / 2);
    await expect(page.getByRole('menu')).toHaveCount(0);
    // 单击推迟 250 ms 才执行：等过这段时间再确认没有播放命令
    await page.waitForTimeout(400);
    expect(fixture.calls('playback.playOrPause')).toHaveLength(0);
  }
});

for (const [style, bar] of [
  ['titlebar', 'header'],
  ['overhead', '[data-overhead-player]'],
] as const) {
  test(`播放栏为 ${style}：有视频键，它落在标题栏的拖动区里但退出拖动`, async ({ page }) => {
    await choosePlayerBar(page, style);
    await openVideo(page, 1440);
    const entry = page.locator(`${bar} [data-video-entry]`);
    await expect(entry).toBeVisible();
    // 拖动区按盒子算，键或它的某个祖先退出即可
    const excluded = await entry.evaluate((element) => {
      for (let node: Element | null = element; node; node = node.parentElement) {
        const region = getComputedStyle(node).getPropertyValue('-webkit-app-region');
        if (region !== 'none') return region;
      }
      return null;
    });
    expect(excluded).toBe('no-drag');
  });
}

test('内嵌的视频页四周让出阅读面的细边，不盖住主视图边框', async ({ page }) => {
  await openVideo(page);
  // 几何本身就是被测行为：边线画在阅读面最外的一圈，页面压在上面就看不见了
  const narrowestGap = () =>
    page.getByRole('region', { name: '视频', exact: true }).evaluate((element) => {
      let card = element.parentElement;
      while (card && !card.querySelector(':scope > [data-reading-surface]'))
        card = card.parentElement;
      const surface = card?.querySelector(':scope > [data-reading-surface]');
      if (!surface) return -1;
      const outer = surface.getBoundingClientRect();
      const inner = element.getBoundingClientRect();
      return Math.min(
        inner.left - outer.left,
        inner.top - outer.top,
        outer.right - inner.right,
        outer.bottom - inner.bottom,
      );
    });
  // 细边 1 像素；布局有子像素误差，取一半作界。页面切换途中量到的是缩放中的位置
  await expect.poll(narrowestGap).toBeGreaterThanOrEqual(0.5);
});

test('播放流媒体时，打开所在文件夹与画面相关的操作都置灰', async ({ page }) => {
  const fixture = await openVideo(page);
  const region = page.getByRole('region', { name: '视频', exact: true });
  const controls = page.locator('[data-video-controls]');
  await expect(region.getByRole('button', { name: '打开所在文件夹', exact: true })).toBeEnabled();
  fixture.state.track = makeTrack({ path: 'https://radio.example/live', duration: 0 });
  await fixture.host.emit('playback:trackChanged', fixture.state.track);
  await expect(page.getByRole('group', { name: '此曲目没有视频', exact: true })).toBeVisible();
  await expect(region.getByRole('button', { name: '打开所在文件夹', exact: true })).toBeDisabled();
  for (const name of ['画面适配', '全窗口', '全屏']) {
    await expect(controls.getByRole('button', { name, exact: true })).toBeDisabled();
  }
});

test('多音频流的文件：控制条上选音频流，勾选随宿主的应答移到所选那一路', async ({ page }) => {
  const fixture = await openVideo(page);
  const file = 'E:\\video.webm';
  const stream = { selected: false, default: false, info: {} };
  fixture.host.answer('audio.getAudioStreams', {
    success: true,
    path: file,
    streams: [
      { ...stream, index: 0, default: true, selected: true, codec: 'FLAC', language: 'jpn' },
      { ...stream, index: 1, codec: 'AAC', channels: 1, language: 'eng' },
    ],
  });
  fixture.host.answer('audio.setAudioStream', {
    success: true,
    path: file,
    selectedIndex: 1,
    restarted: true,
  });
  // 打开视频页时已按缺省应答查过一次，退出再进来重新查询
  const region = page.getByRole('region', { name: '视频', exact: true });
  await page.keyboard.press('Escape');
  await expect(region).toHaveCount(0);
  await page.locator('[data-video-entry]').click();
  await expect(region).toBeVisible();

  const key = region.getByRole('button', { name: '音频流', exact: true });
  await key.click();
  await expect(page.getByRole('menuitemradio', { name: /^日语/ })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await page.getByRole('menuitemradio', { name: /^英语/ }).click();
  await expect
    .poll(() => fixture.host.callsTo('audio.setAudioStream'))
    .toEqual([{ path: file, index: 1 }]);
  await key.click();
  await expect(page.getByRole('menuitemradio', { name: /^英语/ })).toHaveAttribute(
    'aria-checked',
    'true',
  );
});

test('画面上右键或按菜单键打开视频菜单，选项生效；方向键调音量时画面上出音量提示', async ({
  page,
}) => {
  await openVideo(page);
  const region = page.getByRole('region', { name: '视频', exact: true });
  const fullWindow = page.getByRole('menuitem', { name: /^全窗口/ });
  await region.locator('[data-video-status]').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: '画面适配', exact: true })).toBeVisible();
  await fullWindow.click();
  await expect(page.locator('section[data-expanded]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('section[data-expanded]')).toHaveCount(0);

  await page.keyboard.press('Shift+F10');
  await expect(fullWindow).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(fullWindow).toHaveCount(0);
  // 菜单关掉后焦点回到视频页，按键照常认领
  await page.keyboard.press('ArrowUp');
  await expect(region.locator('[role="status"][data-shown]')).toHaveText(/^音量 \d+%$/);
});

test('章节：进度条在章节起点断开，章节菜单与 PageUp / PageDown 跳到章节起点并出提示', async ({
  page,
}) => {
  // 宿主按容器顺序报章节，不保证按起点排
  const fixture = await openVideo(page, 1280, 0, [
    { start: 30, end: 60, title: 'Ending' },
    { start: 0, end: 30, title: 'Opening' },
  ]);
  const region = page.getByRole('region', { name: '视频', exact: true });
  // 内嵌时进度条在全局播放栏里，章节断口由视频页交给它
  const seek = page.getByRole('slider', { name: '播放进度', exact: true });
  const osd = region.locator('[role="status"][data-shown]');
  // 第一章从 0 开始，那里不画断口
  await expect(page.locator('[data-seek-mark]')).toHaveCount(1);
  await page.getByRole('button', { name: '章节', exact: true }).click();
  await expect(page.getByRole('menuitemradio', { name: /^Opening/ })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await page.getByRole('menuitemradio', { name: /^Ending/ }).click();
  await expect.poll(() => fixture.state.position).toBe(30);
  await expect(seek).toHaveAttribute('aria-valuenow', '30');

  await region.focus();
  // 刚到本章开头，按上一章去上一章
  await page.keyboard.press('PageUp');
  await expect.poll(() => fixture.state.position).toBe(0);
  await expect(osd).toHaveText('第 1 章：Opening');
  await expect(seek).toHaveAttribute('aria-valuenow', '0');
  await page.keyboard.press('PageDown');
  await expect.poll(() => fixture.state.position).toBe(30);
  await expect(osd).toHaveText('第 2 章：Ending');
});

test('键盘寻轨出章节预览时按 Esc 收起预览，焦点仍在进度条', async ({ page }) => {
  await openVideo(page, 1280, 0, [
    { start: 0, end: 30, title: 'Opening' },
    { start: 30, end: 60, title: 'Ending' },
  ]);
  // 内嵌时进度条在全局播放栏里，预览由视频页交给它
  const seek = page.getByRole('slider', { name: '播放进度', exact: true });
  const preview = page.locator('[role="tooltip"]').filter({ hasText: 'Opening' });
  await seek.focus();
  await page.keyboard.press('ArrowRight');
  await expect(preview).toBeVisible();
  await page.keyboard.press('Escape');
  // 等待上限短于停手收起的 1.5 秒，收起只能来自 Esc
  await expect(preview).toHaveCount(0, { timeout: 500 });
  await expect(seek).toBeFocused();
});

/** 夹具 video.webm 的关键帧：时间（秒）、帧数据在文件里的偏移与长度，读自它的 SimpleBlock */
const SAMPLE_KEYFRAMES = [
  { time: 0, offset: 488, size: 6560 },
  { time: 5.333, offset: 54748, size: 2992 },
  { time: 10.667, offset: 109549, size: 2627 },
  { time: 16, offset: 163742, size: 2575 },
  { time: 21.333, offset: 222415, size: 2500 },
  { time: 26.667, offset: 283099, size: 2721 },
  { time: 32, offset: 342001, size: 2575 },
  { time: 37.333, offset: 396648, size: 2434 },
  { time: 42.667, offset: 456711, size: 2883 },
  { time: 48, offset: 514424, size: 2550 },
  { time: 53.333, offset: 571714, size: 3085 },
  { time: 58.667, offset: 632702, size: 2737 },
];

test('悬停进度条时提示里有那一处的画面；宿主取不到关键帧时没有画面', async ({ page }) => {
  const fixture = await openVideo(page);
  const region = page.getByRole('region', { name: '视频', exact: true });
  // 内嵌时进度条在全局播放栏里，悬停预览由视频页交给它
  const seek = page.getByRole('slider', { name: '播放进度', exact: true });
  const hoverSeek = async () => {
    const box = await seek.boundingBox();
    if (!box) throw new Error('进度条没有显示');
    await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2);
  };
  const frame = page.locator('[role="tooltip"] img');
  // 替身宿主没配关键帧时答失败：提示里没有画面
  await hoverSeek();
  await expect(frame).toHaveCount(0);

  fixture.host.answer('media.getKeyframes', {
    success: true,
    trackId: '1',
    codec: 'vp8',
    keyframes: SAMPLE_KEYFRAMES,
  });
  // 预览帧随视频页离开释放，再进来按新的应答重建
  await page.keyboard.press('Escape');
  await expect(region).toHaveCount(0);
  await page.locator('[data-video-entry]').click();
  await hoverSeek();
  await expect(frame).toBeVisible();
  await expect
    .poll(() => frame.evaluate((image) => image instanceof HTMLImageElement && image.naturalWidth))
    .toBeGreaterThan(0);
});

test('章节拆成子曲目时进度条画整个文件：位置与总长按文件算，章内跳转换算成这一章里的秒数', async ({
  page,
}) => {
  // 正在播第二章（20–60 秒），宿主报的位置是这一章里的 5 秒
  const fixture = await openVideo(page, 1280, 2, [
    { start: 0, end: 20, subsong: 1, title: 'Opening' },
    { start: 20, end: 60, subsong: 2, title: 'Ending' },
  ]);
  // 内嵌时进度条在全局播放栏里，整个文件的时间轴由视频页交给它
  const seek = page.getByRole('slider', { name: '播放进度', exact: true });
  await expect(seek).toHaveAttribute('aria-valuemax', '60');
  await expect(seek).toHaveAttribute('aria-valuenow', '25');
  await expect(page.locator('[data-seek-mark]')).toHaveCount(1);
  await seek.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => fixture.state.position).toBe(10);
  await expect(seek).toHaveAttribute('aria-valuenow', '30');
});

test('右键菜单：跳转到时间读三种写法并拦下读不出与超出时长的输入，逐帧前进一帧，复制当前画面进剪贴板', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const fixture = await openVideo(page);
  const region = page.getByRole('region', { name: '视频', exact: true });
  const picture = region.locator('[data-video-status]');
  const osd = region.locator('[role="status"][data-shown]');
  await expect(picture).toHaveAttribute('data-video-status', 'ready');

  await picture.click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^跳转到时间…/ }).click();
  const dialog = page.getByRole('dialog', { name: '跳转到时间' });
  const time = dialog.getByRole('textbox', { name: '时间' });
  // 打开时写着当前位置
  await expect(time).toHaveValue('0:05');
  await time.fill('1:60');
  await time.press('Enter');
  await expect(dialog).toContainText('请输入时:分:秒、分:秒或秒数');
  await time.fill('2:00');
  await time.press('Enter');
  await expect(dialog).toContainText('超出时长 1:00');
  await time.fill('0:30');
  await time.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => fixture.state.position).toBe(30);

  // 暂停中，容器没报帧率时按每秒 30 帧走一帧
  await picture.click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^逐帧前进/ }).click();
  await expect.poll(() => fixture.state.position).toBeCloseTo(30 + 1 / 30, 3);

  await picture.click({ button: 'right' });
  await page.getByRole('menuitem', { name: '复制当前画面', exact: true }).click();
  await expect(osd).toHaveText('已复制当前画面');
  expect(
    await page.evaluate(async () =>
      (await navigator.clipboard.read()).flatMap((item) => item.types),
    ),
  ).toContain('image/png');

  // 键：Ctrl+G 打开跳转对话框，逗号后退一帧
  await region.focus();
  await page.keyboard.press('Control+g');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  // 关掉对话框后焦点回到视频页，按键才归视频页认领
  await expect(region).toBeFocused();
  await page.keyboard.press(',');
  await expect.poll(() => fixture.state.position).toBeCloseTo(30, 3);
});

test('右键菜单的音画同步：每点一下画面提前 50 毫秒，菜单不关，旁边写着当前偏移；复位回到 0', async ({
  page,
}) => {
  await openVideo(page);
  const picture = page
    .getByRole('region', { name: '视频', exact: true })
    .locator('[data-video-status]');
  await expect(picture).toHaveAttribute('data-video-status', 'ready');
  await picture.click({ button: 'right' });
  const sync = page.getByRole('menuitem', { name: /^音画同步/ });
  await expect(sync).toContainText('0 毫秒');
  await sync.click();
  const earlier = page.getByRole('menuitem', { name: '画面提前 50 毫秒', exact: true });
  await earlier.click();
  await earlier.click();
  await expect(sync).toContainText('画面提前 100 毫秒');
  await page.getByRole('menuitem', { name: '复位', exact: true }).click();
  await picture.click({ button: 'right' });
  await expect(sync).toContainText('0 毫秒');
});

test.describe('Apple MV', () => {
  test('悬停解出关键帧，主画面与声音留在原位，换档无索引时只显示时间', async ({ page }) => {
    const fixture = await openAppleVideo(page);
    const video = page.getByRole('region', { name: '视频', exact: true }).locator('video');
    await expect
      .poll(() => video.evaluate((item: HTMLVideoElement) => item.currentTime))
      .toBeCloseTo(1, 1);
    const seek = page.getByRole('slider', { name: '播放进度', exact: true });
    const tooltip = page.getByRole('tooltip');
    const frame = tooltip.locator('img');
    await seek.hover();
    await expect(frame).toBeVisible();
    await expect
      .poll(() => frame.evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBeGreaterThan(0);
    const src = await frame.getAttribute('src');
    expect(src).toMatch(/^blob:/);
    expect(await video.evaluate((item: HTMLVideoElement) => item.currentTime)).toBeCloseTo(1, 1);
    expect(fixture.state.position).toBe(1);
    await page.getByRole('button', { name: '画质：1080P' }).click();
    await page.getByRole('menuitemradio', { name: '720P', exact: true }).click();
    await expect(page.getByRole('button', { name: '画质：720P' })).toBeVisible();
    await expect(video).toHaveAttribute('src', /&q=720$/);
    await seek.hover();
    await expect(tooltip).toContainText(/0:0[12]/);
    await expect(frame).toHaveCount(0);
    expect(fixture.errors).toEqual([]);
    // 已撤回的对象地址会产生预期的资源错误，放在其余页面错误核对之后
    expect(
      await page.evaluate(async (url) => {
        if (!url) return false;
        return fetch(url).then(
          () => false,
          () => true,
        );
      }, src),
    ).toBe(true);
  });

  test('新档视频不可用时恢复旧档与原位置，仍可换到正常档', async ({ page }) => {
    const fixture = await openAppleVideo(page);
    const video = page.getByRole('region', { name: '视频', exact: true }).locator('video');
    await expect(video).toHaveAttribute('data-visible', 'true');
    const original = await video.getAttribute('src');
    const menu = page.getByRole('button', { name: '画质：1080P' });
    await menu.click();
    await page.getByRole('menuitemradio', { name: '480P', exact: true }).click();
    await expect(page.getByText('画质切换失败', { exact: true })).toBeVisible({ timeout: 17000 });
    await expect(video).toHaveAttribute('src', original ?? '');
    await expect
      .poll(() => video.evaluate((item: HTMLVideoElement) => item.currentTime))
      .toBeCloseTo(1, 1);
    await menu.click();
    await page.getByRole('menuitemradio', { name: '720P', exact: true }).click();
    await expect(page.getByRole('button', { name: '画质：720P' })).toBeVisible();
    expect(fixture.state.position).toBe(1);
    expect(fixture.errors).toEqual([]);
  });
});

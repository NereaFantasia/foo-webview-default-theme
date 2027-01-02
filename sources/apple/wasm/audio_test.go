package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	amcore "github.com/SyngUp/amcore-hiro-go"
	"github.com/SyngUp/amcore-hiro-go/ampapi"
	"github.com/SyngUp/amcore-hiro-go/hls"
	"github.com/SyngUp/amcore-hiro-go/playback"
)

type roundTripper func(*http.Request) (*http.Response, error)

func (f roundTripper) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }

func fairPlayPlaylist(keyURI string) string {
	return `#EXTM3U
#EXT-X-VERSION:7
#EXT-X-TARGETDURATION:6
#EXT-X-KEY:METHOD=SAMPLE-AES,URI="` + keyURI + `",KEYFORMAT="com.apple.streamingkeydelivery"
#EXT-X-MAP:URI="init.mp4"
#EXTINF:6.0,
segment.m4s
#EXT-X-ENDLIST
`
}

func TestLicenseRefusalCode(t *testing.T) {
	if got := failureCode(audioError(ampapi.PlaybackError{FailureType: "3062"})); got != codeLicenseRefused {
		t.Errorf("failureType 3062: code = %q, want %q", got, codeLicenseRefused)
	}
	if got := failureCode(audioError(ampapi.LicenseError{Status: 3062})); got != codeLicenseRefused {
		t.Errorf("license status 3062: code = %q, want %q", got, codeLicenseRefused)
	}
}

// 目录里有、但没有可播放版本的歌，不能报成连不上服务
func TestMissingStreamIsUnplayable(t *testing.T) {
	for _, err := range []error{
		playback.ErrNoEnhancedHLS,
		fmt.Errorf("song 1: %w", playback.ErrNoEnhancedHLS),
		fmt.Errorf("request device m3u8: %w", amcore.ErrNoHLSPlaylist),
	} {
		if got := failureCode(err); got != codeUnplayable {
			t.Errorf("%v: code = %q, want %q", err, got, codeUnplayable)
		}
	}
}

type catalogManifests struct {
	cached map[string]error
	fresh  error
}

func (m catalogManifests) M3U8(ctx context.Context, id string) (string, error) {
	const address = "https://aod-ssl.itunes.apple.com/master.m3u8"
	if err, ok := m.cached[id]; ok {
		markManifestHit(ctx, amcore.PlaybackCacheEvent{Op: "m3u8", AdamID: id, Tier: "memory"})
		return address, err
	}
	return address, m.fresh
}

func (m catalogManifests) InvalidateM3U8(_ context.Context, id string) {
	delete(m.cached, id)
}

func TestDownloadRechecksCachedMissingManifest(t *testing.T) {
	missing := fmt.Errorf("清单查询：%w", amcore.ErrNoHLSPlaylist)
	mgr := catalogManifests{cached: map[string]error{"1": missing, "2": missing, "3": nil}}
	in := audioInput{ID: "1", Quality: "320k"}
	if _, err := in.manifest(t.Context(), mgr); failureCode(err) != codeUnplayable {
		t.Fatalf("预取应沿用当前清单状态，实际错误 %v", err)
	}
	in.Download = true
	if address, err := in.manifest(t.Context(), mgr); err != nil || address == "" {
		t.Fatalf("下载应能读到恢复后的清单，实际错误 %v", err)
	}
	mgr.fresh = failure(codeRateLimited)
	in.ID = "3"
	if _, err := in.manifest(t.Context(), mgr); err != nil {
		t.Fatalf("已缓存的可用清单应继续有效，实际错误 %v", err)
	}
	in.ID = "2"
	if _, err := in.manifest(t.Context(), mgr); failureCode(err) != codeRateLimited {
		t.Fatalf("刷新清单时应保留限流错误，实际错误 %v", err)
	}
	mgr.fresh = missing
	if _, err := in.manifest(t.Context(), mgr); failureCode(err) != codeUnplayable {
		t.Fatalf("重新查询后仍无清单时应报告不可用，实际错误 %v", err)
	}
}

func TestAudioSelectionChecksKnownSize(t *testing.T) {
	const master = "#EXTM3U\n" + `#EXT-X-STREAM-INF:BANDWIDTH=267800,CODECS="mp4a.40.2",AUDIO="audio-stereo-256"` + "\na.m3u8\n"
	for _, tc := range []struct {
		name     string
		download bool
		size     int64
		want     string
	}{
		{"下载长度未知", true, 0, ""},
		{"超过 512 MiB 仍保留下载音质", true, (512 << 20) + 1, ""},
		{"下载含文件头正好达到 1 GiB", true, (1 << 30) - 100, ""},
		{"下载含文件头超过 1 GiB 一字节", true, (1 << 30) - 99, codeAudioTooLarge},
		{"整首播放长度未知", false, 0, ""},
		{"整首播放含文件头正好达到 512 MiB", false, (512 << 20) - 100, ""},
		{"整首播放含文件头超过 512 MiB 一字节", false, (512 << 20) - 99, codeAudioTooLarge},
	} {
		t.Run(tc.name, func(t *testing.T) {
			playlist := strings.Replace(fairPlayPlaylist("skd://one"), `URI="init.mp4"`, `URI="a.mp4",BYTERANGE="100@0"`, 1)
			if tc.size > 0 {
				playlist = strings.Replace(playlist, "segment.m4s", fmt.Sprintf("#EXT-X-BYTERANGE:%d@100\na.mp4", tc.size), 1)
			}
			upstream := newApple(map[string]func(*http.Request) (int, string){
				"/master.m3u8": reply(200, master),
				"/a.m3u8":      reply(200, playlist),
			})
			c := newCatalog(upstream, "")
			in := audioInput{ID: "1", Quality: "320k", Download: tc.download}
			sel, _, _, err := c.selectNativeStream(t.Context(), catalogManifests{}, in)
			if tc.want == "" {
				if err != nil || sel == nil {
					t.Fatalf("应保留此音质，实际错误 %v", err)
				}
			} else if err == nil || failureCode(err) != tc.want {
				t.Fatalf("应报告 %s，实际错误 %v", tc.want, err)
			}
		})
	}
}

func TestSongStreamAndDownloadLimits(t *testing.T) {
	const address = "https://aod-ssl.itunes.apple.com/long.m4a"
	media := &hls.MediaPlaylist{MediaURI: address, MapRange: &hls.ByteRange{Length: 100}}
	asset := &audioAsset{media: media, keyURI: "one"}
	for _, tc := range []struct {
		total   int64
		input   audioInput
		allowed bool
	}{
		{512 << 20, audioInput{stream: true}, true},
		{576_154_508, audioInput{stream: true, Quality: "flac24bit"}, true},
		{1 << 30, audioInput{stream: true}, true},
		{(1 << 30) + 1, audioInput{stream: true}, false},
		{(512 << 20) + 101, audioInput{Download: true}, true},
		{1 << 30, audioInput{Download: true}, true},
		{(1 << 30) + 1, audioInput{Download: true}, false},
	} {
		media.Segments = nil
		for offset := int64(100); offset < tc.total; {
			length := min(4<<20, tc.total-offset)
			media.Segments = append(media.Segments, hls.Segment{
				URI: address, KeyURI: "one",
				ByteRange: &hls.ByteRange{Length: length, Offset: offset, HasOffset: true},
			})
			offset += length
		}
		limit := tc.input.byteLimit()
		_, web := streamSegments(asset, limit)
		_, _, native := nativeStreamSegments(media, []string{"one"}, limit)
		if audioExceedsLimit(media, limit) {
			if tc.allowed {
				t.Fatalf("%d 字节的音轨被误拒绝", tc.total)
			}
			continue
		}
		if web != tc.allowed || native != tc.allowed {
			t.Fatalf("下载=%t，大小=%d，网页=%t，原生=%t", tc.input.Download, tc.total, web, native)
		}
	}
}

func TestDownloadDistinguishesMissingFormatFromMissingManifest(t *testing.T) {
	const master = "#EXTM3U\n" + `#EXT-X-STREAM-INF:BANDWIDTH=258000,CODECS="mp4a.40.2",AUDIO="audio-stereo-256-binaural"` + "\near.m3u8\n"
	c := newCatalog(newApple(map[string]func(*http.Request) (int, string){
		"/master.m3u8": reply(200, master),
	}), "")
	in := audioInput{ID: "1", Quality: "320k", Download: true}
	if _, _, _, err := c.selectNativeStream(t.Context(), catalogManifests{}, in); failureCode(err) != codeNoCompatibleAudio {
		t.Fatalf("没有立体声音轨时应报告格式不兼容，实际错误 %v", err)
	}
	missing := catalogManifests{fresh: amcore.ErrNoHLSPlaylist}
	if _, _, _, err := c.selectNativeStream(t.Context(), missing, in); failureCode(err) != codeUnplayable {
		t.Fatalf("缺少清单时应报告没有可用音频，实际错误 %v", err)
	}
}

func TestAudioPlaybackSeparatesMembershipFromExpiredToken(t *testing.T) {
	for name, item := range map[string]struct {
		webStatus  int
		webBody    string
		storefront []int
		want       string
	}{
		"无订阅返回403":          {403, `{}`, []int{200, 200}, codeMembership},
		"无订阅返回2002":         {200, `{"failureType":"2002"}`, []int{200, 200}, codeMembership},
		"令牌失效返回403":         {403, `{}`, []int{200, 401}, codeAuthentication},
		"令牌失效返回2002":        {200, `{"failureType":"2002"}`, []int{200, 401}, codeAuthentication},
		"播放响应403但无法核对账号地区": {403, `{}`, []int{200, 500}, codeUnavailable},
	} {
		reads := 0
		upstream := newApple(map[string]func(*http.Request) (int, string){
			storefrontPath: func(*http.Request) (int, string) {
				status := item.storefront[min(reads, len(item.storefront)-1)]
				reads++
				return status, `{"data":[{"id":"cn","attributes":{"defaultLanguageTag":"zh-Hans-CN"}}]}`
			},
			webPlaybackPath:     reply(item.webStatus, item.webBody),
			"/v1/storefronts/us": reply(200, `{"data":[]}`),
		})
		if _, code := text(t, upstream, "audio-stream", withToken(`"id":"535824738","quality":"320k"`)); code != item.want {
			t.Errorf("%s: code = %q, want %q", name, code, item.want)
		}
	}
}

func TestAudioCDNForbiddenIsNotAuthenticationError(t *testing.T) {
	upstream := newApple(map[string]func(*http.Request) (int, string){
		"/segment.m4s": reply(403, "forbidden"),
	})
	if _, err := newCatalog(upstream, "").fetchAudioBytes(t.Context(), "https://aod-ssl.itunes.apple.com/segment.m4s", nil, 1024); failureCode(err) != codeUnavailable {
		t.Fatalf("cdn 403: code = %q, want %q", failureCode(err), codeUnavailable)
	}
}

func TestOversizedAudioResponse(t *testing.T) {
	upstream := roundTripper(func(*http.Request) (*http.Response, error) {
		return &http.Response{
			StatusCode: http.StatusOK, ContentLength: audioByteLimit + 1, Body: http.NoBody,
		}, nil
	})
	_, err := newCatalog(upstream, "").fetchAudioBytes(t.Context(), "https://aod-ssl.itunes.apple.com/test", nil, audioByteLimit)
	if err == nil || failureCode(err) != "audio-too-large" {
		t.Fatalf("音频响应声明的大小超限，实际错误 %v", err)
	}
}

func TestEmptyAudioPartStopsPendingReads(t *testing.T) {
	started := make(chan struct{})
	stopped := make(chan struct{})
	upstream := roundTripper(func(req *http.Request) (*http.Response, error) {
		if req.URL.Path == "/empty" {
			<-started
			return &http.Response{StatusCode: http.StatusOK, Body: http.NoBody}, nil
		}
		close(started)
		<-req.Context().Done()
		close(stopped)
		return nil, req.Context().Err()
	})
	media := hls.MediaPlaylist{Segments: []hls.Segment{
		{URI: "https://aod-ssl.itunes.apple.com/empty", ByteRange: &hls.ByteRange{Length: 1}},
		{URI: "https://aod-ssl.itunes.apple.com/next", ByteRange: &hls.ByteRange{Length: 1}},
	}}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	pipe := newCatalog(upstream, "").pipeAudioParts(ctx, &media, nativeAudioWorkers, audioByteLimit)
	defer pipe.Close()
	if _, err := io.ReadAll(pipe); failureCode(err) != codeUnreadable {
		t.Fatalf("空分段应报告数据无效，实际错误 %v", err)
	}
	select {
	case <-stopped:
	case <-time.After(2 * time.Second):
		t.Fatal("读取已失败，后续分段的请求仍未中止")
	}
}

func TestUnknownAudioPartsHonorTheRemainingLimit(t *testing.T) {
	upstream := newApple(map[string]func(*http.Request) (int, string){
		"/init": reply(200, "ab"),
		"/last": reply(200, "cde"),
	})
	media := &hls.MediaPlaylist{
		MediaURI: "https://aod-ssl.itunes.apple.com/init",
		Segments: []hls.Segment{{URI: "https://aod-ssl.itunes.apple.com/last"}},
	}
	c := newCatalog(upstream, "")
	for _, limit := range []int64{5, 4} {
		pipe := c.pipeAudioParts(t.Context(), media, nativeAudioWorkers, limit)
		received, err := io.ReadAll(pipe)
		_ = pipe.Close()
		if limit == 5 {
			if err != nil || string(received) != "abcde" {
				t.Fatalf("恰好到达上限时应保留全部内容，得到 %q，错误 %v", received, err)
			}
		} else if failureCode(err) != codeAudioTooLarge || string(received) != "ab" {
			t.Fatalf("超限的分片不应交给读者，得到 %q，错误 %v", received, err)
		}
	}
}

func TestAudioPartsBackpressureAndEarlyClose(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		second := make(chan struct{})
		stopped := make(chan struct{})
		upstream := roundTripper(func(req *http.Request) (*http.Response, error) {
			if req.URL.Path == "/first" {
				return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader("abc"))}, nil
			}
			close(second)
			<-req.Context().Done()
			close(stopped)
			return nil, req.Context().Err()
		})
		media := &hls.MediaPlaylist{Segments: []hls.Segment{
			{URI: "https://aod-ssl.itunes.apple.com/first"},
			{URI: "https://aod-ssl.itunes.apple.com/second"},
		}}
		pipe := newCatalog(upstream, "").pipeAudioParts(t.Context(), media, audioSegmentWorkers, downloadByteLimit)
		defer pipe.Close()
		var data [3]byte
		if _, err := io.ReadFull(pipe, data[:1]); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		select {
		case <-second:
			t.Fatal("上一片尚未写完就开始了另一个未知长度的请求")
		default:
		}
		if _, err := io.ReadFull(pipe, data[1:]); err != nil || string(data[:]) != "abc" {
			t.Fatalf("恢复读取时数据不完整，错误 %v", err)
		}
		<-second
		if err := pipe.Close(); err != nil {
			t.Fatal(err)
		}
		select {
		case <-stopped:
		default:
			t.Fatal("关闭管道后仍有未结束的请求")
		}
	})
}

func TestWebAudioKeepsSegmentOrder(t *testing.T) {
	upstream := newApple(map[string]func(*http.Request) (int, string){
		"/init.mp4": reply(200, "init"),
		"/seg-a":    reply(200, "a"),
		"/seg-b":    reply(200, "b"),
	})
	text := `#EXTM3U
#EXT-X-VERSION:7
#EXT-X-TARGETDURATION:6
#EXT-X-MAP:URI="init.mp4"
#EXTINF:6.0,
seg-a
#EXTINF:6.0,
seg-b
#EXT-X-ENDLIST
`
	media, err := hls.ParseMediaPlaylist(text, "https://aod-ssl.itunes.apple.com/list.m3u8")
	if err != nil {
		t.Fatal(err)
	}
	pipe := newCatalog(upstream, "").pipeAudioParts(t.Context(), &media, audioSegmentWorkers, audioByteLimit)
	defer pipe.Close()
	got, err := io.ReadAll(pipe)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != "initab" {
		t.Errorf("audio bytes = %q, want initab", got)
	}
}

func TestFindAudioAssetPrefersCBCP256(t *testing.T) {
	upstream := newApple(map[string]func(*http.Request) (int, string){
		"/high.m3u8": reply(200, fairPlayPlaylist("skd://high")),
		"/low.m3u8":  reply(200, fairPlayPlaylist("skd://low")),
	})
	c := newCatalog(upstream, "")
	song := playbackSong{Assets: []playbackAsset{
		{URL: "https://aod-ssl.itunes.apple.com/low.m3u8", Flavor: "34:cbcp64"},
		{URL: "https://aod-ssl.itunes.apple.com/high.m3u8", Flavor: "30:cbcp256"},
	}}
	for _, quality := range []string{"320k", "128k", "flac"} {
		asset, err := c.findAudioAsset(t.Context(), song, quality)
		if err != nil {
			t.Fatalf("%s: %v", quality, err)
		}
		if asset.keyURI != "skd://high" || len(asset.media.Segments) != 1 {
			t.Errorf("%s: keyURI=%q segments=%d, want skd://high and 1", quality, asset.keyURI, len(asset.media.Segments))
		}
		if asset.quality == nil || *asset.quality != "320k" {
			t.Errorf("%s: AAC 256 没有报告音质", quality)
		}
	}
	fallbackSong := playbackSong{Assets: []playbackAsset{
		{URL: "https://aod-ssl.itunes.apple.com/low.m3u8", Flavor: "34:cbcp64"},
	}}
	asset, err := c.findAudioAsset(t.Context(), fallbackSong, "320k")
	if err != nil {
		t.Fatalf("fallback: %v", err)
	}
	if asset.keyURI != "skd://low" || asset.quality != nil {
		t.Errorf("fallback keyURI=%q, want skd://low without quality", asset.keyURI)
	}
}

func TestLicenseRefusalDoesNotRetry(t *testing.T) {
	attempts := 0
	upstream := roundTripper(func(*http.Request) (*http.Response, error) {
		attempts++
		return &http.Response{
			StatusCode: http.StatusOK,
			Header:     http.Header{},
			Body:       http.NoBody,
		}, nil
	})
	guard := &upstreamGuard{next: upstream, until: map[string]time.Time{}}
	for _, path := range []string{webPlaybackPath, audioLicensePath} {
		attempts = 0
		req, _ := http.NewRequestWithContext(t.Context(), http.MethodPost, "https://"+accountHost+path, strings.NewReader("{}"))
		resp, err := guard.RoundTrip(req)
		if err != nil || resp.StatusCode != http.StatusOK {
			t.Fatalf("%s: resp=%v err=%v", path, resp, err)
		}
		if attempts != 1 {
			t.Errorf("%s: attempts = %d, want 1", path, attempts)
		}
	}
}

func TestStreamSegmentsChecksSingleFileByteRange(t *testing.T) {
	single := `#EXTM3U
#EXT-X-VERSION:7
#EXT-X-TARGETDURATION:10
#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://one",KEYFORMAT="com.apple.streamingkeydelivery"
#EXT-X-MAP:URI="track.mp4",BYTERANGE="974@0"
#EXTINF:9.98,
#EXT-X-BYTERANGE:1000@974
track.mp4
#EXTINF:9.98,
#EXT-X-BYTERANGE:2000@1974
track.mp4
#EXT-X-ENDLIST
`
	media, err := hls.ParseMediaPlaylist(single, "https://aod-ssl.itunes.apple.com/list.m3u8")
	if err != nil {
		t.Fatal(err)
	}
	segs, ok := streamSegments(&audioAsset{keyURI: "skd://one", media: &media}, audioByteLimit)
	if !ok || len(segs) != 2 || segs[0].Offset != 974 || segs[1].Offset != 1974 {
		t.Fatalf("single-file: ok=%t segs=%+v", ok, segs)
	}

	multiFile := `#EXTM3U
#EXT-X-VERSION:7
#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://one",KEYFORMAT="com.apple.streamingkeydelivery"
#EXT-X-MAP:URI="init.mp4"
#EXTINF:6.0,
seg0.m4s
#EXT-X-ENDLIST
`
	media2, err := hls.ParseMediaPlaylist(multiFile, "https://aod-ssl.itunes.apple.com/list.m3u8")
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := streamSegments(&audioAsset{keyURI: "skd://one", media: &media2}, audioByteLimit); ok {
		t.Fatal("multi-file playlist without BYTERANGE should not be streamable")
	}

	multiKey := `#EXTM3U
#EXT-X-VERSION:7
#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://one",KEYFORMAT="com.apple.streamingkeydelivery"
#EXT-X-MAP:URI="track.mp4",BYTERANGE="974@0"
#EXTINF:6.0,
#EXT-X-BYTERANGE:1000@974
track.mp4
#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://two",KEYFORMAT="com.apple.streamingkeydelivery"
#EXTINF:6.0,
#EXT-X-BYTERANGE:1000@1974
track.mp4
#EXT-X-ENDLIST
`
	media3, err := hls.ParseMediaPlaylist(multiKey, "https://aod-ssl.itunes.apple.com/list.m3u8")
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := streamSegments(&audioAsset{keyURI: "skd://one", media: &media3}, audioByteLimit); ok {
		t.Fatal("multi-key playlist should fall back instead of streaming")
	}
}

// 只有 AAC 256 的曲目没有增强清单，要换取用户令牌改走网页播放；其他失败照原样报告
func TestSongWithoutEnhancedManifestUsesWebPlayback(t *testing.T) {
	for _, tc := range []struct {
		native error
		web    bool
	}{
		{fmt.Errorf("清单查询：%w", amcore.ErrNoHLSPlaylist), true},
		{fmt.Errorf("song 1: %w", playback.ErrNoEnhancedHLS), true},
		{failure(codeRateLimited), false},
		{nil, false},
	} {
		dir := t.TempDir()
		seedAccount(t, dir, "listener@example.com")
		upstream := newApple(nil)
		c := newCatalogWithNative(upstream, "", dir, nil)
		_, err := c.openSong(t.Context(), `{"id":"913803072","quality":"320k"}`,
			func(context.Context, audioInput) (any, error) { return nil, tc.native }, c.audioStream)
		if err := c.mgr.Close(); err != nil {
			t.Fatal(err)
		}
		if asked := len(upstream.calls) > 0; asked != tc.web {
			t.Errorf("%v：换取令牌 %t，预期 %t", tc.native, asked, tc.web)
		}
		if !tc.web && !errors.Is(err, tc.native) {
			t.Errorf("%v：实际错误 %v", tc.native, err)
		}
	}
}

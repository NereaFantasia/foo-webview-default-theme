package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"

	amcore "github.com/SyngUp/amcore-hiro-go"
	"github.com/SyngUp/amcore-hiro-go/ampapi"
	"github.com/SyngUp/amcore-hiro-go/fairplay"
	"github.com/SyngUp/amcore-hiro-go/hls"
	"github.com/SyngUp/amcore-hiro-go/mp4"
	"github.com/SyngUp/amcore-hiro-go/playback"
)

const (
	webPlaybackPath     = "/WebObjects/MZPlay.woa/wa/webPlayback"
	audioLicensePath    = "/WebObjects/MZPlay.woa/wa/acquireWebPlaybackLicense"
	fpsCertificateURL   = "https://s.mzstatic.com/skdtool_2021_certbundle.bin"
	audioByteLimit      = 512 << 20
	downloadByteLimit   = 1 << 30
	audioBufferBytes    = 64 << 20
	playlistByteLimit   = 8 << 20
	audioSegmentWorkers = 4
	audioUserAgent      = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.3"
)

type audioInput struct {
	ID       string `json:"id"`
	Quality  string `json:"quality"`
	Mix      string `json:"mix,omitempty"`
	Token    string `json:"token"`
	Download bool   `json:"download,omitempty"`
	stream   bool
}

// 分片播放只需先读索引，单曲上限与下载相同。整首回退要等全部写完才能起播，采用较小的上限
func (in audioInput) byteLimit() int64 {
	if in.Download || in.stream {
		return downloadByteLimit
	}
	return audioByteLimit
}

// 清单可能只标出部分长度。已知字节数超限时立即返回，未知部分仍由读取时的上限约束
func audioExceedsLimit(media *hls.MediaPlaylist, left int64) bool {
	if media.MediaURI != "" && media.MapRange != nil && media.MapRange.Length > 0 {
		if media.MapRange.Length > left {
			return true
		}
		left -= media.MapRange.Length
	}
	for _, seg := range media.Segments {
		if seg.ByteRange == nil || seg.ByteRange.Length <= 0 {
			continue
		}
		if seg.ByteRange.Length > left {
			return true
		}
		left -= seg.ByteRange.Length
	}
	return false
}

type audioResult struct {
	Path           string   `json:"path"`
	ActualQuality  *string  `json:"actualQuality,omitempty"`
	ActualMix      string   `json:"actualMix,omitempty"`
	AvailableMixes []string `json:"availableMixes"`
	Codec          string   `json:"codec,omitempty"`
	SampleRate     int      `json:"sampleRate,omitempty"`
	BitDepth       int      `json:"bitDepth,omitempty"`
}

type audioStreamSegment struct {
	URL      string  `json:"url,omitempty"`
	Offset   int64   `json:"offset"`
	Length   int64   `json:"length"`
	Duration float64 `json:"duration"`
	KeyIndex int     `json:"keyIndex"`
}

type audioStreamKey struct {
	KeyBase64 string `json:"key"`
	IVBase64  string `json:"iv"`
}

// audioStreamPlan 是流式解密所需的一次性计划，仅在后端来源包进程内使用
type audioStreamPlan struct {
	Streamable         bool                 `json:"streamable"`
	MediaURL           string               `json:"mediaUrl,omitempty"`
	InitBase64         string               `json:"init,omitempty"`
	KeyBase64          string               `json:"key,omitempty"`
	IVBase64           string               `json:"iv,omitempty"`
	Keys               []audioStreamKey     `json:"keys,omitempty"`
	DefaultKeyIndex    int                  `json:"defaultKeyIndex,omitempty"`
	UseSampleDescIndex bool                 `json:"useSampleDescIndex,omitempty"`
	Codec              string               `json:"codec,omitempty"`
	ActualQuality      *string              `json:"actualQuality,omitempty"`
	ActualMix          string               `json:"actualMix,omitempty"`
	AvailableMixes     []string             `json:"availableMixes"`
	ALACCookieBase64   string               `json:"alacCookie,omitempty"`
	Duration           float64              `json:"duration,omitempty"`
	Segments           []audioStreamSegment `json:"segments,omitempty"`
}

type playbackAsset struct {
	URL    string `json:"URL"`
	Flavor string `json:"flavor"`
}

type playbackSong struct {
	SongID           string          `json:"songId"`
	HLSPlaylistURL   string          `json:"hls-playlist-url"`
	MPHLSPlaylistURL string          `json:"mp-hls-playlist-url"`
	Assets           []playbackAsset `json:"assets"`
}

type playbackResponse struct {
	FailureType string          `json:"failureType"`
	Status      json.RawMessage `json:"status"`
	SongList    []playbackSong  `json:"songList"`
}

type audioAsset struct {
	url     string
	keyURI  string
	media   *hls.MediaPlaylist
	quality *string
}

// openSong 用设备会话取音频。Apple 只给部分曲目提供增强清单，其余曲目仅有 AAC 256，经网页播放取得
func (c *catalog) openSong(
	ctx context.Context,
	input string,
	native func(context.Context, audioInput) (any, error),
	web func(context.Context, user, audioInput) (any, error),
) (any, error) {
	return decoded(input, func(in audioInput) (any, error) {
		if in.Token == "" && c.hasNativeAccount() {
			out, err := native(ctx, in)
			if !errors.Is(err, amcore.ErrNoHLSPlaylist) && !errors.Is(err, playback.ErrNoEnhancedHLS) {
				return out, err
			}
		}
		return private(ctx, c, input, web)
	})
}

func numericID(value string) bool {
	if value == "" || len(value) > 20 {
		return false
	}
	for _, ch := range value {
		if ch < '0' || ch > '9' {
			return false
		}
	}
	return true
}

func (c *catalog) resolveAudioAsset(ctx context.Context, who user, in audioInput) (*audioAsset, *fairplay.Key, error) {
	if !numericID(in.ID) {
		return nil, nil, failure(codeInvalid)
	}
	var response playbackResponse
	if err := c.api.PostWebPlayback(ctx, "https://"+accountHost+webPlaybackPath, who.token, map[string]any{"salableAdamId": in.ID}, &response); err != nil {
		return nil, nil, audioError(err)
	}
	if response.FailureType != "" {
		switch response.FailureType {
		case "2002":
			return nil, nil, ampapi.PlaybackError{Endpoint: "webPlayback", FailureType: "2002"}
		case "3062":
			return nil, nil, failure(codeLicenseRefused)
		case "3076", "3077":
			return nil, nil, failure(codeNotFound)
		default:
			return nil, nil, failure(codeUnavailable)
		}
	}
	if len(response.SongList) == 0 {
		return nil, nil, failure(codeNotFound)
	}
	asset, err := c.findAudioAsset(ctx, response.SongList[0], in.Quality)
	if err != nil {
		return nil, nil, err
	}
	if audioExceedsLimit(asset.media, in.byteLimit()) {
		return nil, nil, failure(codeAudioTooLarge)
	}
	key, err := c.fairPlayKey(ctx, who.token, in.ID, asset.keyURI)
	if err != nil {
		return nil, nil, err
	}
	return asset, key, nil
}

// streamSegments 检查媒体播放列表是否为单文件、单一密钥且连续带字节范围的分片布局
func streamSegments(asset *audioAsset, limit int64) ([]audioStreamSegment, bool) {
	if asset == nil || asset.media == nil {
		return nil, false
	}
	media := asset.media
	if media.MediaURI == "" || media.MapRange == nil || media.MapRange.Length <= 0 || len(media.Segments) == 0 {
		return nil, false
	}
	for _, uri := range media.Keys {
		if uri != "" && uri != hls.PrefetchKey && uri != asset.keyURI {
			return nil, false
		}
	}
	segments := make([]audioStreamSegment, 0, len(media.Segments))
	for _, seg := range media.Segments {
		if seg.URI != media.MediaURI || seg.Discontinuity || seg.ByteRange == nil || seg.ByteRange.Length <= 0 {
			return nil, false
		}
		if seg.KeyURI != "" && seg.KeyURI != asset.keyURI {
			return nil, false
		}
		start := seg.ByteRange.Offset
		if start < 0 {
			return nil, false
		}
		if seg.ByteRange.Length > limit {
			return nil, false
		}
		limit -= seg.ByteRange.Length
		segments = append(segments, audioStreamSegment{
			Offset:   start,
			Length:   seg.ByteRange.Length,
			Duration: seg.Duration,
		})
	}
	return segments, true
}

// audioStream 返回单文件分片流式解密所需的明文初始化段、分片偏移与内容密钥；不满足条件时答 streamable=false 由调用方回退整首解密
func (c *catalog) audioStream(ctx context.Context, who user, in audioInput) (any, error) {
	in.stream = true
	asset, key, err := c.resolveAudioAsset(ctx, who, in)
	if err != nil {
		return nil, err
	}
	segments, ok := streamSegments(asset, in.byteLimit())
	if !ok {
		return audioStreamPlan{Streamable: false}, nil
	}
	initBytes, err := c.fetchAudioBytes(ctx, asset.media.MediaURI, asset.media.MapRange, playlistByteLimit)
	if err != nil {
		return nil, err
	}
	initSeg, _, err := mp4.ReadInitSegment(bytes.NewReader(initBytes), 0)
	if err != nil {
		return audioStreamPlan{Streamable: false}, nil
	}
	encInfo := mp4.InspectInitEncryption(initSeg)
	switch encInfo.Scheme {
	case "cbc2", "cbcs", "cbc1":
	default:
		return audioStreamPlan{Streamable: false}, nil
	}
	if encInfo.DefaultPerSampleIVSize != 0 || (encInfo.DefaultCryptByteBlock != 0 && encInfo.DefaultSkipByteBlock != 0) {
		return audioStreamPlan{Streamable: false}, nil
	}
	if encInfo.Codec != "mp4a" {
		return audioStreamPlan{Streamable: false}, nil
	}
	if _, err := mp4.PrepareInit(initSeg, mp4.InitOptions{DurationSeconds: asset.media.Duration}); err != nil {
		return audioStreamPlan{Streamable: false}, nil
	}
	var cleanInit bytes.Buffer
	if err := initSeg.Encode(&cleanInit); err != nil {
		return audioStreamPlan{Streamable: false}, nil
	}
	return audioStreamPlan{
		Streamable: true,
		MediaURL:   asset.media.MediaURI,
		InitBase64: base64.StdEncoding.EncodeToString(cleanInit.Bytes()),
		KeyBase64:  base64.StdEncoding.EncodeToString(key.KeyBytes()),
		IVBase64:   base64.StdEncoding.EncodeToString(key.IVBytes()),
		Keys: []audioStreamKey{{
			KeyBase64: base64.StdEncoding.EncodeToString(key.KeyBytes()),
			IVBase64:  base64.StdEncoding.EncodeToString(key.IVBytes()),
		}},
		Codec:          "mp4a",
		ActualQuality:  asset.quality,
		ActualMix:      nativeMix(hls.CodecAAC),
		AvailableMixes: []string{},
		Duration:       asset.media.Duration,
		Segments:       segments,
	}, nil
}

// audio 用现有的网页用户令牌取一首歌的 AAC HLS，换 FairPlay 密钥并解密为 faststart M4A
// 网页播放返回的是带 EXT-X-KEY 的媒体播放列表，不经过原生 amcore 设备会话
func (c *catalog) audio(ctx context.Context, who user, in audioInput) (any, error) {
	asset, key, err := c.resolveAudioAsset(ctx, who, in)
	if err != nil {
		return nil, err
	}
	out, err := openAudioOutput()
	if err != nil {
		return nil, err
	}
	keep := false
	defer func() {
		if !keep {
			out.discard()
		}
	}()
	decrypter, err := mp4.NewFairPlayDecrypter(key)
	if err != nil {
		return nil, err
	}
	pipe := c.pipeAudioParts(ctx, asset.media, audioSegmentWorkers, in.byteLimit())
	defer pipe.Close()
	_, err = mp4.DecryptToProgressiveM4A(ctx, pipe, out, func(int, bool) (mp4.SampleDecrypter, error) {
		return decrypter, nil
	}, mp4.ProgressiveDecryptOptions{
		DurationSeconds: asset.media.Duration,
		Workers:         2,
		VerifyInline:    true,
	})
	if err != nil {
		return nil, err
	}
	if err := out.close(); err != nil {
		return nil, err
	}
	keep = true
	return audioResult{
		Path:           out.path,
		ActualQuality:  asset.quality,
		ActualMix:      nativeMix(hls.CodecAAC),
		AvailableMixes: []string{},
	}, nil
}

func audioError(err error) error {
	if err == nil {
		return nil
	}
	var playback ampapi.PlaybackError
	if errors.As(err, &playback) && playback.FailureType == "3062" {
		return failure(codeLicenseRefused)
	}
	var playbackPtr *ampapi.PlaybackError
	if errors.As(err, &playbackPtr) && playbackPtr.FailureType == "3062" {
		return failure(codeLicenseRefused)
	}
	var licenseErr ampapi.LicenseError
	if errors.As(err, &licenseErr) && (licenseErr.Status == 3062 || licenseErr.ErrorCode == "3062") {
		return failure(codeLicenseRefused)
	}
	if ampapi.IsUserTokenRejected(err) {
		// 保留原始拒绝错误，交由 account.go 的 private 再查 /v1/me/storefront 区分令牌失效与无订阅
		return err
	}
	if ampapi.IsRegionUnavailable(err) {
		return failure(codeNotFound)
	}
	return err
}

func (c *catalog) findAudioAsset(ctx context.Context, song playbackSong, _ string) (*audioAsset, error) {
	// 网页播放只对外提供一档 AAC 256，各请求档位均优先选 cbcp256，避免退到 64k
	const desired = "cbcp256"
	var preferred, rest []playbackAsset
	for _, asset := range song.Assets {
		if asset.URL == "" {
			continue
		}
		if strings.Contains(strings.ToLower(asset.Flavor), desired) {
			preferred = append(preferred, asset)
		} else {
			rest = append(rest, asset)
		}
	}
	urls := make([]string, 0, len(song.Assets)+2)
	for _, asset := range append(preferred, rest...) {
		urls = append(urls, asset.URL)
	}
	if song.HLSPlaylistURL != "" {
		urls = append(urls, song.HLSPlaylistURL)
	}
	if song.MPHLSPlaylistURL != "" {
		urls = append(urls, song.MPHLSPlaylistURL)
	}
	var lastErr error
	for i, rawURL := range urls {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		media, keyURI, err := c.readAudioPlaylist(ctx, rawURL)
		if err != nil {
			lastErr = err
			continue
		}
		if keyURI != "" {
			asset := &audioAsset{url: rawURL, keyURI: keyURI, media: media}
			if i < len(preferred) {
				asset.quality = nativeActualQuality(hls.CodecAAC, 0)
			}
			return asset, nil
		}
	}
	if lastErr != nil {
		return nil, lastErr
	}
	return nil, failure(codeUnsupported)
}

func (c *catalog) readAudioPlaylist(ctx context.Context, rawURL string) (*hls.MediaPlaylist, string, error) {
	text, err := c.fetchAudioText(ctx, rawURL)
	if err != nil {
		return nil, "", err
	}
	mediaURL := rawURL
	if hls.IsMasterPlaylist(text) {
		variants := hls.ParseAudioMaster(text, rawURL)
		if len(variants) == 0 {
			return nil, "", failure(codeUnreadable)
		}
		pick := variants[0]
		for _, variant := range variants {
			if strings.Contains(strings.ToLower(variant.Codecs), "mp4a") {
				pick = variant
				break
			}
		}
		if pick.URI == "" {
			return nil, "", failure(codeUnreadable)
		}
		mediaURL = pick.URI
		text, err = c.fetchAudioText(ctx, mediaURL)
		if err != nil {
			return nil, "", err
		}
	}
	media, err := hls.ParseMediaPlaylist(text, mediaURL)
	if err != nil {
		return nil, "", err
	}
	for _, uri := range media.Keys {
		if uri != "" && uri != hls.PrefetchKey && strings.HasPrefix(uri, "skd://") {
			return &media, uri, nil
		}
	}
	return &media, "", nil
}

func (c *catalog) fairPlayCert(ctx context.Context) ([]byte, error) {
	c.certMu.Lock()
	cached := c.cert
	c.certMu.Unlock()
	if len(cached) > 0 {
		return cached, nil
	}
	cert, err := c.fetchAudioBytes(ctx, fpsCertificateURL, nil, playlistByteLimit)
	if err != nil {
		return nil, err
	}
	if _, err := fairplay.SelectLeafCert(cert); err != nil {
		return nil, failure(codeUnreadable)
	}
	c.certMu.Lock()
	c.cert = cert
	c.certMu.Unlock()
	return cert, nil
}

func (c *catalog) fairPlayKey(ctx context.Context, token, adamID, keyURI string) (*fairplay.Key, error) {
	cert, err := c.fairPlayCert(ctx)
	if err != nil {
		return nil, err
	}
	var id uint64
	if _, err := fmt.Sscanf(adamID, "%d", &id); err != nil {
		return nil, failure(codeInvalid)
	}
	artifact, err := fairplay.BuildSPC(fairplay.SPCRequest{CertDER: cert, KeyURI: keyURI, AdamID: id})
	if err != nil {
		return nil, err
	}
	license, err := c.api.AcquireWebPlaybackLicense(ctx, token, adamID, ampapi.KeySystemFairPlay, keyURI, artifact.Data)
	if err != nil {
		return nil, audioError(err)
	}
	if len(license) == 0 {
		return nil, failure(codeUnreadable)
	}
	message, err := fairplay.ParseCKC(license)
	if err != nil {
		return nil, failure(codeUnreadable)
	}
	material, err := fairplay.UnwrapCKC(message, artifact.Materials.R1, artifact.Materials.AntiReplaySeed, artifact.Materials.SK)
	if err != nil {
		return nil, failure(codeUnreadable)
	}
	return fairplay.NewKey(material.Key, material.IV)
}

func (c *catalog) fetchAudioText(ctx context.Context, rawURL string) (string, error) {
	body, err := c.fetchAudioBytes(ctx, rawURL, nil, playlistByteLimit)
	if err != nil {
		return "", err
	}
	return string(body), nil
}

func (c *catalog) fetchAudioBytes(ctx context.Context, rawURL string, byteRange *hls.ByteRange, limit int64) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", audioUserAgent)
	req.Header.Set("Accept", "*/*")
	if byteRange != nil {
		start := byteRange.Offset
		if !byteRange.HasOffset {
			start = 0
		}
		if byteRange.Length <= 0 {
			return nil, failure(codeUnreadable)
		}
		req.Header.Set("Range", fmt.Sprintf("bytes=%d-%d", start, start+byteRange.Length-1))
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		// 媒体 CDN 与证书地址不携带用户令牌，401/403 不属于账号失效
		return nil, failure(codeUnavailable)
	}
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusPartialContent {
		return nil, fmt.Errorf("audio request HTTP %d", resp.StatusCode)
	}
	audio := limit == audioBufferBytes || limit == audioByteLimit
	if audio && resp.ContentLength > limit {
		return nil, failure(codeAudioTooLarge)
	}
	if byteRange != nil && byteRange.Length < limit {
		if resp.ContentLength > byteRange.Length {
			return nil, failure(codeUnreadable)
		}
		limit = byteRange.Length
	}
	var body []byte
	if received, ok := resp.Body.(*bufferedResponse); ok {
		body = received.Bytes()
	} else {
		var data bytes.Buffer
		if byteRange != nil && byteRange.Length <= audioBufferBytes && byteRange.Length <= limit {
			data.Grow(int(byteRange.Length) + bytes.MinRead)
		}
		if _, err := data.ReadFrom(io.LimitReader(resp.Body, limit+1)); err != nil {
			return nil, err
		}
		body = data.Bytes()
	}
	if int64(len(body)) > limit {
		if byteRange != nil && byteRange.Length <= limit {
			return nil, failure(codeUnreadable)
		}
		if audio {
			return nil, failure(codeAudioTooLarge)
		}
		return nil, failure(codeUnsupported)
	}
	if byteRange != nil && int64(len(body)) != byteRange.Length {
		return nil, failure(codeUnreadable)
	}
	return body, nil
}

type audioPart struct {
	url       string
	byteRange *hls.ByteRange
}

type audioProgressKey struct{}

type audioPipe struct {
	*io.PipeReader
	cancel context.CancelCauseFunc
	done   <-chan struct{}
}

// 消费者可能在第一片到达前就退出，关闭管道时也要取消并收回尚未完成的请求
func (p *audioPipe) Close() error {
	p.cancel(context.Canceled)
	err := p.PipeReader.Close()
	<-p.done
	return err
}

// 原生与网页音轨共用按序读取管道。先为下一片预留字节数，写入消费者后才归还。
// 未声明长度的单片独占缓冲，避免多个未知大小的响应在内存里等待
func (c *catalog) pipeAudioParts(ctx context.Context, media *hls.MediaPlaylist, workers int, limit int64) io.ReadCloser {
	parts := make([]audioPart, 0, len(media.Segments)+1)
	if media.MediaURI != "" {
		parts = append(parts, audioPart{url: media.MediaURI, byteRange: media.MapRange})
	}
	for _, seg := range media.Segments {
		parts = append(parts, audioPart{url: seg.URI, byteRange: seg.ByteRange})
	}
	run, cancel := context.WithCancelCause(ctx)
	progress, _ := ctx.Value(audioProgressKey{}).(func())
	reader, writer := io.Pipe()
	done := make(chan struct{})
	go func() {
		var active sync.WaitGroup
		stop := context.AfterFunc(run, func() { _ = writer.CloseWithError(context.Cause(run)) })
		defer func() {
			stop()
			_ = writer.CloseWithError(context.Cause(run))
			cancel(nil)
			active.Wait()
			close(done)
		}()
		if len(parts) == 0 || workers <= 0 {
			cancel(failure(codeUnreadable))
			return
		}
		type pendingPart struct {
			reserved int64
			ready    chan []byte
		}
		pending := make([]pendingPart, 0, workers)
		free := int64(audioBufferBytes)
		for len(parts) > 0 || len(pending) > 0 {
			for len(parts) > 0 && len(pending) < workers && run.Err() == nil {
				part := parts[0]
				size := int64(audioBufferBytes)
				if part.byteRange != nil {
					size = part.byteRange.Length
					if size <= 0 {
						cancel(failure(codeUnreadable))
						return
					}
					if size > audioBufferBytes {
						cancel(failure(codeAudioTooLarge))
						return
					}
				}
				if size > free {
					break
				}
				free -= size
				parts = parts[1:]
				ready := make(chan []byte, 1)
				pending = append(pending, pendingPart{reserved: size, ready: ready})
				active.Go(func() {
					data, err := c.fetchAudioBytes(run, part.url, part.byteRange, audioBufferBytes)
					if err != nil {
						cancel(err)
					} else if len(data) == 0 {
						cancel(failure(codeUnreadable))
					} else {
						ready <- data
					}
				})
			}
			if run.Err() != nil {
				return
			}
			next := pending[0]
			select {
			case <-run.Done():
				return
			case data := <-next.ready:
				if int64(len(data)) > limit {
					cancel(failure(codeAudioTooLarge))
					return
				}
				if _, err := writer.Write(data); err != nil {
					cancel(err)
					return
				}
				limit -= int64(len(data))
				if progress != nil {
					progress()
				}
				free += next.reserved
				pending = pending[1:]
			}
		}
	}()
	return &audioPipe{PipeReader: reader, cancel: cancel, done: done}
}

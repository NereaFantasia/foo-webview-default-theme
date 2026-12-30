package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	mp4ff "github.com/Eyevinn/mp4ff/mp4"
	amcore "github.com/SyngUp/amcore-hiro-go"
	"github.com/SyngUp/amcore-hiro-go/ampapi"
	"github.com/SyngUp/amcore-hiro-go/hls"
	"github.com/SyngUp/amcore-hiro-go/mp4"
)

const (
	mvMasterCacheTTL   = 10 * time.Minute
	mvMasterCacheMax   = 16
	videoByteLimit     = 1 << 30
	nativeVideoWorkers = 6
)

type cachedMVMaster struct {
	manifest  ampapi.WebPlaybackVideo
	master    *hls.MasterPlaylist
	fetchedAt time.Time
}

type mvInput struct {
	ID   string `json:"id"`
	Tier int    `json:"tier,omitempty"`
}

type mvTierInfo struct {
	ID           int     `json:"id"`
	Name         string  `json:"name"`
	Width        int     `json:"width,omitempty"`
	Height       int     `json:"height,omitempty"`
	Codecs       string  `json:"codecs,omitempty"`
	FrameRate    float64 `json:"frameRate,omitempty"`
	Bandwidth    int     `json:"bandwidth,omitempty"`
	DynamicRange string  `json:"dynamicRange,omitempty"`
}

type mvTierEntry struct {
	info    mvTierInfo
	variant hls.VideoVariant
}

type mvInfoReply struct {
	Tiers    []mvTierInfo `json:"tiers"`
	Selected *mvTierInfo  `json:"selected,omitempty"`
}

// videoStreamPlan 是 MV 视频流式解密计划，仅在后端来源包进程内使用
type videoStreamPlan struct {
	Streamable         bool                 `json:"streamable"`
	MediaURL           string               `json:"mediaUrl,omitempty"`
	InitBase64         string               `json:"init,omitempty"`
	Keys               []audioStreamKey     `json:"keys,omitempty"`
	DefaultKeyIndex    int                  `json:"defaultKeyIndex,omitempty"`
	UseSampleDescIndex bool                 `json:"useSampleDescIndex,omitempty"`
	Scheme             string               `json:"scheme,omitempty"`
	CryptByteBlock     int                  `json:"cryptByteBlock,omitempty"`
	SkipByteBlock      int                  `json:"skipByteBlock,omitempty"`
	PerSampleIVSize    int                  `json:"perSampleIVSize,omitempty"`
	Codec              string               `json:"codec,omitempty"`
	Duration           float64              `json:"duration,omitempty"`
	Segments           []audioStreamSegment `json:"segments,omitempty"`
}

type videoResult struct {
	Path   string `json:"path"`
	Codec  string `json:"codec,omitempty"`
	Width  int    `json:"width,omitempty"`
	Height int    `json:"height,omitempty"`
}

func (c *catalog) clearMVMasters() {
	c.mvMasterMu.Lock()
	c.mvMasters = nil
	c.mvMasterMu.Unlock()
}

func (c *catalog) fetchPlaylistTextWithBase(ctx context.Context, rawURL string) (string, string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return "", "", err
	}
	req.Header.Set("User-Agent", audioUserAgent)
	req.Header.Set("Accept", "*/*")
	resp, err := c.http.Do(req)
	if err != nil {
		return "", "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		return "", "", failure(codeUnavailable)
	}
	if resp.StatusCode != http.StatusOK {
		return "", "", fmt.Errorf("playlist request HTTP %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, playlistByteLimit+1))
	if err != nil {
		return "", "", err
	}
	if int64(len(body)) > playlistByteLimit {
		return "", "", failure(codeUnsupported)
	}
	base := rawURL
	if resp.Request != nil && resp.Request.URL != nil {
		base = resp.Request.URL.String()
	}
	return string(body), base, nil
}

func (c *catalog) resolveMVMaster(ctx context.Context, mgr *amcore.Manager, adamID string) (ampapi.WebPlaybackVideo, *hls.MasterPlaylist, error) {
	now := time.Now()
	c.mvMasterMu.Lock()
	if cached, ok := c.mvMasters[adamID]; ok && now.Sub(cached.fetchedAt) < mvMasterCacheTTL && cached.master != nil {
		c.mvMasterMu.Unlock()
		return cached.manifest, cached.master, nil
	}
	c.mvMasterMu.Unlock()

	manifest, err := mgr.WebPlaybackMusicVideo(ctx, adamID)
	if err != nil {
		return ampapi.WebPlaybackVideo{}, nil, audioError(err)
	}
	if strings.TrimSpace(manifest.HLSPlaylistURL) == "" {
		return ampapi.WebPlaybackVideo{}, nil, failure(codeUnsupported)
	}
	text, base, err := c.fetchPlaylistTextWithBase(ctx, manifest.HLSPlaylistURL)
	if err != nil {
		return ampapi.WebPlaybackVideo{}, nil, err
	}
	master, err := hls.ParseMasterPlaylist(text, base)
	if err != nil {
		return ampapi.WebPlaybackVideo{}, nil, failure(codeUnreadable)
	}

	c.mvMasterMu.Lock()
	if c.mvMasters == nil {
		c.mvMasters = make(map[string]cachedMVMaster, mvMasterCacheMax)
	}
	if len(c.mvMasters) >= mvMasterCacheMax {
		var oldestKey string
		var oldestAt time.Time
		for k, entry := range c.mvMasters {
			if oldestKey == "" || entry.fetchedAt.Before(oldestAt) {
				oldestKey = k
				oldestAt = entry.fetchedAt
			}
		}
		if oldestKey != "" {
			delete(c.mvMasters, oldestKey)
		}
	}
	c.mvMasters[adamID] = cachedMVMaster{
		manifest:  manifest,
		master:    master,
		fetchedAt: now,
	}
	c.mvMasterMu.Unlock()
	return manifest, master, nil
}

func mvDynamicRange(v hls.VideoVariant) string {
	if v.IsSDR() {
		return "sdr"
	}
	switch strings.ToUpper(strings.TrimSpace(v.VideoRange)) {
	case "HLG":
		return "hlg"
	case "PQ":
		return "pq"
	default:
		return ""
	}
}

// mvPlayableTiers 从主清单筛选内建 FairPlay 可解的视频档位，优先仅保留 WebView2 通用可解的 AVC 变体
func mvPlayableTiers(master *hls.MasterPlaylist) []mvTierEntry {
	if master == nil {
		return nil
	}
	ordered, err := hls.OrderMVVideoVariants(master.Variants, hls.MVSelectOptions{
		Quality:       "best",
		Codec:         hls.VideoCodecH264,
		DynamicRange:  hls.VideoRangeSDR,
		AllowFairPlay: true,
	})
	if err != nil || len(ordered) == 0 {
		return nil
	}
	var avcOnly []hls.VideoVariant
	for _, v := range ordered {
		if v.IsAVC() {
			avcOnly = append(avcOnly, v)
		}
	}
	pool := ordered
	if len(avcOnly) > 0 {
		pool = avcOnly
	}
	seen := make(map[int]bool, len(pool))
	tiers := make([]mvTierEntry, 0, 4)
	for _, v := range pool {
		eff := v.EffectiveHeight()
		if eff <= 0 || seen[eff] {
			continue
		}
		seen[eff] = true
		tiers = append(tiers, mvTierEntry{
			info: mvTierInfo{
				ID:           eff,
				Name:         fmt.Sprintf("%dP", eff),
				Width:        v.Width,
				Height:       v.Height,
				Codecs:       strings.TrimSpace(v.Codecs),
				FrameRate:    v.FrameRate,
				Bandwidth:    v.Bandwidth,
				DynamicRange: mvDynamicRange(v),
			},
			variant: v,
		})
	}
	return tiers
}

func pickMVTier(tiers []mvTierEntry, requested int) (mvTierEntry, bool) {
	if len(tiers) == 0 {
		return mvTierEntry{}, false
	}
	if requested <= 0 {
		return tiers[0], true
	}
	for _, entry := range tiers {
		if entry.info.ID == requested {
			return entry, true
		}
	}
	for _, entry := range tiers {
		if entry.info.ID < requested {
			return entry, true
		}
	}
	return tiers[len(tiers)-1], true
}

func fairPlayMVKeyURIs(pl hls.EncryptedMediaPlaylist) []string {
	var out []string
	seen := map[string]bool{}
	add := func(uri string) {
		uri = strings.TrimSpace(uri)
		if uri == "" || seen[uri] {
			return
		}
		seen[uri] = true
		out = append(out, uri)
	}
	for _, k := range pl.Keys {
		if strings.EqualFold(k.Format, hls.FairPlayKeyFormat) {
			add(k.URI)
		}
	}
	for _, seg := range pl.Segments {
		if k, ok := seg.KeyFor(hls.FairPlayKeyFormat); ok {
			add(k.URI)
		} else if strings.HasPrefix(strings.TrimSpace(seg.KeyURI), "skd://") {
			add(seg.KeyURI)
		}
	}
	return out
}

func mvSegmentFairPlayURI(seg hls.Segment) (uri string, clear bool, ok bool) {
	if k, found := seg.KeyFor(hls.FairPlayKeyFormat); found && strings.TrimSpace(k.URI) != "" {
		return strings.TrimSpace(k.URI), false, true
	}
	if trimmed := strings.TrimSpace(seg.KeyURI); strings.HasPrefix(trimmed, "skd://") {
		return trimmed, false, true
	}
	if len(seg.DRMKeys) == 0 && strings.TrimSpace(seg.KeyURI) == "" {
		return "", true, true
	}
	return "", false, false
}

// mvPlaylistSegments 解析 MV 媒体播放列表，同时兼容单文件字节范围与多 URL 独立分片
func mvPlaylistSegments(
	pl hls.EncryptedMediaPlaylist,
	keyURIs []string,
	maxBytes int64,
	allowClear bool,
) ([]audioStreamSegment, []bool, bool) {
	if !pl.IsContinuous() || strings.TrimSpace(pl.InitURI) == "" || len(pl.Segments) == 0 {
		return nil, nil, false
	}
	indexOf := make(map[string]int, len(keyURIs))
	for i, uri := range keyURIs {
		if uri != "" {
			indexOf[uri] = i
		}
	}
	used := make([]bool, len(keyURIs))
	segments := make([]audioStreamSegment, 0, len(pl.Segments))
	var totalBytes int64
	for _, seg := range pl.Segments {
		if strings.TrimSpace(seg.URI) == "" || seg.Discontinuity {
			return nil, nil, false
		}
		uri, isClear, hasFairPlay := mvSegmentFairPlayURI(seg)
		if !hasFairPlay {
			return nil, nil, false
		}
		keyIdx := -1
		if isClear {
			if !allowClear {
				return nil, nil, false
			}
		} else {
			idx, ok := indexOf[uri]
			if !ok {
				return nil, nil, false
			}
			keyIdx = idx
			used[idx] = true
		}
		var segURL string
		var offset, length int64
		if seg.URI != pl.InitURI || seg.ByteRange == nil {
			segURL = seg.URI
		}
		if seg.ByteRange != nil {
			if seg.ByteRange.Offset < 0 || seg.ByteRange.Length <= 0 {
				return nil, nil, false
			}
			offset = seg.ByteRange.Offset
			length = seg.ByteRange.Length
			totalBytes += length
			if totalBytes > maxBytes {
				return nil, nil, false
			}
		}
		segments = append(segments, audioStreamSegment{
			URL:      segURL,
			Offset:   offset,
			Length:   length,
			Duration: seg.Duration,
			KeyIndex: keyIdx,
		})
	}
	return segments, used, true
}

func (c *catalog) acquireMVFairPlayKeys(
	ctx context.Context,
	mgr *amcore.Manager,
	adamID string,
	manifest ampapi.WebPlaybackVideo,
	keyURIs []string,
	used []bool,
	stsdCount int,
) ([]audioStreamKey, error) {
	opts := amcore.FairPlayMusicVideoKeyOptions{
		KeyServerURL: manifest.KeyServerURL,
		KeyCertURL:   manifest.KeyCertURL,
	}
	keys := make([]audioStreamKey, len(keyURIs))
	var fallbackKey *audioStreamKey
	for i, uri := range keyURIs {
		need := (i < len(used) && used[i]) || (stsdCount > 1 && i < stsdCount) || len(keyURIs) == 1
		if !need {
			continue
		}
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		var keyBytes, ivBytes []byte
		if uri == hls.PrefetchKey {
			if fp, err := mgr.Key(ctx, amcore.PrefetchAdamID, uri); err == nil && fp != nil {
				keyBytes, ivBytes = fp.KeyBytes(), fp.IVBytes()
			}
		}
		if len(keyBytes) == 0 {
			km, err := mgr.AcquireFairPlayMusicVideoKey(ctx, adamID, uri, opts)
			if err != nil {
				return nil, audioError(err)
			}
			if km == nil || km.Key == nil {
				return nil, failure(codeUnreadable)
			}
			keyBytes, ivBytes = km.Key.KeyBytes(), km.Key.IVBytes()
		}
		if len(keyBytes) != 16 || len(ivBytes) != 16 {
			return nil, failure(codeUnreadable)
		}
		entry := audioStreamKey{
			KeyBase64: base64.StdEncoding.EncodeToString(keyBytes),
			IVBase64:  base64.StdEncoding.EncodeToString(ivBytes),
		}
		keys[i] = entry
		if fallbackKey == nil {
			cp := entry
			fallbackKey = &cp
		}
	}
	if fallbackKey == nil {
		return nil, nil
	}
	for i := range keys {
		if keys[i].KeyBase64 == "" {
			keys[i] = *fallbackKey
		}
	}
	return keys, nil
}

type videoInitStreamInfo struct {
	stsdCount       int
	cryptByteBlock  int
	skipByteBlock   int
	perSampleIVSize int
}

func trackHandler(trak *mp4ff.TrakBox) string {
	if trak == nil || trak.Mdia == nil || trak.Mdia.Hdlr == nil {
		return ""
	}
	return trak.Mdia.Hdlr.HandlerType
}

// inspectNativeVideoInitStreamable 在 PrepareInit 折叠样本描述前检查视频轨 stsd 数量与加密参数一致性。
// 画面轨必须排在第一条，其后只允许隐藏字幕轨（clcp），由 Node 侧封装时丢弃
func inspectNativeVideoInitStreamable(initSeg *mp4ff.InitSegment) (videoInitStreamInfo, bool) {
	if initSeg == nil || initSeg.Moov == nil || len(initSeg.Moov.Traks) == 0 {
		return videoInitStreamInfo{}, false
	}
	trak := initSeg.Moov.Traks[0]
	if trackHandler(trak) != "vide" {
		return videoInitStreamInfo{}, false
	}
	for _, extra := range initSeg.Moov.Traks[1:] {
		if trackHandler(extra) != "clcp" {
			return videoInitStreamInfo{}, false
		}
	}
	if trak.Mdia.Minf == nil || trak.Mdia.Minf.Stbl == nil || trak.Mdia.Minf.Stbl.Stsd == nil {
		return videoInitStreamInfo{}, false
	}
	children := trak.Mdia.Minf.Stbl.Stsd.Children
	if len(children) == 0 {
		return videoInitStreamInfo{}, false
	}
	info := videoInitStreamInfo{stsdCount: len(children)}
	hasTenc := false
	for _, child := range children {
		entry, ok := child.(*mp4ff.VisualSampleEntryBox)
		if !ok {
			return videoInitStreamInfo{}, false
		}
		sinf := entry.Sinf
		if sinf == nil {
			for _, sub := range entry.Children {
				if box, ok := sub.(*mp4ff.SinfBox); ok {
					sinf = box
					break
				}
			}
		}
		if sinf == nil || sinf.Schi == nil || sinf.Schi.Tenc == nil {
			continue
		}
		tenc := sinf.Schi.Tenc
		if tenc.DefaultPerSampleIVSize != 0 && tenc.DefaultPerSampleIVSize != 8 && tenc.DefaultPerSampleIVSize != 16 {
			return videoInitStreamInfo{}, false
		}
		if !hasTenc {
			hasTenc = true
			info.cryptByteBlock = int(tenc.DefaultCryptByteBlock)
			info.skipByteBlock = int(tenc.DefaultSkipByteBlock)
			info.perSampleIVSize = int(tenc.DefaultPerSampleIVSize)
		} else if info.cryptByteBlock != int(tenc.DefaultCryptByteBlock) ||
			info.skipByteBlock != int(tenc.DefaultSkipByteBlock) ||
			info.perSampleIVSize != int(tenc.DefaultPerSampleIVSize) {
			return videoInitStreamInfo{}, false
		}
	}
	return info, true
}

func (c *catalog) mvInfo(ctx context.Context, in mvInput) (any, error) {
	if !numericID(in.ID) {
		return nil, failure(codeInvalid)
	}
	mgr, err := c.ensureManager()
	if err != nil {
		return nil, err
	}
	if !c.hasNativeAccount() {
		return nil, failure(codeAuthentication)
	}
	_, master, err := c.resolveMVMaster(ctx, mgr, in.ID)
	if err != nil {
		return nil, err
	}
	entries := mvPlayableTiers(master)
	if len(entries) == 0 {
		return nil, failure(codeUnsupported)
	}
	tiers := make([]mvTierInfo, len(entries))
	for i, e := range entries {
		tiers[i] = e.info
	}
	picked, ok := pickMVTier(entries, in.Tier)
	var selected *mvTierInfo
	if ok {
		cp := picked.info
		selected = &cp
	}
	return mvInfoReply{Tiers: tiers, Selected: selected}, nil
}

func (c *catalog) selectMVAudioPlaylist(
	ctx context.Context,
	master *hls.MasterPlaylist,
) (hls.EncryptedMediaPlaylist, error) {
	tiers := mvPlayableTiers(master)
	var refVariant hls.VideoVariant
	if len(tiers) > 0 {
		refVariant = tiers[0].variant
	}
	rendition, ok := hls.SelectMVAudioRendition(master, refVariant, hls.VideoAudioAAC)
	if !ok || strings.TrimSpace(rendition.URI) == "" {
		rendition, ok = master.SelectAudioFor(refVariant)
	}
	if !ok || strings.TrimSpace(rendition.URI) == "" {
		return hls.EncryptedMediaPlaylist{}, failure(codeUnsupported)
	}
	text, base, err := c.fetchPlaylistTextWithBase(ctx, rendition.URI)
	if err != nil {
		return hls.EncryptedMediaPlaylist{}, err
	}
	pl, err := hls.ParseEncryptedMediaPlaylist(text, base)
	if err != nil {
		return hls.EncryptedMediaPlaylist{}, failure(codeUnreadable)
	}
	return pl, nil
}

// mvAudioStream 为 MV 的独立 AAC 音轨生成流式解密计划，供 fb2k 直接播放音频而不拉取视频流
func (c *catalog) mvAudioStream(ctx context.Context, in mvInput) (any, error) {
	if !numericID(in.ID) {
		return nil, failure(codeInvalid)
	}
	mgr, err := c.ensureManager()
	if err != nil {
		return nil, err
	}
	if !c.hasNativeAccount() {
		return nil, failure(codeAuthentication)
	}
	manifest, master, err := c.resolveMVMaster(ctx, mgr, in.ID)
	if err != nil {
		if isMVFallbackEligible(ctx, err) {
			return audioStreamPlan{Streamable: false}, nil
		}
		return nil, err
	}
	pl, err := c.selectMVAudioPlaylist(ctx, master)
	if err != nil {
		if isMVFallbackEligible(ctx, err) {
			return audioStreamPlan{Streamable: false}, nil
		}
		return nil, err
	}
	keyURIs := fairPlayMVKeyURIs(pl)
	if len(keyURIs) == 0 {
		return audioStreamPlan{Streamable: false}, nil
	}
	segments, used, ok := mvPlaylistSegments(pl, keyURIs, audioByteLimit, false)
	if !ok {
		return audioStreamPlan{Streamable: false}, nil
	}
	initBytes, err := c.fetchAudioBytes(ctx, pl.InitURI, pl.InitRange, playlistByteLimit)
	if err != nil {
		return nil, err
	}
	initSeg, _, err := mp4.ReadInitSegment(bytes.NewReader(initBytes), 0)
	if err != nil {
		return audioStreamPlan{Streamable: false}, nil
	}
	encInfo := mp4.InspectInitEncryption(initSeg)
	if encInfo.Codec != "mp4a" && encInfo.Codec != "alac" {
		return audioStreamPlan{Streamable: false}, nil
	}
	switch encInfo.Scheme {
	case "cbc2", "cbcs", "cbc1":
	default:
		return audioStreamPlan{Streamable: false}, nil
	}
	stsdCount, initStreamable := inspectNativeInitStreamable(initSeg)
	if !initStreamable || encInfo.DefaultPerSampleIVSize != 0 || (encInfo.DefaultCryptByteBlock != 0 && encInfo.DefaultSkipByteBlock != 0) {
		return audioStreamPlan{Streamable: false}, nil
	}
	keys, err := c.acquireMVFairPlayKeys(ctx, mgr, in.ID, manifest, keyURIs, used, stsdCount)
	if err != nil {
		return nil, err
	}
	if len(keys) == 0 {
		return audioStreamPlan{Streamable: false}, nil
	}
	if _, err := mp4.PrepareInit(initSeg, mp4.InitOptions{DurationSeconds: pl.Duration}); err != nil {
		return audioStreamPlan{Streamable: false}, nil
	}
	var alacCookieBase64 string
	if encInfo.Codec == "alac" {
		cookie, ok := extractAndNormalizeALACInit(initSeg)
		if !ok {
			return audioStreamPlan{Streamable: false}, nil
		}
		alacCookieBase64 = base64.StdEncoding.EncodeToString(cookie)
	}
	var cleanInit bytes.Buffer
	if err := initSeg.Encode(&cleanInit); err != nil {
		return audioStreamPlan{Streamable: false}, nil
	}
	defaultKeyIndex := max(encInfo.DefaultSampleDescIndex-1, 0)
	if defaultKeyIndex >= len(keys) {
		defaultKeyIndex = 0
	}
	return audioStreamPlan{
		Streamable:         true,
		MediaURL:           pl.InitURI,
		InitBase64:         base64.StdEncoding.EncodeToString(cleanInit.Bytes()),
		KeyBase64:          keys[defaultKeyIndex].KeyBase64,
		IVBase64:           keys[defaultKeyIndex].IVBase64,
		Keys:               keys,
		DefaultKeyIndex:    defaultKeyIndex,
		UseSampleDescIndex: stsdCount > 1 && stsdCount <= len(keys),
		Codec:              encInfo.Codec,
		ALACCookieBase64:   alacCookieBase64,
		Duration:           pl.Duration,
		Segments:           segments,
	}, nil
}

// mvVideoStream 为 MV 视频轨生成 CBCS/CBC1 流式解密计划，供 Node 侧按需拖动解密并封装为标准 faststart MP4
func (c *catalog) mvVideoStream(ctx context.Context, in mvInput) (any, error) {
	if !numericID(in.ID) {
		return nil, failure(codeInvalid)
	}
	mgr, err := c.ensureManager()
	if err != nil {
		return nil, err
	}
	if !c.hasNativeAccount() {
		return nil, failure(codeAuthentication)
	}
	manifest, master, err := c.resolveMVMaster(ctx, mgr, in.ID)
	if err != nil {
		if isMVFallbackEligible(ctx, err) {
			return videoStreamPlan{Streamable: false}, nil
		}
		return nil, err
	}
	picked, ok := pickMVTier(mvPlayableTiers(master), in.Tier)
	if !ok {
		return videoStreamPlan{Streamable: false}, nil
	}
	text, base, err := c.fetchPlaylistTextWithBase(ctx, picked.variant.URI)
	if err != nil {
		return nil, err
	}
	pl, err := hls.ParseEncryptedMediaPlaylist(text, base)
	if err != nil {
		return videoStreamPlan{Streamable: false}, nil
	}
	keyURIs := fairPlayMVKeyURIs(pl)
	segments, used, ok := mvPlaylistSegments(pl, keyURIs, videoByteLimit, true)
	if !ok {
		return videoStreamPlan{Streamable: false}, nil
	}
	initBytes, err := c.fetchAudioBytes(ctx, pl.InitURI, pl.InitRange, playlistByteLimit)
	if err != nil {
		return nil, err
	}
	initSeg, _, err := mp4.ReadInitSegment(bytes.NewReader(initBytes), 0)
	if err != nil {
		return videoStreamPlan{Streamable: false}, nil
	}
	encInfo := mp4.InspectInitEncryption(initSeg)
	vInfo, initStreamable := inspectNativeVideoInitStreamable(initSeg)
	if !initStreamable {
		return videoStreamPlan{Streamable: false}, nil
	}
	scheme := encInfo.Scheme
	switch scheme {
	case "", "cbcs", "cbc1", "cbc2":
	default:
		return videoStreamPlan{Streamable: false}, nil
	}
	var keys []audioStreamKey
	if scheme == "" {
		scheme = "none"
		for _, u := range used {
			if u {
				return videoStreamPlan{Streamable: false}, nil
			}
		}
	} else {
		if len(keyURIs) == 0 {
			return videoStreamPlan{Streamable: false}, nil
		}
		keys, err = c.acquireMVFairPlayKeys(ctx, mgr, in.ID, manifest, keyURIs, used, vInfo.stsdCount)
		if err != nil {
			return nil, err
		}
		if len(keys) == 0 {
			return videoStreamPlan{Streamable: false}, nil
		}
	}
	if _, err := mp4.PrepareInit(initSeg, mp4.InitOptions{DurationSeconds: pl.Duration}); err != nil {
		return videoStreamPlan{Streamable: false}, nil
	}
	var cleanInit bytes.Buffer
	if err := initSeg.Encode(&cleanInit); err != nil {
		return videoStreamPlan{Streamable: false}, nil
	}
	defaultKeyIndex := max(encInfo.DefaultSampleDescIndex-1, 0)
	if len(keys) > 0 && defaultKeyIndex >= len(keys) {
		defaultKeyIndex = 0
	}
	return videoStreamPlan{
		Streamable:         true,
		MediaURL:           pl.InitURI,
		InitBase64:         base64.StdEncoding.EncodeToString(cleanInit.Bytes()),
		Keys:               keys,
		DefaultKeyIndex:    defaultKeyIndex,
		UseSampleDescIndex: len(keys) > 0 && vInfo.stsdCount > 1 && vInfo.stsdCount <= len(keys),
		Scheme:             scheme,
		CryptByteBlock:     vInfo.cryptByteBlock,
		SkipByteBlock:      vInfo.skipByteBlock,
		PerSampleIVSize:    vInfo.perSampleIVSize,
		Codec:              encInfo.Codec,
		Duration:           pl.Duration,
		Segments:           segments,
	}, nil
}

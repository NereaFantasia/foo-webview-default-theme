package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"sync/atomic"

	mp4ff "github.com/Eyevinn/mp4ff/mp4"
	amcore "github.com/SyngUp/amcore-hiro-go"
	"github.com/SyngUp/amcore-hiro-go/hls"
	"github.com/SyngUp/amcore-hiro-go/mp4"
	"github.com/SyngUp/amcore-hiro-go/playback"
)

const nativeAudioWorkers = 6

type nativeCandidate struct {
	codec   string
	maxRate int
	maxBits int
}

func nativeCandidatesFor(quality string) []nativeCandidate {
	switch quality {
	case "flac24bit":
		return []nativeCandidate{
			{codec: hls.CodecALAC, maxRate: 192000, maxBits: 24},
			{codec: hls.CodecAAC},
		}
	case "flac":
		return []nativeCandidate{
			{codec: hls.CodecALAC, maxRate: 48000, maxBits: 24},
			{codec: hls.CodecAAC},
		}
	default:
		return []nativeCandidate{
			{codec: hls.CodecAAC},
		}
	}
}

// 只有清单确实缺少该混音时才继续按原音质选立体声。权限、网络与取消错误由调用方处理
func (in audioInput) candidates() ([]nativeCandidate, error) {
	stereo := nativeCandidatesFor(in.Quality)
	var codec string
	switch in.Mix {
	case "":
		return stereo, nil
	case "binaural":
		codec = hls.CodecAACBinaural
	case "downmix":
		codec = hls.CodecAACDownmix
	default:
		return nil, failure(codeInvalid)
	}
	return append([]nativeCandidate{{codec: codec}}, stereo...), nil
}

// 按选中的音轨报告混音。相同比特率的普通 AAC、双耳和下混听感不同
func nativeMix(codec string) string {
	switch codec {
	case hls.CodecAACBinaural:
		return "binaural"
	case hls.CodecAACDownmix:
		return "downmix"
	case hls.CodecALAC, hls.CodecAAC:
		return "stereo"
	default:
		return ""
	}
}

func nativeActualQuality(codec string, sampleRate int) *string {
	switch codec {
	case hls.CodecALAC:
		q := "flac"
		if sampleRate > 48000 {
			q = "flac24bit"
		}
		return &q
	case hls.CodecAAC:
		q := "320k"
		return &q
	default:
		return nil
	}
}

// 按选轨时相同的规则判断可用混音。空列表表示只有其他版本，未读到有效清单时保留未知
func availableSpatialMixes(master, address string) []string {
	variants := hls.ParseAudioMaster(master, address)
	if len(variants) == 0 {
		return nil
	}
	mixes := []string{}
	for _, codec := range []string{hls.CodecAACBinaural, hls.CodecAACDownmix} {
		if _, err := hls.SelectAudioVariant(variants, codec, hls.SelectOptions{}); err == nil {
			mixes = append(mixes, nativeMix(codec))
		} else {
			var missing hls.CodecNotFoundError
			if !errors.As(err, &missing) {
				return nil
			}
		}
	}
	return mixes
}

type audioManifests interface {
	M3U8(context.Context, string) (string, error)
	InvalidateM3U8(context.Context, string)
}

type manifestHitKey struct{}

// 缓存命中只属于当前查询，同一首的播放、预取和下载可能并发
func markManifestHit(ctx context.Context, ev amcore.PlaybackCacheEvent) {
	if ev.Op == "m3u8" {
		if hit, ok := ctx.Value(manifestHitKey{}).(*atomic.Bool); ok {
			hit.Store(true)
		}
	}
}

func (in audioInput) manifest(ctx context.Context, mgr audioManifests) (string, error) {
	if !in.Download {
		return mgr.M3U8(ctx, in.ID)
	}
	var hit atomic.Bool
	address, err := mgr.M3U8(context.WithValue(ctx, manifestHitKey{}, &hit), in.ID)
	// 下载遇到缓存的「无清单」时重新查询一次。保留可用的清单，不重发刚失败的网络请求
	if hit.Load() && errors.Is(err, amcore.ErrNoHLSPlaylist) && ctx.Err() == nil {
		mgr.InvalidateM3U8(ctx, in.ID)
		return mgr.M3U8(ctx, in.ID)
	}
	return address, err
}

func (c *catalog) selectNativeStream(
	ctx context.Context,
	mgr audioManifests,
	in audioInput,
) (*playback.EnhancedSelection, string, []string, error) {
	candidates, err := in.candidates()
	if err != nil {
		return nil, "", nil, err
	}
	adamID := in.ID
	var lastErr error
	for _, cand := range candidates {
		// 只留本次选轨用到的主清单，重试换了地址时不能沿用上一次的清单
		var master, address string
		sel, err := playback.SelectEnhancedStream(ctx, playback.EnhancedSelectOptions{
			SongID:        adamID,
			Codec:         cand.codec,
			MaxSampleRate: cand.maxRate,
			MaxBitDepth:   cand.maxBits,
			FetchText: func(callCtx context.Context, rawURL string) (string, error) {
				text, err := c.fetchAudioText(callCtx, rawURL)
				if err == nil && hls.IsMasterPlaylist(text) {
					master, address = text, rawURL
				}
				return text, err
			},
			DeviceManifest: func(callCtx context.Context) (string, error) {
				return in.manifest(callCtx, mgr)
			},
			InvalidateDeviceManifest: func(callCtx context.Context) {
				mgr.InvalidateM3U8(callCtx, adamID)
			},
		})
		if err == nil {
			if audioExceedsLimit(&sel.Media, in.byteLimit()) {
				return nil, "", nil, failure(codeAudioTooLarge)
			}
			var mixes []string
			if master != "" && address == sel.MasterURL {
				mixes = availableSpatialMixes(master, address)
			}
			return sel, cand.codec, mixes, nil
		}
		if ctx.Err() != nil {
			return nil, "", nil, ctx.Err()
		}
		var missing hls.CodecNotFoundError
		if errors.As(err, &missing) {
			lastErr = err
			continue
		}
		return nil, "", nil, err
	}
	if lastErr != nil {
		if in.Download {
			return nil, "", nil, failure(codeNoCompatibleAudio)
		}
		return nil, "", nil, failure(codeUnsupported)
	}
	return nil, "", nil, failure(codeNotFound)
}

func nativeKeySource(
	ctx context.Context,
	mgr *amcore.Manager,
	adamID string,
	sel *playback.EnhancedSelection,
) (mp4.KeySource, error) {
	active := map[string]bool{}
	for _, seg := range sel.Media.Segments {
		if seg.KeyURI != "" {
			active[seg.KeyURI] = true
		}
	}
	var uris []string
	for _, uri := range sel.Keys {
		if active[uri] {
			uris = append(uris, uri)
		}
	}
	if len(uris) == 0 {
		uris = sel.Keys
	}
	if len(uris) == 0 {
		return nil, failure(codeUnreadable)
	}
	decrypters := make(map[string]mp4.SampleDecrypter, len(uris))
	for _, uri := range uris {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		reqAdam := adamID
		if uri == hls.PrefetchKey {
			reqAdam = amcore.PrefetchAdamID
		}
		key, err := mgr.Key(ctx, reqAdam, uri)
		if err != nil && reqAdam != adamID && ctx.Err() == nil {
			key, err = mgr.Key(ctx, adamID, uri)
		}
		if err != nil {
			return nil, err
		}
		dec, err := mp4.NewFairPlayDecrypter(key)
		if err != nil {
			return nil, err
		}
		decrypters[uri] = dec
	}
	return func(sdi int, _ bool) (mp4.SampleDecrypter, error) {
		if sdi >= 1 && sdi <= len(sel.Keys) {
			if d, ok := decrypters[sel.Keys[sdi-1]]; ok {
				return d, nil
			}
		}
		if sdi >= 1 && sdi <= len(uris) {
			return decrypters[uris[sdi-1]], nil
		}
		return decrypters[uris[len(uris)-1]], nil
	}, nil
}

// nativeStreamSegments 校验媒体播放列表是否为单文件连续带字节范围的分片布局，允许多个 EXT-X-KEY
func nativeStreamSegments(media *hls.MediaPlaylist, keyURIs []string, limit int64) ([]audioStreamSegment, []bool, bool) {
	if media == nil || media.MediaURI == "" || media.MapRange == nil || media.MapRange.Length <= 0 || len(media.Segments) == 0 || len(keyURIs) == 0 {
		return nil, nil, false
	}
	indexOf := make(map[string]int, len(keyURIs))
	for i, uri := range keyURIs {
		if uri != "" {
			indexOf[uri] = i
		}
	}
	used := make([]bool, len(keyURIs))
	segments := make([]audioStreamSegment, 0, len(media.Segments))
	for _, seg := range media.Segments {
		if seg.URI != media.MediaURI || seg.Discontinuity || seg.ByteRange == nil || seg.ByteRange.Length <= 0 {
			return nil, nil, false
		}
		if seg.ByteRange.Offset < 0 {
			return nil, nil, false
		}
		if seg.KeyURI == "" {
			// METHOD=NONE 明文分片或无声明密钥时回退整轨解密，避免错用默认密钥解密明文
			return nil, nil, false
		}
		keyIdx, ok := indexOf[seg.KeyURI]
		if !ok {
			return nil, nil, false
		}
		used[keyIdx] = true
		if seg.ByteRange.Length > limit {
			return nil, nil, false
		}
		limit -= seg.ByteRange.Length
		segments = append(segments, audioStreamSegment{
			Offset:   seg.ByteRange.Offset,
			Length:   seg.ByteRange.Length,
			Duration: seg.Duration,
			KeyIndex: keyIdx,
		})
	}
	return segments, used, true
}

// inspectNativeInitStreamable 在 PrepareInit 折叠样本描述前检查 stsd 数量与各条目的加密参数；
// Node 流式解密仅支持固定内容 IV 的全块 AES-128-CBC，存在逐样本 IV 或 pattern 加密时回退整轨解密
func inspectNativeInitStreamable(initSeg *mp4ff.InitSegment) (int, bool) {
	if initSeg == nil || initSeg.Moov == nil || len(initSeg.Moov.Traks) != 1 {
		return 0, false
	}
	trak := initSeg.Moov.Traks[0]
	if trak == nil || trak.Mdia == nil || trak.Mdia.Minf == nil || trak.Mdia.Minf.Stbl == nil || trak.Mdia.Minf.Stbl.Stsd == nil {
		return 0, false
	}
	children := trak.Mdia.Minf.Stbl.Stsd.Children
	if len(children) == 0 {
		return 0, false
	}
	for _, child := range children {
		entry, ok := child.(*mp4ff.AudioSampleEntryBox)
		if !ok {
			return 0, false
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
		if tenc.DefaultPerSampleIVSize != 0 {
			return 0, false
		}
		if tenc.DefaultCryptByteBlock != 0 && tenc.DefaultSkipByteBlock != 0 {
			return 0, false
		}
	}
	return len(children), true
}

func findALACConfigBox(children []mp4ff.Box) mp4ff.Box {
	for _, sub := range children {
		if sub.Type() == "alac" {
			return sub
		}
		if wave, ok := sub.(*mp4ff.WaveBox); ok {
			for _, nested := range wave.Children {
				if nested.Type() == "alac" {
					return nested
				}
			}
		}
	}
	return nil
}

// extractAndNormalizeALACInit 从已剥离加密信息的初始化段提取 24 字节 ALAC magic cookie，并归一化 SampleEntry 采样率与位深
func extractAndNormalizeALACInit(initSeg *mp4ff.InitSegment) ([]byte, bool) {
	if initSeg == nil || initSeg.Moov == nil {
		return nil, false
	}
	for _, trak := range initSeg.Moov.Traks {
		if trak.Mdia == nil || trak.Mdia.Minf == nil || trak.Mdia.Minf.Stbl == nil || trak.Mdia.Minf.Stbl.Stsd == nil {
			continue
		}
		for _, child := range trak.Mdia.Minf.Stbl.Stsd.Children {
			entry, ok := child.(*mp4ff.AudioSampleEntryBox)
			if !ok || entry.Type() != "alac" {
				continue
			}
			sub := findALACConfigBox(entry.Children)
			if sub == nil {
				continue
			}
			var buf bytes.Buffer
			if err := sub.Encode(&buf); err != nil {
				return nil, false
			}
			raw := buf.Bytes()
			if len(raw) < 36 {
				return nil, false
			}
			cookie := bytes.Clone(raw[12:36])
			params, err := mp4.ParseALACMagicCookie(cookie)
			if err != nil {
				return nil, false
			}
			mp4.NormalizeALACSampleEntry(entry, params.SampleSize, params.SampleRate)
			return cookie, true
		}
	}
	return nil, false
}

// nativeAudioStream 为单文件连续分片的 ALAC 与 AAC 播放列表生成流式计划（含多密钥与 ALAC magic cookie）；
// 遇到不支持的分片布局或加密模式时答 streamable=false，由调用方回退整轨解密
func (c *catalog) nativeAudioStream(ctx context.Context, in audioInput) (any, error) {
	if !numericID(in.ID) {
		return nil, failure(codeInvalid)
	}
	mgr, err := c.ensureManager()
	if err != nil {
		return nil, err
	}
	in.stream = true
	sel, codec, mixes, err := c.selectNativeStream(ctx, mgr, in)
	if err != nil {
		return nil, err
	}
	if nativeMix(codec) == "" {
		return audioStreamPlan{Streamable: false}, nil
	}
	segments, used, ok := nativeStreamSegments(&sel.Media, sel.Keys, in.byteLimit())
	if !ok {
		return audioStreamPlan{Streamable: false}, nil
	}
	initBytes, err := c.fetchAudioBytes(ctx, sel.Media.MediaURI, sel.Media.MapRange, playlistByteLimit)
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
	// Node 侧流式解密使用固定内容 IV 的全块 AES-128-CBC；遇到逐样本 IV 或 pattern 加密时回退整轨解密
	stsdCount, initStreamable := inspectNativeInitStreamable(initSeg)
	if !initStreamable || encInfo.DefaultPerSampleIVSize != 0 || (encInfo.DefaultCryptByteBlock != 0 && encInfo.DefaultSkipByteBlock != 0) {
		return audioStreamPlan{Streamable: false}, nil
	}

	keys := make([]audioStreamKey, len(sel.Keys))
	var fallbackKey *audioStreamKey
	for i, uri := range sel.Keys {
		// 多 stsd（如 sdi=1 对应预取密钥、sdi=2 对应歌曲密钥）必须拉齐每个样本描述槽位对应的密钥
		need := used[i] || (stsdCount > 1 && i < stsdCount) || len(sel.Keys) == 1
		if !need {
			continue
		}
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		reqAdam := in.ID
		if uri == hls.PrefetchKey {
			reqAdam = amcore.PrefetchAdamID
		}
		key, kErr := mgr.Key(ctx, reqAdam, uri)
		if kErr != nil && reqAdam != in.ID && ctx.Err() == nil {
			key, kErr = mgr.Key(ctx, in.ID, uri)
		}
		if kErr != nil {
			return nil, kErr
		}
		entry := audioStreamKey{
			KeyBase64: base64.StdEncoding.EncodeToString(key.KeyBytes()),
			IVBase64:  base64.StdEncoding.EncodeToString(key.IVBytes()),
		}
		keys[i] = entry
		if fallbackKey == nil {
			copyEntry := entry
			fallbackKey = &copyEntry
		}
	}
	if fallbackKey == nil {
		return audioStreamPlan{Streamable: false}, nil
	}
	for i := range keys {
		if keys[i].KeyBase64 == "" {
			keys[i] = *fallbackKey
		}
	}

	if _, err := mp4.PrepareInit(initSeg, mp4.InitOptions{DurationSeconds: sel.Media.Duration}); err != nil {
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
		MediaURL:           sel.Media.MediaURI,
		InitBase64:         base64.StdEncoding.EncodeToString(cleanInit.Bytes()),
		KeyBase64:          keys[defaultKeyIndex].KeyBase64,
		IVBase64:           keys[defaultKeyIndex].IVBase64,
		Keys:               keys,
		DefaultKeyIndex:    defaultKeyIndex,
		UseSampleDescIndex: stsdCount > 1 && stsdCount <= len(keys),
		Codec:              encInfo.Codec,
		ActualQuality:      nativeActualQuality(codec, sel.Variant.SampleRate),
		ActualMix:          nativeMix(codec),
		AvailableMixes:     mixes,
		ALACCookieBase64:   alacCookieBase64,
		Duration:           sel.Media.Duration,
		Segments:           segments,
	}, nil
}

type alacRepairItem struct {
	PacketBase64 string `json:"packet"`
	NextBase64   string `json:"next,omitempty"`
}

type alacRepairInput struct {
	CookieBase64 string           `json:"cookie"`
	Items        []alacRepairItem `json:"items"`
}

type alacRepairReply struct {
	Packets  []string `json:"packets"`
	Repaired int      `json:"repaired"`
}

// alacRepair 对流式分片中命中的 ALAC 逃逸帧执行与整轨解密一致的损坏检测、误差隐藏与终止位修补
func (c *catalog) alacRepair(in alacRepairInput) (any, error) {
	cookie, err := base64.StdEncoding.DecodeString(in.CookieBase64)
	if err != nil {
		return nil, failure(codeInvalid)
	}
	params, err := mp4.ParseALACMagicCookie(cookie)
	if err != nil {
		return nil, failure(codeInvalid)
	}
	out := make([]string, len(in.Items))
	repaired := 0
	for i, item := range in.Items {
		pkt, err := base64.StdEncoding.DecodeString(item.PacketBase64)
		if err != nil {
			return nil, failure(codeInvalid)
		}
		var nextPkt []byte
		if item.NextBase64 != "" {
			nextPkt, err = base64.StdEncoding.DecodeString(item.NextBase64)
			if err != nil {
				return nil, failure(codeInvalid)
			}
		}
		st := mp4.InspectALACPacket(pkt, params)
		if st.Valid() {
			if st.DamagedEscape() && mp4.ConcealALACEscapePacket(pkt, nextPkt, params) {
				repaired++
			} else if st.NeedsRepair() && mp4.PatchALACPacketTerminator(pkt, st.BodyEndBit) {
				repaired++
			}
		}
		out[i] = base64.StdEncoding.EncodeToString(pkt)
	}
	return alacRepairReply{Packets: out, Repaired: repaired}, nil
}

// nativeAudio 使用原生设备会话拉取 ALAC / Hi-Res / AAC HLS，经流式管道边下边解并启用 ALAC 逃逸帧修复，写出 faststart M4A
func (c *catalog) nativeAudio(ctx context.Context, in audioInput) (any, error) {
	if !numericID(in.ID) {
		return nil, failure(codeInvalid)
	}
	mgr, err := c.ensureManager()
	if err != nil {
		return nil, err
	}
	sel, codec, mixes, err := c.selectNativeStream(ctx, mgr, in)
	if err != nil {
		return nil, err
	}
	keys, err := nativeKeySource(ctx, mgr, in.ID, sel)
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
	pipe := c.pipeAudioParts(ctx, &sel.Media, nativeAudioWorkers, in.byteLimit())
	defer pipe.Close()

	opts := mp4.ProgressiveDecryptOptions{
		DurationSeconds: sel.Media.Duration,
		Workers:         2,
		VerifyInline:    true,
	}
	if codec == hls.CodecALAC {
		opts.ALACRepair = mp4.ALACRepairConceal
		opts.ForceCo64 = true
	}
	if _, err := mp4.DecryptToProgressiveM4A(ctx, pipe, out, keys, opts); err != nil {
		return nil, err
	}
	if err := out.close(); err != nil {
		return nil, err
	}
	keep = true
	return audioResult{
		Path:           out.path,
		ActualQuality:  nativeActualQuality(codec, sel.Variant.SampleRate),
		ActualMix:      nativeMix(codec),
		AvailableMixes: mixes,
		Codec:          codec,
		SampleRate:     sel.Variant.SampleRate,
		BitDepth:       sel.Variant.BitDepth,
	}, nil
}

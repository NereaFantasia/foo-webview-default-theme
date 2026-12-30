package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"io"
	"strings"
	"sync"

	amcore "github.com/SyngUp/amcore-hiro-go"
	"github.com/SyngUp/amcore-hiro-go/ampapi"
	"github.com/SyngUp/amcore-hiro-go/classic"
	"github.com/SyngUp/amcore-hiro-go/hls"
	"github.com/SyngUp/amcore-hiro-go/mp4"
)

func isMVFallbackEligible(ctx context.Context, err error) bool {
	if err == nil || ctx.Err() != nil {
		return false
	}
	switch failureCode(err) {
	case codeAuthentication, codeMembership, codeLicenseRefused, codeRateLimited, codeCancelled, codeTimeout:
		return false
	default:
		return true
	}
}

func (c *catalog) pipeEncryptedSegments(ctx context.Context, segs []hls.Segment, limit int64) io.ReadCloser {
	pr, pw := io.Pipe()
	if len(segs) == 0 {
		_ = pw.CloseWithError(failure(codeUnreadable))
		return pr
	}
	type slot struct {
		ready chan struct{}
		data  []byte
		err   error
	}
	workers := min(nativeVideoWorkers, len(segs))
	slots := make([]slot, len(segs))
	for i := range slots {
		slots[i].ready = make(chan struct{})
	}
	window := make(chan struct{}, workers*2)
	runCtx, cancel := context.WithCancel(ctx)
	jobs := make(chan int, len(segs))
	var wg sync.WaitGroup
	for range workers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for idx := range jobs {
				select {
				case window <- struct{}{}:
				case <-runCtx.Done():
					slots[idx].err = runCtx.Err()
					close(slots[idx].ready)
					continue
				}
				if runCtx.Err() != nil {
					<-window
					slots[idx].err = runCtx.Err()
					close(slots[idx].ready)
					continue
				}
				seg := segs[idx]
				data, err := c.fetchAudioBytes(runCtx, seg.URI, seg.ByteRange, limit)
				if err != nil {
					cancel()
					slots[idx].err = err
					<-window
					close(slots[idx].ready)
					continue
				}
				slots[idx].data = data
				close(slots[idx].ready)
			}
		}()
	}
	for idx := range segs {
		jobs <- idx
	}
	close(jobs)
	go func() {
		defer cancel()
		var total int64
		for i := range slots {
			<-slots[i].ready
			if slots[i].err != nil {
				_ = pw.CloseWithError(slots[i].err)
				wg.Wait()
				return
			}
			data := slots[i].data
			slots[i].data = nil
			<-window
			if len(data) == 0 {
				_ = pw.CloseWithError(failure(codeUnreadable))
				wg.Wait()
				return
			}
			total += int64(len(data))
			if total > limit {
				_ = pw.CloseWithError(failure(codeUnsupported))
				wg.Wait()
				return
			}
			if _, err := pw.Write(data); err != nil {
				cancel()
				wg.Wait()
				return
			}
		}
		wg.Wait()
		_ = pw.Close()
	}()
	return pr
}

func (c *catalog) mvKeySource(
	ctx context.Context,
	mgr *amcore.Manager,
	adamID string,
	manifest ampapi.WebPlaybackVideo,
	pl hls.EncryptedMediaPlaylist,
	encInfo mp4.InitEncryption,
) (mp4.KeySource, error) {
	keyURIs := fairPlayMVKeyURIs(pl)
	if len(keyURIs) == 0 {
		return nil, failure(codeUnreadable)
	}
	used := make([]bool, len(keyURIs))
	for i := range used {
		used[i] = true
	}
	rawKeys, err := c.acquireMVFairPlayKeys(ctx, mgr, adamID, manifest, keyURIs, used, len(keyURIs))
	if err != nil {
		return nil, err
	}
	decs := make([]mp4.SampleDecrypter, len(rawKeys))
	for i, item := range rawKeys {
		keyBytes, _ := base64.StdEncoding.DecodeString(item.KeyBase64)
		ivBytes, _ := base64.StdEncoding.DecodeString(item.IVBase64)
		dec, err := mp4.NewSampleDecrypterWithIV(encInfo, keyBytes, ivBytes)
		if err != nil {
			return nil, err
		}
		decs[i] = dec
	}
	return func(sdi int, _ bool) (mp4.SampleDecrypter, error) {
		if sdi >= 1 && sdi <= len(decs) {
			return decs[sdi-1], nil
		}
		return decs[len(decs)-1], nil
	}, nil
}

func classicQualityForTier(tier int) string {
	switch {
	case tier <= 0 || tier >= 1080:
		return "1080p"
	case tier >= 720:
		return "720p"
	case tier >= 480:
		return "480p"
	default:
		return "sd"
	}
}

func (c *catalog) classicMVFallback(
	ctx context.Context,
	mgr *amcore.Manager,
	adamID string,
	tier int,
	openOut func() (*audioOutput, error),
) (string, error) {
	disp, err := mgr.ClassicDispatch(ctx, adamID)
	if err != nil {
		return "", audioError(err)
	}
	if disp == nil || len(disp.Assets) == 0 {
		return "", failure(codeNotFound)
	}
	var videos []classic.ClassicAsset
	for _, a := range disp.Assets {
		if a.IsVideo() && strings.TrimSpace(a.URL) != "" && len(a.Sinfs) > 0 {
			videos = append(videos, a)
		}
	}
	if len(videos) == 0 {
		return "", failure(codeUnsupported)
	}
	ordered, err := classic.OrderClassicAssets(videos, classicQualityForTier(tier), true)
	if err != nil || len(ordered) == 0 {
		return "", failure(codeUnsupported)
	}
	var lastErr error
	for _, asset := range ordered {
		keys, err := disp.DeriveKeys(asset, true)
		if err != nil {
			lastErr = err
			continue
		}
		data, err := c.fetchAudioBytes(ctx, asset.URL, nil, videoByteLimit)
		if err != nil {
			if ctx.Err() != nil {
				return "", ctx.Err()
			}
			lastErr = err
			continue
		}
		out, err := openOut()
		if err != nil {
			return "", err
		}
		if _, err := classic.DecryptMP4Stream(ctx, bytes.NewReader(data), out, keys, classic.DecryptStreamOptions{}); err != nil {
			out.discard()
			lastErr = err
			continue
		}
		if err := out.close(); err != nil {
			out.discard()
			return "", err
		}
		return out.path, nil
	}
	if lastErr != nil {
		return "", lastErr
	}
	return "", failure(codeUnavailable)
}

// mvAudio 在 MV 音轨不支持流式直出或仅有 Classic 资产时整轨解密为 M4A
func (c *catalog) mvAudio(ctx context.Context, in mvInput) (any, error) {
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
			if path, fbErr := c.classicMVFallback(ctx, mgr, in.ID, 0, openAudioOutput); fbErr == nil {
				return audioResult{Path: path}, nil
			}
		}
		return nil, err
	}
	pl, err := c.selectMVAudioPlaylist(ctx, master)
	if err != nil {
		if isMVFallbackEligible(ctx, err) {
			if path, fbErr := c.classicMVFallback(ctx, mgr, in.ID, 0, openAudioOutput); fbErr == nil {
				return audioResult{Path: path}, nil
			}
		}
		return nil, err
	}
	initBytes, err := c.fetchAudioBytes(ctx, pl.InitURI, pl.InitRange, playlistByteLimit)
	if err != nil {
		return nil, err
	}
	initSeg, _, err := mp4.ReadInitSegment(bytes.NewReader(initBytes), 0)
	if err != nil {
		return nil, failure(codeUnreadable)
	}
	encInfo := mp4.InspectInitEncryption(initSeg)
	keys, err := c.mvKeySource(ctx, mgr, in.ID, manifest, pl, encInfo)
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
	pipe := c.pipeEncryptedSegments(ctx, pl.Segments, audioByteLimit)
	defer pipe.Close()
	src := io.MultiReader(bytes.NewReader(initBytes), pipe)
	opts := mp4.ProgressiveDecryptOptions{
		DurationSeconds: pl.Duration,
		Workers:         2,
		VerifyInline:    true,
	}
	if encInfo.Codec == "alac" {
		opts.ALACRepair = mp4.ALACRepairConceal
		opts.ForceCo64 = true
	}
	if _, err := mp4.DecryptToProgressiveM4A(ctx, src, out, keys, opts); err != nil {
		return nil, err
	}
	if err := out.close(); err != nil {
		return nil, err
	}
	keep = true
	return audioResult{Path: out.path, Codec: encInfo.Codec}, nil
}

// mvVideo 在 MV 视频轨不支持流式直出或仅有 Classic 资产时整轨解密落盘
func (c *catalog) mvVideo(ctx context.Context, in mvInput) (any, error) {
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
			if path, fbErr := c.classicMVFallback(ctx, mgr, in.ID, in.Tier, openVideoOutput); fbErr == nil {
				return videoResult{Path: path}, nil
			}
		}
		return nil, err
	}
	picked, ok := pickMVTier(mvPlayableTiers(master), in.Tier)
	if !ok {
		if path, fbErr := c.classicMVFallback(ctx, mgr, in.ID, in.Tier, openVideoOutput); fbErr == nil {
			return videoResult{Path: path}, nil
		}
		return nil, failure(codeUnsupported)
	}
	text, base, err := c.fetchPlaylistTextWithBase(ctx, picked.variant.URI)
	if err != nil {
		return nil, err
	}
	pl, err := hls.ParseEncryptedMediaPlaylist(text, base)
	if err != nil {
		return nil, failure(codeUnreadable)
	}
	initBytes, err := c.fetchAudioBytes(ctx, pl.InitURI, pl.InitRange, playlistByteLimit)
	if err != nil {
		return nil, err
	}
	initSeg, _, err := mp4.ReadInitSegment(bytes.NewReader(initBytes), 0)
	if err != nil {
		return nil, failure(codeUnreadable)
	}
	encInfo := mp4.InspectInitEncryption(initSeg)
	var keys mp4.KeySource
	if encInfo.Scheme != "" {
		keys, err = c.mvKeySource(ctx, mgr, in.ID, manifest, pl, encInfo)
		if err != nil {
			return nil, err
		}
	} else {
		noop := mp4.SampleDecrypterFunc(func([]byte, mp4.SampleEncryption) error { return nil })
		keys = func(int, bool) (mp4.SampleDecrypter, error) { return noop, nil }
	}
	out, err := openVideoOutput()
	if err != nil {
		return nil, err
	}
	keep := false
	defer func() {
		if !keep {
			out.discard()
		}
	}()
	pipe := c.pipeEncryptedSegments(ctx, pl.Segments, videoByteLimit)
	defer pipe.Close()
	src := io.MultiReader(bytes.NewReader(initBytes), pipe)
	if err := mp4.DecryptStream(ctx, src, out, keys, mp4.StreamOptions{
		Mode:            mp4.OutputPassthrough,
		DurationSeconds: pl.Duration,
		Workers:         2,
	}); err != nil {
		return nil, err
	}
	if err := out.close(); err != nil {
		return nil, err
	}
	keep = true
	return videoResult{
		Path:   out.path,
		Codec:  encInfo.Codec,
		Width:  picked.info.Width,
		Height: picked.info.Height,
	}, nil
}

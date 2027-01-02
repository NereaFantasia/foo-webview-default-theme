package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"

	amcore "github.com/SyngUp/amcore-hiro-go"
	"github.com/SyngUp/amcore-hiro-go/ampapi"
	"github.com/SyngUp/amcore-hiro-go/playback"
	"github.com/SyngUp/amcore-hiro-go/recognize"
)

// 失败时答给后端的错误码，与主题的音乐服务错误码同名
const (
	// 没有登录或登录已失效
	codeAuthentication = "authentication"
	// 登录仍有效，但 Apple 要求重新登录后才放行这项操作
	codeReauth    = "reauth-required"
	codeTerms     = "terms-required"
	codeCancelled = "cancelled"
	codeInvalid   = "invalid-request"
	// 登录有效，但这项内容不对这个账号开放
	codeMembership     = "membership-required"
	codeNotFound       = "not-found"
	codeRateLimited    = "rate-limited"
	codeLicenseRefused = "license-refused"
	codeSettings       = "settings-unavailable"
	codeTimeout        = "timeout"
	codeUnreadable     = "invalid-upstream"
	codeUnavailable    = "upstream-unavailable"
	// 目录里有这首歌，但没有这里能播放的版本
	codeUnplayable        = "unplayable"
	codeUnsupported       = "unsupported"
	codeAudioTooLarge     = "audio-too-large"
	codeNoCompatibleAudio = "no-compatible-audio"
)

var (
	podStoreHostRe = regexp.MustCompile(`^p\d+-(?:buy|auth)\.itunes\.apple\.com$`)
	podPlayHostRe  = regexp.MustCompile(`^p\d+-play\.itunes\.apple\.com$`)
)

type failure string

func (f failure) Error() string { return string(f) }

// Worker 已交出完整应答。分片读取可以直接使用剩余字节，不必再分配一份同样大小的切片
type bufferedResponse struct{ *bytes.Buffer }

func (*bufferedResponse) Close() error { return nil }

func failureCode(err error) string {
	var known failure
	var status *ampapi.RequestError
	var syntax *json.SyntaxError
	var mismatch *json.UnmarshalTypeError
	switch {
	case errors.As(err, &known):
		return string(known)
	case errors.Is(err, context.Canceled):
		return codeCancelled
	case errors.Is(err, context.DeadlineExceeded):
		return codeTimeout
	case errors.Is(err, amcore.ErrDeviceLimitReached):
		return codeLicenseRefused
	case errors.Is(err, amcore.ErrSubscriptionInactive):
		return codeMembership
	case errors.Is(err, amcore.ErrRegionalUnavailable):
		return codeNotFound
	case errors.Is(err, playback.ErrNoEnhancedHLS), errors.Is(err, amcore.ErrNoHLSPlaylist):
		return codeUnplayable
	case errors.Is(err, amcore.ErrCredentialLocked), errors.Is(err, amcore.ErrCredentialCorrupt):
		return codeSettings
	case errors.Is(err, amcore.ErrReauthRequired):
		return codeReauth
	case errors.Is(err, amcore.ErrSessionExpired),
		errors.Is(err, amcore.ErrUnauthorized),
		errors.Is(err, amcore.ErrNoAccount),
		errors.Is(err, amcore.ErrAccountNotFound),
		errors.Is(err, amcore.ErrAuthenticationFailed):
		return codeAuthentication
	case errors.As(err, &status):
		switch status.StatusCode {
		case http.StatusBadRequest:
			return codeInvalid
		case http.StatusNotFound:
			return codeNotFound
		case http.StatusTooManyRequests:
			return codeRateLimited
		case http.StatusRequestTimeout, http.StatusGatewayTimeout:
			return codeTimeout
		}
	case errors.As(err, &syntax), errors.As(err, &mismatch):
		return codeUnreadable
	case errors.Is(err, recognize.ErrRateLimited):
		return codeRateLimited
	}
	return codeUnavailable
}

// isAppleMediaHost 报告是否为 Apple 官方媒体、证书与静态资源 CDN 域名
func isAppleMediaHost(host string) bool {
	switch host {
	case "aod-ssl.itunes.apple.com", "aod.itunes.apple.com",
		"audio-ssl.itunes.apple.com", "audio.itunes.apple.com",
		"mvod-ssl.itunes.apple.com", "mvod.itunes.apple.com",
		"video-ssl.itunes.apple.com", "video.itunes.apple.com",
		"streamingaudio.itunes.apple.com", "streamingvideo.itunes.apple.com",
		"s.mzstatic.com", "init.itunes.apple.com":
		return true
	}
	return strings.HasSuffix(host, ".v.aaplimg.com") ||
		strings.HasSuffix(host, ".applemusic.com") ||
		strings.HasSuffix(host, ".mzstatic.com") ||
		strings.HasSuffix(host, ".cdn-apple.com")
}

// allowed 报告能不能发这个请求，仅放行 Apple 官方与 Shazam 识曲端点
func allowed(method string, address *url.URL) bool {
	if address.Scheme != "https" || address.User != nil {
		return false
	}
	if port := address.Port(); port != "" && port != "443" {
		return false
	}
	host := strings.ToLower(address.Hostname())
	// MV 清单与播放接口共用域名。只按路径识别清单，避免查询参数里的文件名放行其他 GET 请求
	if host == accountHost && method == http.MethodGet {
		return strings.HasSuffix(address.EscapedPath(), ".m3u8")
	}
	switch host {
	case "music.apple.com", "amp-api.music.apple.com", "amp-api-edge.music.apple.com":
		path := address.EscapedPath()
		id, next := strings.CutPrefix(path, nextTracksPath)
		return method == http.MethodGet ||
			method == http.MethodPost && (path == stationPath || path == favoritesPath || path == libraryAddPath ||
				path == libraryPath+"playlists" || playlistTracks.MatchString(path) ||
				next && stationID.MatchString(id)) ||
			method == http.MethodDelete && (path == favoritesPath || libraryEntry.MatchString(path) || playlistTracks.MatchString(path))
	case activityHost:
		return method == http.MethodPost && address.EscapedPath() == activityPath
	case "amp.shazam.com", accountHost, "play-edge.itunes.apple.com", "fpinit.itunes.apple.com":
		// 识曲、SAP 初始化，以及 play.itunes.apple.com 的播放、许可、令牌换新与注销端点均只允许 POST
		return method == http.MethodPost
	case "buy.itunes.apple.com", "sf-api-token-service.itunes.apple.com",
		"auth.itunes.apple.com", "xp.apple.com",
		"gsa.apple.com", "gsas.apple.com", "gsd.apple.com":
		return method == http.MethodGet || method == http.MethodPost
	}
	if isAppleMediaHost(host) {
		// 歌曲与 MV 的 HLS 播放列表、音视频分片、FairPlay 证书与 Store Bag
		return method == http.MethodGet
	}
	if podPlayHostRe.MatchString(host) {
		return method == http.MethodPost
	}
	if podStoreHostRe.MatchString(host) || amcore.IsAppleGSAHost(host) {
		return method == http.MethodGet || method == http.MethodPost
	}
	return false
}

const (
	apiHost  = "amp-api.music.apple.com"
	edgeHost = "amp-api-edge.music.apple.com"
)

var catalogSearch = regexp.MustCompile(`^/v1/catalog/[a-z]{2}/search$`)

// upstreamGuard 只放行 allowed 认可的请求，并按域名记录 429 的冷却时间。
// 冷却期内直接答 429，不发请求也不等待：上游库自己的冷却会让请求最多等 60 秒，调用方只能看到超时
type upstreamGuard struct {
	next http.RoundTripper
	mu   sync.Mutex
	// 各域名可以再次请求的时间。目录搜索另有额度，单独记在 limitKey 给的键下
	until map[string]time.Time
}

// limitKey 答请求所属的额度：目录搜索被限流时，同一域名的其他请求照常
func limitKey(req *http.Request) string {
	host := strings.ToLower(req.URL.Host)
	if catalogSearch.MatchString(req.URL.Path) {
		return host + " search"
	}
	return host
}

// RoundTrip 把目录搜索先发到 edgeHost：apiHost 的搜索额度很小，连着几次就答 429。
// 它答不了时再用 apiHost；带用户令牌的请求只发给 apiHost
func (g *upstreamGuard) RoundTrip(req *http.Request) (*http.Response, error) {
	if req.Method == http.MethodGet && strings.EqualFold(req.URL.Host, apiHost) &&
		catalogSearch.MatchString(req.URL.Path) && req.Header.Get("Media-User-Token") == "" {
		edge := req.Clone(req.Context())
		edge.URL.Host, edge.Host = edgeHost, ""
		resp, err := g.send(edge)
		if err == nil && resp.StatusCode == http.StatusOK {
			return resp, nil
		}
		if err == nil {
			resp.Body.Close()
		}
		if req.Context().Err() != nil {
			return nil, req.Context().Err()
		}
	}
	return g.send(req)
}

func (g *upstreamGuard) send(req *http.Request) (*http.Response, error) {
	host := strings.ToLower(req.URL.Host)
	if !allowed(req.Method, req.URL) {
		return nil, failure(codeUnsupported)
	}
	limit := limitKey(req)
	if g.cooling(limit) {
		return &http.Response{
			Request:    req,
			StatusCode: http.StatusTooManyRequests,
			Status:     "429 Too Many Requests",
			Header:     http.Header{},
			Body:       io.NopCloser(strings.NewReader("")),
		}, nil
	}
	resp, err := g.next.RoundTrip(req)
	canRetry := req.Method == http.MethodGet || req.Method == http.MethodHead || req.GetBody != nil
	if err != nil && req.Context().Err() == nil && canRetry {
		// 经代理访问时偶尔在建立连接时断开。建连失败且正文可重放时重发一次
		if req.GetBody != nil {
			req = req.Clone(req.Context())
			req.Body, _ = req.GetBody()
		}
		resp, err = g.next.RoundTrip(req)
	}
	if err == nil && resp.StatusCode == http.StatusTooManyRequests {
		delay := min(ampapi.DefaultRetryDelay(resp.Header), time.Minute)
		g.mu.Lock()
		g.until[limit] = time.Now().Add(delay)
		g.mu.Unlock()
	}
	if err == nil && resp.StatusCode == http.StatusOK && strings.HasPrefix(host, "amp-api") {
		if err := rememberSilent(resp); err != nil {
			return nil, err
		}
	}
	return resp, err
}

func (g *upstreamGuard) cooling(limit string) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	return time.Now().Before(g.until[limit])
}

// newCatalog 的 savedToken 是上次运行存下的开发者令牌，没有时为空串
func newCatalog(transport http.RoundTripper, savedToken string) *catalog {
	return newCatalogWithNative(transport, savedToken, "", nil)
}

func newCatalogWithNative(
	transport http.RoundTripper,
	savedToken string,
	nativeDir string,
	codec amcore.StorageCodec,
) *catalog {
	client := &http.Client{Transport: &upstreamGuard{next: transport, until: map[string]time.Time{}}}
	c := &catalog{
		http:         client,
		shazam:       recognize.NewShazamClient(client),
		nativeDir:    nativeDir,
		storageCodec: codec,
	}
	c.api = ampapi.NewClient(ampapi.Config{
		HTTPClient:            client,
		OmitDefaultLanguage:   true,
		WebPlaybackURL:        "https://" + accountHost + webPlaybackPath,
		WebPlaybackLicenseURL: "https://" + accountHost + audioLicensePath,
		// 答空串时，上游库从网页播放器取一枚新的，要下载几 MB 的脚本。refresh 表示现有的令牌被拒绝或该换了
		DeveloperTokenProvider: func(ctx context.Context, refresh bool) (string, time.Time, error) {
			token := savedToken
			if refresh {
				// 带着用户令牌的请求被拒绝时，分不清失效的是哪一枚，先核对现有的开发者令牌。
				// 确定是它被拒绝时，上游库已经把它清掉，这里取到的是空串
				token, _ = c.api.CachedDeveloperToken()
				if token != "" && !accepted(ctx, client, token) {
					token = ""
				}
			}
			expiry, ok := ampapi.ParseJWTExpiry(token)
			if !ok || time.Until(expiry) < time.Hour {
				return "", time.Time{}, nil
			}
			return token, expiry, nil
		},
		// 冷却由 upstreamGuard 处理
		RetryDelay: func(http.Header) time.Duration { return 0 },
	})
	return c
}

// accepted 用一个不涉及账号的小请求核对开发者令牌
func accepted(ctx context.Context, client *http.Client, token string) bool {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://amp-api.music.apple.com/v1/storefronts/us", nil)
	if err != nil {
		return false
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Origin", "https://music.apple.com")
	resp, err := client.Do(req)
	if err != nil {
		return false
	}
	resp.Body.Close()
	return resp.StatusCode == http.StatusOK
}

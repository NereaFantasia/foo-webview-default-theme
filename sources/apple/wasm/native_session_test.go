package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	mp4ff "github.com/Eyevinn/mp4ff/mp4"
	amcore "github.com/SyngUp/amcore-hiro-go"
	store "github.com/SyngUp/amcore-hiro-go/account"
	"github.com/SyngUp/amcore-hiro-go/fairplay"
	"github.com/SyngUp/amcore-hiro-go/hls"
)

func TestNativeCandidatesAndActualQuality(t *testing.T) {
	hiRes := nativeCandidatesFor("flac24bit")
	if len(hiRes) != 2 || hiRes[0].codec != hls.CodecALAC || hiRes[0].maxRate != 192000 || hiRes[0].maxBits != 24 || hiRes[1].codec != hls.CodecAAC {
		t.Fatalf("flac24bit candidates = %+v", hiRes)
	}
	lossless := nativeCandidatesFor("flac")
	if len(lossless) != 2 || lossless[0].codec != hls.CodecALAC || lossless[0].maxRate != 48000 || lossless[0].maxBits != 24 || lossless[1].codec != hls.CodecAAC {
		t.Fatalf("flac candidates = %+v", lossless)
	}
	for _, quality := range []string{"320k", "128k"} {
		cands := nativeCandidatesFor(quality)
		if len(cands) != 1 || cands[0].codec != hls.CodecAAC {
			t.Fatalf("%s candidates = %+v", quality, cands)
		}
	}

	if got := nativeActualQuality(hls.CodecALAC, 44100); got == nil || *got != "flac" {
		t.Errorf("ALAC 44.1kHz = %v, want flac", got)
	}
	if got := nativeActualQuality(hls.CodecALAC, 48000); got == nil || *got != "flac" {
		t.Errorf("ALAC 48kHz = %v, want flac", got)
	}
	if got := nativeActualQuality(hls.CodecALAC, 96000); got == nil || *got != "flac24bit" {
		t.Errorf("ALAC 96kHz = %v, want flac24bit", got)
	}
	if got := nativeActualQuality(hls.CodecALAC, 192000); got == nil || *got != "flac24bit" {
		t.Errorf("ALAC 192kHz = %v, want flac24bit", got)
	}
	if got := nativeActualQuality(hls.CodecAAC, 48000); got == nil || *got != "320k" {
		t.Errorf("AAC 48kHz = %v, want 320k", got)
	}
	if got := nativeActualQuality(hls.CodecAACBinaural, 48000); got != nil {
		t.Errorf("AAC binaural 48kHz = %v, want nil", *got)
	}
}

func TestAvailableSpatialMixes(t *testing.T) {
	const url = "https://example.com/song.m3u8"
	const stereo = "#EXTM3U\n" + `#EXT-X-STREAM-INF:BANDWIDTH=267800,CODECS="mp4a.40.2",AUDIO="audio-stereo-256"` + "\nplain.m3u8\n"
	const headphones = `#EXT-X-STREAM-INF:BANDWIDTH=258000,CODECS="mp4a.40.2",AUDIO="audio-stereo-256-binaural"` + "\near.m3u8\n"
	const speakers = `#EXT-X-STREAM-INF:BANDWIDTH=259000,CODECS="mp4a.40.2",AUDIO="audio-stereo-256-downmix"` + "\nout.m3u8\n"
	for _, tc := range []struct{ master, want string }{
		{"#EXTM3U\n#EXT-X-ENDLIST\n", "null"},
		{stereo, "[]"},
		{stereo + headphones, `["binaural"]`},
		{stereo + speakers, `["downmix"]`},
		{stereo + speakers + headphones, `["binaural","downmix"]`},
	} {
		got, err := json.Marshal(availableSpatialMixes(tc.master, url))
		if err != nil || string(got) != tc.want {
			t.Fatalf("可选混音为 %s，预期 %s，错误 %v", got, tc.want, err)
		}
	}
}

func TestSpatialMixSelection(t *testing.T) {
	stereo := []hls.AudioVariant{
		{Audio: "audio-stereo-256", Codecs: "mp4a.40.2", Bandwidth: 262000},
		{Audio: "audio-alac-stereo-44100-16", Codecs: "alac", Bandwidth: 900000},
		{Audio: "audio-alac-stereo-96000-24", Codecs: "alac", Bandwidth: 2000000},
	}
	all := append(stereo,
		hls.AudioVariant{Audio: "audio-stereo-256-binaural", Codecs: "mp4a.40.2", Bandwidth: 258000, Channels: "2/-/BINAURAL"},
		hls.AudioVariant{Audio: "audio-stereo-256-downmix", Codecs: "mp4a.40.2", Bandwidth: 259000, Channels: "2/-/DOWNMIX"},
		hls.AudioVariant{Audio: "audio-atmos-2768", Codecs: "ec-3", Bandwidth: 770000, Channels: "16/JOC"},
	)
	for _, tc := range []struct {
		tracks                      []hls.AudioVariant
		quality, mix, group, actual string
	}{
		{all, "flac24bit", "binaural", "audio-stereo-256-binaural", "binaural"},
		{all, "320k", "downmix", "audio-stereo-256-downmix", "downmix"},
		{all, "320k", "", "audio-stereo-256", "stereo"},
		{stereo, "flac", "downmix", "audio-alac-stereo-44100-16", "stereo"},
		{stereo, "flac24bit", "binaural", "audio-alac-stereo-96000-24", "stereo"},
		{stereo[:1], "flac", "downmix", "audio-stereo-256", "stereo"},
	} {
		input := audioInput{Quality: tc.quality, Mix: tc.mix}
		candidates, err := input.candidates()
		if err != nil {
			t.Fatal(err)
		}
		var group, actual string
		for _, candidate := range candidates {
			v, err := hls.SelectAudioVariant(tc.tracks, candidate.codec, hls.SelectOptions{
				MaxSampleRate: candidate.maxRate,
				MaxBitDepth:   candidate.maxBits,
			})
			if err == nil {
				group, actual = v.Audio, nativeMix(candidate.codec)
				break
			}
		}
		if group != tc.group || actual != tc.actual {
			t.Fatalf("选择 %s/%s 时得到 %s/%s，预期 %s/%s", tc.quality, tc.mix, group, actual, tc.group, tc.actual)
		}
	}
	if _, err := (audioInput{Quality: "flac", Mix: "joc"}).candidates(); err == nil {
		t.Fatal("未知混音不能当成立体声")
	}
}

func TestNativeEndpointsAllowed(t *testing.T) {
	cases := []struct {
		method string
		rawURL string
		want   bool
	}{
		{http.MethodGet, "https://init.itunes.apple.com/bag.xml?ix=6", true},
		{http.MethodGet, "https://audio-ssl.itunes.apple.com/track.m4a", true},
		{http.MethodGet, "https://audio.itunes.apple.com/track.m4a", true},
		{http.MethodGet, "https://mvod.itunes.apple.com/list.m3u8", true},
		{http.MethodPost, "https://buy.itunes.apple.com/WebObjects/MZFinance.woa/wa/authenticate", true},
		{http.MethodPost, "https://p42-buy.itunes.apple.com/WebObjects/MZFinance.woa/wa/authenticate", true},
		{http.MethodPost, "https://p42-auth.itunes.apple.com/auth/v1/native/fast", true},
		{http.MethodPost, "https://p42-play.itunes.apple.com/WebObjects/MZPlay.woa/wa/subPlaybackDispatch", true},
		{http.MethodPost, "https://fpinit.itunes.apple.com/v1/signSapSetup/legacy", true},
		{http.MethodGet, "https://fpinit.itunes.apple.com/v1/signSapSetup/legacy", false},
		{http.MethodPost, "https://gsa.apple.com/grandslam/GsService2", true},
		{http.MethodPost, "https://gsas.apple.com/grandslam/GsService2", true},
		{http.MethodGet, "https://sf-api-token-service.itunes.apple.com/apiToken", true},
		{http.MethodPost, "https://auth.itunes.apple.com/auth", true},
		{http.MethodPost, "https://xp.apple.com/register", true},
		{http.MethodPost, "https://play.itunes.apple.com/WebObjects/MZPlay.woa/wa/subPlaybackDispatch", true},
		{http.MethodGet, "https://play.itunes.apple.com/WebObjects/MZPlay.woa/wa/subPlaybackDispatch", false},
		{http.MethodPost, "https://audio-ssl.itunes.apple.com/track.m4a", false},
		{http.MethodPost, "https://p-buy.itunes.apple.com/authenticate", false},
		{http.MethodPost, "http://gsa.apple.com/grandslam/GsService2", false},
		{http.MethodGet, "https://example.invalid/track.m4a", false},
	}
	for _, tc := range cases {
		parsed, err := url.Parse(tc.rawURL)
		if err != nil {
			t.Fatal(err)
		}
		if got := allowed(tc.method, parsed); got != tc.want {
			t.Errorf("allowed(%s, %s) = %t, want %t", tc.method, tc.rawURL, got, tc.want)
		}
	}
}

func TestNativeFailureCodeMapping(t *testing.T) {
	cases := []struct {
		err  error
		want string
	}{
		{amcore.ErrDeviceLimitReached, codeLicenseRefused},
		{amcore.ErrSubscriptionInactive, codeMembership},
		{amcore.ErrRegionalUnavailable, codeNotFound},
		{amcore.ErrCredentialLocked, codeSettings},
		{amcore.ErrCredentialCorrupt, codeSettings},
		{amcore.ErrSessionExpired, codeAuthentication},
		{amcore.ErrUnauthorized, codeAuthentication},
		{amcore.ErrReauthRequired, codeReauth},
		{amcore.ErrNoAccount, codeAuthentication},
		{amcore.ErrAccountNotFound, codeAuthentication},
		{amcore.ErrAuthenticationFailed, codeAuthentication},
	}
	for _, tc := range cases {
		if got := failureCode(tc.err); got != tc.want {
			t.Errorf("failureCode(%v) = %q, want %q", tc.err, got, tc.want)
		}
	}

	if !isLoginTransportFailure(errors.New("authentication failed: auth: load bag: unsupported")) {
		t.Error("bag/sap/unsupported failure should be classified as transport failure")
	}
	if isLoginTransportFailure(errors.New("authentication failed: invalid apple id or password")) {
		t.Error("invalid password error must not be classified as transport failure")
	}
}

func TestNativeLoginFailure(t *testing.T) {
	for message, want := range map[string]string{
		amcore.ErrDeviceLimitReached.Error():  codeLicenseRefused,
		"auth: store authentication HTTP 429": codeRateLimited,
		"auth: store authentication HTTP 503": codeUnavailable,
		"auth: load bag: unsupported":         codeUnavailable,
		"auth: decode store login reply":      codeUnreadable,
	} {
		_, err := loginFailure(fmt.Errorf("%w: %s", amcore.ErrAuthenticationFailed, message))
		if got := failureCode(err); got != want {
			t.Errorf("loginFailure(%q) = %q, want %q", message, got, want)
		}
	}
	reply, err := loginFailure(fmt.Errorf("%w: invalid apple id or password", amcore.ErrAuthenticationFailed))
	if got, ok := reply.(nativeLoginReply); err != nil || !ok || got.Status != "invalid-credentials" {
		t.Fatalf("wrong password reply = %#v, %v", reply, err)
	}
}

func TestStoreLoginRejection(t *testing.T) {
	for _, tc := range []struct {
		fields string
		want   string
	}{
		{`failure 3058, customer -, action -, m-allowed false, dialog "Device limit reached"`, codeLicenseRefused},
		{"failure unknown, errorCode 3058, customer -, action -", codeLicenseRefused},
		{"failure unknown, customer -, action -, status 3058", codeLicenseRefused},
		{`failure unknown, customer -, action -, m-allowed false, status 2038, dialog terms, message "请接受条款"`, "terms-required"},
		{"failure unknown, customer -, action -, dialog terms", "terms-required"},
		{"failure 30580, customer -, action -, status 2038", codeUnavailable},
		{`failure unknown, customer -, action -, dialog "提示, status 3058, dialog terms, HTTP 429"`, codeUnavailable},
		{`failure unknown, customer -, action -, dialog unlock, message "用户信息"`, codeUnavailable},
	} {
		err := fmt.Errorf("%w: auth: store authentication rejected (%s)", amcore.ErrAuthenticationFailed, tc.fields)
		reply, failure := loginFailure(err)
		if reply != nil || failure == nil || failureCode(failure) != tc.want {
			t.Errorf("拒绝信息 %q 得到 %#v、%v，预期错误码 %s", tc.fields, reply, failure, tc.want)
		}
	}
	badLogin := fmt.Errorf("%w: auth: store authentication rejected (failure -5000, customer MZFinance.BadLogin_message, action -)", amcore.ErrAuthenticationFailed)
	reply, err := loginFailure(badLogin)
	if got, ok := reply.(nativeLoginReply); err != nil || !ok || got.Status != "invalid-credentials" {
		t.Fatalf("明确的账号密码错误得到 %#v、%v", reply, err)
	}
}

// seedAccount 在 dir 里写一个离线账号，文件布局与登录库一致
func seedAccount(t *testing.T, dir, user string) {
	t.Helper()
	at := filepath.Join(dir, "accounts", amcore.AccountID(user))
	device, err := fairplay.IdentityFromUsername(user)
	if err != nil {
		t.Fatal(err)
	}
	profile := &store.DeviceProfile{
		AndroidID:  device.AndroidID,
		GUID:       device.GUID,
		DeviceID:   device.DeviceID,
		Storefront: "143465-19,29",
		State: store.StateBody{
			Profile:       store.ProfileStore,
			ProfileData:   make([]byte, 60),
			Secondary:     make([]byte, 272),
			EncryptedSeed: make([]byte, 32),
			ExtraData:     make([]byte, 8),
		},
	}
	session := &store.StoreSession{
		DSID:          user,
		PasswordToken: "token",
		Storefront:    profile.Storefront,
		GUID:          device.GUID,
		Cookies:       &store.CookieJar{},
	}
	if err := store.SaveProfile(filepath.Join(at, "device.json"), profile); err != nil {
		t.Fatal(err)
	}
	if err := store.SaveRunSession(filepath.Join(at, "session.json"), session); err != nil {
		t.Fatal(err)
	}
	identity := []byte(`{"username":"` + user + `"}`)
	if err := os.WriteFile(filepath.Join(at, "identity.json"), identity, 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestKeepOnlyAccount(t *testing.T) {
	dir := t.TempDir()
	const previous, current = "old@example.com", "new@example.com"
	seedAccount(t, dir, previous)
	seedAccount(t, dir, current)
	svc := newCatalogWithNative(newApple(map[string]func(*http.Request) (int, string){}), "", dir, nil)
	mgr, err := svc.ensureManager()
	if err != nil {
		t.Fatal(err)
	}
	defer mgr.Close()
	if err := mgr.SetDefault(previous); err != nil {
		t.Fatal(err)
	}

	svc.keepOnlyAccount(mgr, &amcore.AccountInfo{ID: amcore.AccountID(current)})

	got := mgr.Accounts()
	if len(got) != 1 || got[0].ID != amcore.AccountID(current) || !got[0].Default {
		t.Fatalf("accounts = %+v", got)
	}
}

func TestPipeAudioPartsOrderAndErrorHandling(t *testing.T) {
	playlist := `#EXTM3U
#EXT-X-VERSION:7
#EXT-X-TARGETDURATION:6
#EXT-X-MAP:URI="init.mp4"
#EXTINF:6.0,
seg-1
#EXTINF:6.0,
seg-2
#EXTINF:6.0,
seg-3
#EXT-X-ENDLIST
`
	media, err := hls.ParseMediaPlaylist(playlist, "https://audio-ssl.itunes.apple.com/list.m3u8")
	if err != nil {
		t.Fatal(err)
	}

	// 故意让靠前的分段更慢返回，验证流水线仍按播放列表顺序写出
	delayed := newApple(map[string]func(*http.Request) (int, string){
		"/init.mp4": func(*http.Request) (int, string) {
			time.Sleep(15 * time.Millisecond)
			return 200, "INIT|"
		},
		"/seg-1": func(*http.Request) (int, string) {
			time.Sleep(10 * time.Millisecond)
			return 200, "ONE|"
		},
		"/seg-2": reply(200, "TWO|"),
		"/seg-3": reply(200, "THREE"),
	})
	pipe := newCatalog(delayed, "").pipeAudioParts(t.Context(), &media, nativeAudioWorkers, audioByteLimit)
	got, err := io.ReadAll(pipe)
	_ = pipe.Close()
	if err != nil {
		t.Fatalf("ordered pipe failed: %v", err)
	}
	if string(got) != "INIT|ONE|TWO|THREE" {
		t.Fatalf("ordered pipe = %q, want INIT|ONE|TWO|THREE", got)
	}

	// 中途分段返回 500 时传播错误且不发生死锁
	broken := newApple(map[string]func(*http.Request) (int, string){
		"/init.mp4": reply(200, "INIT"),
		"/seg-1":    reply(200, "ONE"),
		"/seg-2":    reply(500, "boom"),
		"/seg-3":    reply(200, "THREE"),
	})
	pipeErr := newCatalog(broken, "").pipeAudioParts(t.Context(), &media, nativeAudioWorkers, audioByteLimit)
	_, err = io.ReadAll(pipeErr)
	_ = pipeErr.Close()
	if err == nil {
		t.Fatal("broken pipe should return error")
	}

	// 上下文取消时迅速结束且无死锁
	ctx, cancel := context.WithCancel(t.Context())
	hanging := roundTripper(func(req *http.Request) (*http.Response, error) {
		if strings.HasSuffix(req.URL.Path, "init.mp4") {
			return &http.Response{
				StatusCode: http.StatusOK,
				Header:     http.Header{},
				Body:       io.NopCloser(strings.NewReader("INIT")),
			}, nil
		}
		<-req.Context().Done()
		return nil, req.Context().Err()
	})
	pipeCancel := newCatalog(hanging, "").pipeAudioParts(ctx, &media, nativeAudioWorkers, audioByteLimit)
	cancel()
	_, err = io.ReadAll(pipeCancel)
	_ = pipeCancel.Close()
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("cancelled pipe err = %v, want context.Canceled", err)
	}
}

func TestNativeSessionEmptyDirOperations(t *testing.T) {
	dir := t.TempDir()
	svc := newCatalogWithNative(newApple(map[string]func(*http.Request) (int, string){}), "", dir, nil)

	out, err := svc.run(t.Context(), "native-account", `{}`)
	if err != nil {
		t.Fatalf("native-account: %v", err)
	}
	raw, _ := json.Marshal(out)
	if string(raw) != `{"state":"signed-out"}` {
		t.Fatalf("native-account = %s, want signed-out", raw)
	}

	out, err = svc.run(t.Context(), "native-login-cancel", `{"loginId":"missing"}`)
	if err != nil {
		t.Fatalf("native-login-cancel: %v", err)
	}
	raw, _ = json.Marshal(out)
	if string(raw) != `{"cancelled":false}` {
		t.Fatalf("native-login-cancel = %s, want cancelled=false", raw)
	}

	out, err = svc.run(t.Context(), "native-login-2fa", `{"loginId":"missing","code":"123456"}`)
	if err != nil {
		t.Fatalf("native-login-2fa: %v", err)
	}
	raw, _ = json.Marshal(out)
	if string(raw) != `{"status":"session-expired"}` {
		t.Fatalf("native-login-2fa = %s, want session-expired", raw)
	}

	if _, err := svc.run(t.Context(), "native-login-start", `{"username":" ","password":"x"}`); failureCode(err) != codeInvalid {
		t.Fatalf("blank username code = %q, want %q", failureCode(err), codeInvalid)
	}
	if _, err := svc.run(t.Context(), "native-slot-remove", `{"guid":""}`); failureCode(err) != codeInvalid {
		t.Fatalf("empty guid code = %q, want %q", failureCode(err), codeInvalid)
	}

	out, err = svc.run(t.Context(), "native-logout", `{}`)
	if err != nil {
		t.Fatalf("native-logout: %v", err)
	}
	raw, _ = json.Marshal(out)
	if string(raw) != `{"state":"signed-out"}` {
		t.Fatalf("native-logout = %s, want signed-out", raw)
	}
}

func TestNativeStreamSegmentsMultiKeyAndAlacRepair(t *testing.T) {
	multiKey := `#EXTM3U
#EXT-X-VERSION:7
#EXT-X-TARGETDURATION:10
#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://prefetch",KEYFORMAT="com.apple.streamingkeydelivery"
#EXT-X-MAP:URI="alac.mp4",BYTERANGE="974@0"
#EXTINF:9.98,
#EXT-X-BYTERANGE:1000@974
alac.mp4
#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://song",KEYFORMAT="com.apple.streamingkeydelivery"
#EXTINF:9.98,
#EXT-X-BYTERANGE:2000@1974
alac.mp4
#EXT-X-ENDLIST
`
	media, err := hls.ParseMediaPlaylist(multiKey, "https://aod.itunes.apple.com/list.m3u8")
	if err != nil {
		t.Fatal(err)
	}
	segs, used, ok := nativeStreamSegments(&media, []string{"skd://prefetch", "skd://song"}, audioByteLimit)
	if !ok || len(segs) != 2 || segs[0].KeyIndex != 0 || segs[1].KeyIndex != 1 || !used[0] || !used[1] {
		t.Fatalf("multi-key nativeStreamSegments = ok:%t segs:%+v used:%+v", ok, segs, used)
	}

	// 验证 alac-repair 操作在有效 magic cookie 下正常返回并拒绝非法输入
	cookie := make([]byte, 24)
	binary.BigEndian.PutUint32(cookie[0:4], 4096)
	cookie[5] = 16
	cookie[6] = 40
	cookie[7] = 10
	cookie[8] = 14
	cookie[9] = 2
	binary.BigEndian.PutUint32(cookie[20:24], 44100)

	svc := newCatalog(newApple(map[string]func(*http.Request) (int, string){}), "")
	pkt := make([]byte, 32)
	res, err := svc.run(t.Context(), "alac-repair", `{"cookie":"`+base64.StdEncoding.EncodeToString(cookie)+`","items":[{"packet":"`+base64.StdEncoding.EncodeToString(pkt)+`"}]}`)
	if err != nil {
		t.Fatalf("alac-repair: %v", err)
	}
	reply, ok := res.(alacRepairReply)
	if !ok || len(reply.Packets) != 1 {
		t.Fatalf("alac-repair reply = %#v", res)
	}
	if _, err := svc.run(t.Context(), "alac-repair", `{"cookie":"bad","items":[]}`); failureCode(err) != codeInvalid {
		t.Fatalf("invalid cookie code = %q, want %q", failureCode(err), codeInvalid)
	}

	// METHOD=NONE 明文分片必须回退整轨解密，不能误用默认密钥
	mixedClear := `#EXTM3U
#EXT-X-VERSION:7
#EXT-X-MAP:URI="alac.mp4",BYTERANGE="974@0"
#EXT-X-KEY:METHOD=NONE
#EXTINF:9.98,
#EXT-X-BYTERANGE:1000@974
alac.mp4
#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://song",KEYFORMAT="com.apple.streamingkeydelivery"
#EXTINF:9.98,
#EXT-X-BYTERANGE:2000@1974
alac.mp4
#EXT-X-ENDLIST
`
	clearMedia, err := hls.ParseMediaPlaylist(mixedClear, "https://aod.itunes.apple.com/list.m3u8")
	if err != nil {
		t.Fatal(err)
	}
	if _, _, ok := nativeStreamSegments(&clearMedia, []string{"skd://prefetch", "skd://song"}, audioByteLimit); ok {
		t.Fatal("METHOD=NONE clear segment should fall back instead of streaming")
	}

	// 验证 inspectNativeInitStreamable 统计多 stsd 并拒绝逐样本 IV 与 pattern 加密
	makeEncryptedInit := func(perSampleIV, cryptBlocks, skipBlocks byte, entries int) *mp4ff.InitSegment {
		stsd := &mp4ff.StsdBox{}
		for range entries {
			tenc := &mp4ff.TencBox{
				DefaultPerSampleIVSize: perSampleIV,
				DefaultCryptByteBlock:  cryptBlocks,
				DefaultSkipByteBlock:   skipBlocks,
			}
			sinf := &mp4ff.SinfBox{Schi: &mp4ff.SchiBox{Tenc: tenc}}
			stsd.Children = append(stsd.Children, &mp4ff.AudioSampleEntryBox{Sinf: sinf})
		}
		return &mp4ff.InitSegment{
			Moov: &mp4ff.MoovBox{
				Traks: []*mp4ff.TrakBox{{
					Mdia: &mp4ff.MdiaBox{Minf: &mp4ff.MinfBox{Stbl: &mp4ff.StblBox{Stsd: stsd}}},
				}},
			},
		}
	}
	if count, ok := inspectNativeInitStreamable(makeEncryptedInit(0, 0, 0, 2)); !ok || count != 2 {
		t.Fatalf("multi-stsd full-block init = (%d, %t), want (2, true)", count, ok)
	}
	if _, ok := inspectNativeInitStreamable(makeEncryptedInit(8, 0, 0, 1)); ok {
		t.Fatal("per-sample IV init should fall back")
	}
	if _, ok := inspectNativeInitStreamable(makeEncryptedInit(0, 1, 9, 1)); ok {
		t.Fatal("pattern encrypted init should fall back")
	}

	// 验证 extractAndNormalizeALACInit 同时兼容直接 alac 子盒与 wave->alac 嵌套盒并归一化采样率/位深
	hiResCookie := make([]byte, 24)
	binary.BigEndian.PutUint32(hiResCookie[0:4], 4096)
	hiResCookie[5] = 24
	hiResCookie[6] = 40
	hiResCookie[7] = 10
	hiResCookie[8] = 14
	hiResCookie[9] = 2
	binary.BigEndian.PutUint32(hiResCookie[20:24], 96000)
	alacSub := &mp4ff.AlacBox{
		FrameLength: 4096,
		BitDepth:    24,
		Pb:          40,
		Mb:          10,
		Kb:          14,
		NumChannels: 2,
		SampleRate:  96000,
	}
	waveEntry := mp4ff.CreateAudioSampleEntryBox("alac", 2, 16, 44100, nil)
	waveEntry.Children = []mp4ff.Box{&mp4ff.WaveBox{Children: []mp4ff.Box{alacSub}}}
	alacInit := &mp4ff.InitSegment{
		Moov: &mp4ff.MoovBox{
			Traks: []*mp4ff.TrakBox{{
				Mdia: &mp4ff.MdiaBox{Minf: &mp4ff.MinfBox{Stbl: &mp4ff.StblBox{
					Stsd: &mp4ff.StsdBox{Children: []mp4ff.Box{waveEntry}},
				}}},
			}},
		},
	}
	gotCookie, ok := extractAndNormalizeALACInit(alacInit)
	if !ok || !bytes.Equal(gotCookie, hiResCookie) {
		t.Fatalf("extractAndNormalizeALACInit wave = ok:%t len:%d", ok, len(gotCookie))
	}
	if waveEntry.SampleSize != 24 || waveEntry.SampleRate != 48000 {
		t.Fatalf("normalized sample entry = (%d-bit, %d Hz), want (24-bit, 48000 Hz)", waveEntry.SampleSize, waveEntry.SampleRate)
	}
}

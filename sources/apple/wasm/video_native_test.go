package main

import (
	"net/http"
	"net/url"
	"testing"

	mp4ff "github.com/Eyevinn/mp4ff/mp4"
	"github.com/SyngUp/amcore-hiro-go/hls"
)

func TestMVMediaHostAllowlist(t *testing.T) {
	cases := []struct {
		method string
		rawURL string
		want   bool
	}{
		{http.MethodGet, "https://play.itunes.apple.com:443/mv/master.m3u8?lang=zh", true},
		{http.MethodGet, "https://play.itunes.apple.com/WebObjects/MZPlay.woa/wa/webPlayback?file=master.m3u8", false},
		{http.MethodGet, "https://play.itunes.apple.com/mv/segment.m4s", false},
		{http.MethodGet, "https://play-edge.itunes.apple.com/mv/master.m3u8", false},
		{http.MethodGet, "https://play.itunes.apple.com.example/mv/master.m3u8", false},
		{http.MethodGet, "http://play.itunes.apple.com/mv/master.m3u8", false},
		{http.MethodGet, "https://play.itunes.apple.com:8443/mv/master.m3u8", false},
		{http.MethodGet, "https://user@play.itunes.apple.com/mv/master.m3u8", false},
		{http.MethodPut, "https://play.itunes.apple.com/mv/master.m3u8", false},
		{http.MethodGet, "https://mvod-ssl.itunes.apple.com/master.m3u8", true},
		{http.MethodGet, "https://video-ssl.itunes.apple.com/seg001.m4s", true},
		{http.MethodGet, "https://vod-ak-amt.v.aaplimg.com/mv/1080p.m3u8", true},
		{http.MethodGet, "https://cdn.applemusic.com/video/seg.mp4", true},
		{http.MethodGet, "https://a1.mzstatic.com/cert.bin", true},
		{http.MethodGet, "https://mv.cdn-apple.com/init.mp4", true},
		{http.MethodPost, "https://vod-ak-amt.v.aaplimg.com/mv/1080p.m3u8", false},
		{http.MethodGet, "http://vod-ak-amt.v.aaplimg.com/mv/1080p.m3u8", false},
		{http.MethodGet, "https://vod-ak-amt.v.aaplimg.com:8443/mv/1080p.m3u8", false},
		{http.MethodGet, "https://user:pass@mvod.itunes.apple.com/master.m3u8", false},
		{http.MethodGet, "https://evil-v.aaplimg.com.example/seg.mp4", false},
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

func TestMVPlaylistOnPlaybackHost(t *testing.T) {
	const playlist = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="stereo",NAME="Stereo",DEFAULT=YES,URI="audio.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=3100000,RESOLUTION=1280x720,CODECS="avc1.64001f,mp4a.40.2",AUDIO="stereo"
video.m3u8
`
	upstream := newApple(map[string]func(*http.Request) (int, string){
		"/mv/master.m3u8": reply(http.StatusOK, playlist),
	})
	c := newCatalog(upstream, "")
	body, base, err := c.fetchPlaylistTextWithBase(t.Context(), "https://play.itunes.apple.com/mv/master.m3u8?lang=zh")
	if err != nil {
		t.Fatal(err)
	}
	master, err := hls.ParseMasterPlaylist(body, base)
	if err != nil {
		t.Fatal(err)
	}
	tiers := mvPlayableTiers(master)
	if len(tiers) != 1 || tiers[0].info.ID != 720 {
		t.Fatalf("未读到主清单中的 720P 档位：%+v", tiers)
	}
	audio, ok := master.SelectAudioFor(tiers[0].variant)
	if !ok || audio.URI != "https://play.itunes.apple.com/mv/audio.m3u8?lang=zh" {
		t.Fatalf("独立音轨地址错误：%q", audio.URI)
	}
}

func TestSongDetailsExtractsMVIDAndRequestsMVRelation(t *testing.T) {
	const path = "/v1/catalog/cn/songs/9"
	gotRelate := ""
	upstream := newApple(map[string]func(*http.Request) (int, string){
		path: func(req *http.Request) (int, string) {
			gotRelate = req.URL.Query().Get("relate[songs]")
			return 200, `{"data":[{"id":"9","type":"songs"}],"resources":{
				"songs":{"9":{"id":"9","type":"songs","attributes":{"name":"红豆","playParams":{"id":"9"}},
					"relationships":{
						"artists":{"data":[{"id":"1","type":"artists"}]},
						"albums":{"data":[{"id":"5","type":"albums"}]},
						"music-videos":{"data":[{"id":"155667788","type":"music-videos"}]}}}},
				"artists":{"1":{"id":"1","type":"artists","attributes":{"name":"王菲"}}}}}`
		},
	})
	got, code := ask(t, upstream, "details", `{"kind":"songs","id":"9","storefront":"cn"}`)
	if code != "" {
		t.Fatalf("details code = %q", code)
	}
	if gotRelate != "albums,music-videos" {
		t.Fatalf("relate[songs] = %q, want albums,music-videos", gotRelate)
	}
	if got["mvId"] != "155667788" {
		t.Fatalf("mvId = %v, want 155667788", got["mvId"])
	}
}

func TestMVPlayableTiersFiltersFairPlayAVCAndOrdersDescending(t *testing.T) {
	masterBody := `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio-aac-256",NAME="Stereo",DEFAULT=YES,AUTOSELECT=YES,URI="audio_256.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=18000000,RESOLUTION=3840x2160,FRAME-RATE=23.976,CODECS="hvc1.2.4.L150.B0,mp4a.40.2",VIDEO-RANGE=PQ,HDCP-LEVEL=TYPE-1,AUDIO="audio-aac-256",ALLOWED-CPC="com.microsoft.playready:SL3000"
video_2160_hevc.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=7200000,RESOLUTION=1920x1080,FRAME-RATE=23.976,CODECS="hvc1.1.6.L120.90,mp4a.40.2",VIDEO-RANGE=SDR,HDCP-LEVEL=TYPE-0,AUDIO="audio-aac-256"
video_1080_hevc.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=5600000,RESOLUTION=1920x1080,FRAME-RATE=23.976,CODECS="avc1.640028,mp4a.40.2",VIDEO-RANGE=SDR,HDCP-LEVEL=TYPE-0,AUDIO="audio-aac-256"
video_1080_avc.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=3100000,RESOLUTION=1280x720,FRAME-RATE=23.976,CODECS="avc1.64001f,mp4a.40.2",VIDEO-RANGE=SDR,HDCP-LEVEL=TYPE-0,AUDIO="audio-aac-256"
video_720_avc.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=1500000,RESOLUTION=854x480,FRAME-RATE=23.976,CODECS="avc1.64001e,mp4a.40.2",VIDEO-RANGE=SDR,HDCP-LEVEL=TYPE-0,AUDIO="audio-aac-256"
video_480_avc.m3u8
`
	master, err := hls.ParseMasterPlaylist(masterBody, "https://mvod-ssl.itunes.apple.com/mv/master.m3u8")
	if err != nil {
		t.Fatal(err)
	}
	tiers := mvPlayableTiers(master)
	if len(tiers) != 3 {
		t.Fatalf("len(tiers) = %d, want 3 (%+v)", len(tiers), tiers)
	}
	if tiers[0].info.ID != 1080 || tiers[0].info.Name != "1080P" || tiers[0].info.Codecs != "avc1.640028,mp4a.40.2" {
		t.Fatalf("tier[0] = %+v", tiers[0].info)
	}
	if tiers[1].info.ID != 720 || tiers[2].info.ID != 480 {
		t.Fatalf("tiers = %+v", tiers)
	}
	if picked, ok := pickMVTier(tiers, 0); !ok || picked.info.ID != 1080 {
		t.Fatalf("pick auto = %+v, ok=%t", picked.info, ok)
	}
	if picked, ok := pickMVTier(tiers, 720); !ok || picked.info.ID != 720 {
		t.Fatalf("pick 720 = %+v, ok=%t", picked.info, ok)
	}
	if picked, ok := pickMVTier(tiers, 900); !ok || picked.info.ID != 720 {
		t.Fatalf("pick 900 -> 720 = %+v, ok=%t", picked.info, ok)
	}
	if picked, ok := pickMVTier(tiers, 360); !ok || picked.info.ID != 480 {
		t.Fatalf("pick 360 -> 480 = %+v, ok=%t", picked.info, ok)
	}
}

func TestMVPlaylistSegmentsSingleFileAndSeparateURLs(t *testing.T) {
	singleFile := `#EXTM3U
#EXT-X-VERSION:7
#EXT-X-TARGETDURATION:6
#EXT-X-MAP:URI="video.mp4",BYTERANGE="800@0"
#EXT-X-KEY:METHOD=SAMPLE-AES,URI="data:text/plain;base64,AAAA",KEYFORMAT="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"
#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://itunes.apple.com/155667788/c1",KEYFORMAT="com.apple.streamingkeydelivery"
#EXTINF:6.0,
#EXT-X-BYTERANGE:10000@800
video.mp4
#EXTINF:6.0,
#EXT-X-BYTERANGE:12000@10800
video.mp4
#EXT-X-ENDLIST
`
	pl1, err := hls.ParseEncryptedMediaPlaylist(singleFile, "https://mvod.itunes.apple.com/v/list.m3u8")
	if err != nil {
		t.Fatal(err)
	}
	keys1 := fairPlayMVKeyURIs(pl1)
	segs1, used1, ok := mvPlaylistSegments(pl1, keys1, videoByteLimit, true)
	if !ok || len(segs1) != 2 || len(keys1) != 1 || !used1[0] {
		t.Fatalf("single-file: ok=%t segs=%+v keys=%v used=%v", ok, segs1, keys1, used1)
	}
	if segs1[0].URL != "" || segs1[0].Offset != 800 || segs1[0].Length != 10000 || segs1[0].KeyIndex != 0 {
		t.Fatalf("seg0 = %+v", segs1[0])
	}

	separateFiles := `#EXTM3U
#EXT-X-VERSION:7
#EXT-X-TARGETDURATION:6
#EXT-X-MAP:URI="init.mp4"
#EXT-X-KEY:METHOD=NONE
#EXTINF:4.0,
seg0.m4s
#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://itunes.apple.com/155667788/c1",KEYFORMAT="com.apple.streamingkeydelivery"
#EXTINF:6.0,
seg1.m4s
#EXT-X-ENDLIST
`
	pl2, err := hls.ParseEncryptedMediaPlaylist(separateFiles, "https://vod-ak-amt.v.aaplimg.com/v/list.m3u8")
	if err != nil {
		t.Fatal(err)
	}
	keys2 := fairPlayMVKeyURIs(pl2)
	segs2, used2, ok := mvPlaylistSegments(pl2, keys2, videoByteLimit, true)
	if !ok || len(segs2) != 2 || !used2[0] {
		t.Fatalf("separate files: ok=%t segs=%+v used=%v", ok, segs2, used2)
	}
	if segs2[0].URL != "https://vod-ak-amt.v.aaplimg.com/v/seg0.m4s" || segs2[0].Length != 0 || segs2[0].KeyIndex != -1 {
		t.Fatalf("clear seg0 = %+v", segs2[0])
	}
	if segs2[1].URL != "https://vod-ak-amt.v.aaplimg.com/v/seg1.m4s" || segs2[1].KeyIndex != 0 {
		t.Fatalf("enc seg1 = %+v", segs2[1])
	}
	if _, _, ok := mvPlaylistSegments(pl2, keys2, audioByteLimit, false); ok {
		t.Fatal("audio mode must reject METHOD=NONE clear segment")
	}

	widevineOnly := `#EXTM3U
#EXT-X-VERSION:7
#EXT-X-MAP:URI="init.mp4"
#EXT-X-KEY:METHOD=SAMPLE-AES,URI="data:text/plain;base64,AAAA",KEYFORMAT="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"
#EXTINF:6.0,
seg0.m4s
#EXT-X-ENDLIST
`
	pl3, err := hls.ParseEncryptedMediaPlaylist(widevineOnly, "https://mvod.itunes.apple.com/v/list.m3u8")
	if err != nil {
		t.Fatal(err)
	}
	if _, _, ok := mvPlaylistSegments(pl3, fairPlayMVKeyURIs(pl3), videoByteLimit, true); ok {
		t.Fatal("widevine-only playlist without FairPlay key must be rejected")
	}
}

func makeVisualInitSegment(entries []*mp4ff.VisualSampleEntryBox) *mp4ff.InitSegment {
	stsd := &mp4ff.StsdBox{SampleCount: uint32(len(entries))}
	for _, entry := range entries {
		stsd.AddChild(entry)
	}
	stbl := &mp4ff.StblBox{Stsd: stsd}
	minf := &mp4ff.MinfBox{Stbl: stbl}
	hdlr := &mp4ff.HdlrBox{HandlerType: "vide"}
	mdia := &mp4ff.MdiaBox{Hdlr: hdlr, Minf: minf}
	trak := &mp4ff.TrakBox{Mdia: mdia}
	moov := &mp4ff.MoovBox{Traks: []*mp4ff.TrakBox{trak}}
	return &mp4ff.InitSegment{Moov: moov}
}

func makeEncvEntry(crypt, skip, ivSize byte) *mp4ff.VisualSampleEntryBox {
	tenc := &mp4ff.TencBox{
		DefaultCryptByteBlock:  crypt,
		DefaultSkipByteBlock:   skip,
		DefaultPerSampleIVSize: ivSize,
	}
	sinf := &mp4ff.SinfBox{Schi: &mp4ff.SchiBox{Tenc: tenc}}
	entry := mp4ff.NewVisualSampleEntryBox("encv")
	entry.Sinf = sinf
	return entry
}

func TestInspectNativeVideoInitStreamable(t *testing.T) {
	single := makeVisualInitSegment([]*mp4ff.VisualSampleEntryBox{makeEncvEntry(1, 9, 0)})
	info, ok := inspectNativeVideoInitStreamable(single)
	if !ok || info.stsdCount != 1 || info.cryptByteBlock != 1 || info.skipByteBlock != 9 || info.perSampleIVSize != 0 {
		t.Fatalf("single cbcs 1:9 = %+v, ok=%t", info, ok)
	}

	mismatch := makeVisualInitSegment([]*mp4ff.VisualSampleEntryBox{
		makeEncvEntry(1, 9, 0),
		makeEncvEntry(2, 8, 0),
	})
	if _, ok := inspectNativeVideoInitStreamable(mismatch); ok {
		t.Fatal("mismatched crypt:skip patterns across stsd must be rejected")
	}

	badIV := makeVisualInitSegment([]*mp4ff.VisualSampleEntryBox{makeEncvEntry(1, 9, 12)})
	if _, ok := inspectNativeVideoInitStreamable(badIV); ok {
		t.Fatal("invalid perSampleIVSize=12 must be rejected")
	}

	extraTrack := func(handler string) *mp4ff.InitSegment {
		seg := makeVisualInitSegment([]*mp4ff.VisualSampleEntryBox{makeEncvEntry(1, 9, 0)})
		seg.Moov.Traks = append(seg.Moov.Traks, &mp4ff.TrakBox{
			Mdia: &mp4ff.MdiaBox{Hdlr: &mp4ff.HdlrBox{HandlerType: handler}},
		})
		return seg
	}
	if _, ok := inspectNativeVideoInitStreamable(extraTrack("clcp")); !ok {
		t.Fatal("closed caption track beside the video must stay streamable")
	}
	if _, ok := inspectNativeVideoInitStreamable(extraTrack("soun")); ok {
		t.Fatal("muxed audio track must be rejected")
	}
}

func TestMVOperationsValidateIDAndAuth(t *testing.T) {
	c := newCatalogWithNative(newApple(nil), "", t.TempDir(), nil)
	for _, op := range []string{"mv-info", "mv-audio-stream", "mv-video-stream", "mv-audio", "mv-video"} {
		if _, err := c.run(t.Context(), op, `{"id":"not-a-number"}`); failureCode(err) != codeInvalid {
			t.Errorf("%s invalid id: code = %q, want %q", op, failureCode(err), codeInvalid)
		}
		if _, err := c.run(t.Context(), op, `{"id":"155667788"}`); failureCode(err) != codeAuthentication {
			t.Errorf("%s signed-out: code = %q, want %q", op, failureCode(err), codeAuthentication)
		}
	}
}

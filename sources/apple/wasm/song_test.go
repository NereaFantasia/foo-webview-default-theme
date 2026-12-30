package main

import (
	"fmt"
	"net/http"
	"slices"
	"strings"
	"testing"
)

const songCall = `{"kind":"songs","id":"9","storefront":"cn"}`

func TestSongCarriesCreditsAnalysisAndTheManifest(t *testing.T) {
	got, code := ask(t, newApple(map[string]func(*http.Request) (int, string){
		"/v1/catalog/cn/songs/9": func(req *http.Request) (int, string) {
			query := req.URL.Query()
			if include := query.Get("include[songs]"); !strings.Contains(include, "audio-analysis") || !strings.Contains(include, "composers") || query.Get("include[albums]") != "artists" || query.Has("include") {
				t.Errorf("query = %v", query)
			}
			return 200, `{"data":[{"id":"9","type":"songs"}],"resources":{
				"songs":{"9":{"id":"9","type":"songs","attributes":{"name":"红豆","isrc":"HKA819801091","audioLocale":"zh-Hans-CN","isAppleDigitalMaster":true,
						"extendedAssetUrls":{"enhancedHls":"https://aod.itunes.apple.com/9.m3u8"},"playParams":{"id":"9"}},
					"relationships":{"artists":{"data":[{"id":"1","type":"artists"}]},"albums":{"data":[{"id":"5","type":"albums"}]},
						"composers":{"data":[{"id":"2","type":"artists"}]},"audio-analysis":{"data":[{"id":"9","type":"audio-analysis"}]},
						"credits":{"data":[{"id":"9-3","type":"role-categories"},{"id":"9-4","type":"role-categories"}]}}}},
				"albums":{"5":{"id":"5","type":"albums","attributes":{"name":"唱游","artistName":"王菲","recordLabel":"EMI","copyright":"℗ 1998","upc":"724349"},
					"relationships":{"artists":{"data":[{"id":"1","type":"artists"}]}}}},
				"artists":{"1":{"id":"1","type":"artists","attributes":{"name":"王菲"}},"2":{"id":"2","type":"artists","attributes":{"name":"柳重言"}}},
				"audio-analysis":{"9":{"id":"9","type":"audio-analysis","attributes":{"bpm":{"main":68},"beats":{"beatsInMilliseconds":[1,2]}}}},
				"role-categories":{"9-3":{"attributes":{"kind":"composer-and-lyrics","title":"作曲与作词"},"relationships":{"credit-artists":{"data":[{"id":"p1"}]}}},
					"9-4":{"attributes":{"kind":"performer"}}},
				"credit-artists":{"p1":{"attributes":{"name":"林夕","roleNames":["作词"],
					"artwork":{"url":"https://is1-ssl.mzstatic.com/image/thumb/A/a.png/{w}x{h}bb.jpg","width":10,"height":10}}}}}}`
		},
	}), "song", songCall)
	if code != "" || got["locale"] != "zh-Hans-CN" || got["master"] != true || got["manifest"] != "https://aod.itunes.apple.com/9.m3u8" {
		t.Fatalf("got %v, code %q", got, code)
	}
	// 没有人员的分组不输出
	credits, _ := got["credits"].([]any)
	if len(credits) != 1 || at(credits[0], "title") != "作曲与作词" {
		t.Fatalf("credits = %v", credits)
	}
	people, _ := at(credits[0], "people").([]any)
	if len(people) != 1 || at(people[0], "name") != "林夕" || fmt.Sprint(at(people[0], "roles")) != "[作词]" || at(people[0], "image") == nil {
		t.Errorf("people = %v", people)
	}
	if fmt.Sprint(got["composers"]) != "[map[id:2 name:柳重言]]" || at(got["album"], "label") != "EMI" || at(got["album"], "copyright") != "℗ 1998" ||
		fmt.Sprint(at(got["album"], "artists")) != "[map[id:1 name:王菲]]" {
		t.Errorf("composers %v, album %v", got["composers"], got["album"])
	}
	if fmt.Sprint(got["analysis"]) != "map[beats:map[beatsInMilliseconds:[1 2]] bpm:map[main:68]]" {
		t.Errorf("analysis = %v", got["analysis"])
	}
}

func TestVariantsListLosslessTiersOnly(t *testing.T) {
	const address = `{"manifest":"https://aod.itunes.apple.com/9.m3u8"}`
	playlist := "#EXTM3U\n" +
		`#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio-stereo-256",NAME="songEnhanced"` + "\n" +
		`#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio-alac-stereo-96000-24",NAME="songEnhanced",SAMPLE-RATE=96000,BIT-DEPTH=24` + "\n" +
		`#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=265111,BANDWIDTH=267800,CODECS="mp4a.40.2",AUDIO="audio-stereo-256"` + "\na.m3u8\n" +
		`#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=2472826,BANDWIDTH=2505398,CODECS="alac",AUDIO="audio-alac-stereo-96000-24"` + "\nb.m3u8\n"
	value, err := newCatalog(newApple(map[string]func(*http.Request) (int, string){"/9.m3u8": reply(200, playlist)}), "").run(t.Context(), "variants", address)
	if err != nil || fmt.Sprint(value) != "[{96000 24 2472826}]" {
		t.Errorf("got %v, %v", value, err)
	}
	if _, err := newCatalog(newApple(map[string]func(*http.Request) (int, string){"/9.m3u8": reply(200, "#EXTM3U\n#EXT-X-ENDLIST\n")}), "").run(t.Context(), "variants", address); failureCode(err) != codeUnreadable {
		t.Errorf("a media playlist gives %v", err)
	}
	if _, err := newCatalog(newApple(nil), "").run(t.Context(), "variants", `{"manifest":"https://example.com/9.m3u8"}`); err == nil {
		t.Error("an address outside Apple's hosts was fetched")
	}
}

func TestDeviceVariantsOnlyFillAMissingHiResTier(t *testing.T) {
	cd, hiRes := variant{SampleRate: 48000, BitDepth: 24}, variant{SampleRate: 96000, BitDepth: 24}
	device := func(found []variant, err error) func() ([]variant, error) {
		return func() ([]variant, error) { return found, err }
	}
	cases := map[string]struct {
		public []variant
		device func() ([]variant, error)
		want   []variant
	}{
		"missing from the public playlist": {[]variant{cd}, device([]variant{cd, hiRes}, nil), []variant{cd, hiRes}},
		"device unreadable":                {[]variant{cd}, device(nil, failure(codeUnreadable)), []variant{cd}},
		"device without lossless":          {[]variant{cd}, device([]variant{}, nil), []variant{cd}},
		"already public": {[]variant{cd, hiRes}, func() ([]variant, error) {
			t.Error("the device playlist was read")
			return nil, nil
		}, []variant{cd, hiRes}},
	}
	for name, c := range cases {
		if got := preferDevice(c.public, c.device); !slices.Equal(got, c.want) {
			t.Errorf("%s: %v", name, got)
		}
	}
}

func TestAlbumMarksItsPopularTracks(t *testing.T) {
	album := func(tracks string) string {
		return `{"data":[{"id":"5","type":"albums"}],"resources":{"albums":{"5":{"id":"5","type":"albums","attributes":{"name":"叶惠美"},
			"relationships":{"tracks":{"data":[` + tracks + `]}}}},"songs":{"1":{"id":"1","type":"songs","attributes":{"name":"晴天"}}}}}`
	}
	for name, test := range map[string]struct{ tracks, want string }{
		"大于 0.7 才标": {`{"id":"1","type":"songs","meta":{"popularity":1}},{"id":"2","type":"songs","meta":{"popularity":0.75}},{"id":"3","type":"songs","meta":{"popularity":0.7}}`, "[1 2]"},
		"都不够热":      {`{"id":"1","type":"songs","meta":{"popularity":0.5}}`, "<nil>"},
		"没有热度":      {`{"id":"1","type":"songs"}`, "<nil>"},
	} {
		got, code := ask(t, newApple(map[string]func(*http.Request) (int, string){"/v1/catalog/cn/albums/5": reply(200, album(test.tracks))}),
			"details", `{"kind":"albums","id":"5","storefront":"cn"}`)
		if code != "" || fmt.Sprint(got["popular"]) != test.want {
			t.Errorf("%s: %v, code %q", name, got["popular"], code)
		}
	}
}

func TestAlbumCarriesItsMasterMark(t *testing.T) {
	for attributes, want := range map[string]any{
		`"name":"叶惠美","isMasteredForItunes":true`:  true,
		`"name":"叶惠美","isMasteredForItunes":false`: nil,
		`"name":"叶惠美"`: nil,
	} {
		got, code := ask(t, newApple(map[string]func(*http.Request) (int, string){"/v1/catalog/cn/albums/5": reply(200,
			`{"data":[{"id":"5","type":"albums"}],"resources":{"albums":{"5":{"id":"5","type":"albums","attributes":{`+attributes+`}}}}}`)}),
			"details", `{"kind":"albums","id":"5","storefront":"cn"}`)
		if code != "" || got["master"] != want {
			t.Errorf("%s: %v, code %q", attributes, got["master"], code)
		}
	}
}

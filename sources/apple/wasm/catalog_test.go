package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/SyngUp/amcore-hiro-go/ampapi"
)

// apple 是上游的替身：网页播放器的两个文件、地区资料，以及由用例给出的资料应答
type apple struct {
	mu      sync.Mutex
	answers map[string]func(*http.Request) (int, string)
	header  http.Header
	// 每个「域名 + 路径」收到的请求数
	calls map[string]int
}

func newApple(answers map[string]func(*http.Request) (int, string)) *apple {
	return &apple{answers: answers, header: http.Header{}, calls: map[string]int{}}
}

func (a *apple) RoundTrip(req *http.Request) (*http.Response, error) {
	if err := req.Context().Err(); err != nil {
		return nil, err
	}
	a.mu.Lock()
	a.calls[req.URL.Host+req.URL.Path]++
	a.mu.Unlock()
	status, body := 404, `{}`
	switch path := req.URL.Path; {
	case a.answers[path] != nil:
		status, body = a.answers[path](req)
	case path == "":
		status, body = 200, `<script src="/assets/index~test.js"></script>`
	case path == "/assets/index~test.js":
		status, body = 200, `"`+developerToken()+`"`
	case path == "/v1/storefronts/cn":
		status, body = 200, `{"data":[{"id":"cn","attributes":{"name":"中国大陆","defaultLanguageTag":"zh-Hans-CN","supportedLanguageTags":["zh-Hans-CN","en-GB"]}}]}`
	}
	if err := req.Context().Err(); err != nil {
		return nil, err
	}
	if status == 0 {
		return nil, errors.New("connection reset")
	}
	return &http.Response{
		Request: req, StatusCode: status, Header: a.header.Clone(), Body: io.NopCloser(strings.NewReader(body)),
	}, nil
}

func developerToken() string { return tokenFor(24 * time.Hour) }

func tokenFor(life time.Duration) string {
	part := base64.RawURLEncoding.EncodeToString
	return part([]byte(`{"typ":"JWT","alg":"ES256","kid":"WebPlayKid"}`)) + "." +
		part(fmt.Appendf(nil, `{"exp":%d}`, time.Now().Add(life).Unix())) + ".c2lnbmF0dXJl"
}

func reply(status int, body string) func(*http.Request) (int, string) {
	return func(*http.Request) (int, string) { return status, body }
}

const (
	searchPath = "/v1/catalog/cn/search"
	artistPath = "/v1/catalog/cn/artists/41760704"
	searchCall = `{"kind":"artists","term":"王菲","storefront":"cn"}`
	artistCall = `{"kind":"artists","id":"41760704","storefront":"cn"}`
)

func ask(t *testing.T, upstream http.RoundTripper, operation, input string) (map[string]any, string) {
	t.Helper()
	value, err := newCatalog(upstream, "").run(t.Context(), operation, input)
	if err != nil {
		return nil, failureCode(err)
	}
	text, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	var out map[string]any
	if err := json.Unmarshal(text, &out); err != nil {
		t.Fatal(err)
	}
	return out, ""
}

func TestSearchKeepsSameNameCandidatesAndNextOffset(t *testing.T) {
	upstream := newApple(map[string]func(*http.Request) (int, string){
		searchPath: func(req *http.Request) (int, string) {
			if got := req.URL.Query().Get("offset"); got != "21" {
				t.Errorf("offset = %q", got)
			}
			if got := req.URL.Query().Get("limit"); got != "20" {
				t.Errorf("limit = %q", got)
			}
			return 200, `{"results":{"artist":{"next":"/v1/catalog/cn/search?offset=42","data":[
				{"id":"1","type":"artists"},{"id":"2","type":"artists"},{"id":"3","type":"artists"},{"id":"4","type":"albums"}]}},
				"resources":{"artists":{
					"1":{"id":"1","type":"artists","attributes":{"name":"王菲","artwork":{"url":"https://a.test/{w}x{h}.jpg","width":10,"height":20}}},
					"2":{"id":"2","type":"artists","attributes":{"name":"王菲","artwork":{"url":"http://a.test/x.jpg"}}}},
				"albums":{"4":{"id":"4","type":"albums","attributes":{"name":"专辑"}}}}}`
		},
	})
	got, code := ask(t, upstream, "search", `{"kind":"artists","term":"王菲","storefront":"cn","offset":21}`)
	items, _ := got["items"].([]any)
	if code != "" || len(items) != 2 || got["nextOffset"] != 42.0 {
		t.Fatalf("got %v, code %q", got, code)
	}
	first, _ := items[0].(map[string]any)
	second, _ := items[1].(map[string]any)
	if first["id"] != "1" || first["image"] == nil || second["id"] != "2" || second["image"] != nil {
		t.Fatalf("items = %v", items)
	}
}

// 纯音乐只认 audioLocale：缺歌词的人声曲目不能标
func TestSearchMarksOnlyInstrumentalSongs(t *testing.T) {
	got, code := ask(t, newApple(map[string]func(*http.Request) (int, string){
		searchPath: reply(200, `{"results":{"song":{"data":[{"id":"501","type":"songs"},{"id":"502","type":"songs"}]}},
			"resources":{"songs":{
				"501":{"id":"501","type":"songs","attributes":{"name":"空灵钢琴","audioLocale":"zxx","hasLyrics":false}},
				"502":{"id":"502","type":"songs","attributes":{"name":"京剧唱段","audioLocale":"zh-Hans-CN","hasLyrics":false}}}}}`),
	}), "search", `{"kind":"songs","term":"钢琴","storefront":"cn"}`)
	items, _ := got["items"].([]any)
	if code != "" || len(items) != 2 {
		t.Fatalf("got %v, code %q", got, code)
	}
	instrumental, _ := items[0].(map[string]any)
	vocal, _ := items[1].(map[string]any)
	if instrumental["instrumental"] != true || vocal["instrumental"] != nil {
		t.Fatalf("items = %v", items)
	}
}

func TestSearchWithoutHitsIsAnEmptyPage(t *testing.T) {
	got, code := ask(t, newApple(map[string]func(*http.Request) (int, string){
		searchPath: reply(200, `{"results":{}}`),
	}), "search", searchCall)
	items, ok := got["items"].([]any)
	if code != "" || !ok || len(items) != 0 || got["nextOffset"] != nil {
		t.Fatalf("got %v, code %q", got, code)
	}
}

func artistReply(attributes string) func(*http.Request) (int, string) {
	return reply(200, `{"data":[{"id":"41760704","type":"artists"}],"resources":{"artists":{"41760704":{
		"id":"41760704","type":"artists","attributes":`+attributes+`,
		"views":{"top-songs":{"next":"/more?offset=10","data":[{"id":"9","type":"songs"}]}}}},
		"songs":{"9":{"id":"9","type":"songs","attributes":{"name":"红豆","durationInMillis":255000}}}}}`)
}

func TestArtistDetails(t *testing.T) {
	got, code := ask(t, newApple(map[string]func(*http.Request) (int, string){
		artistPath: artistReply(`{"name":"王菲","artistBio":"第一段<br>第二段 &amp; <i>完</i>","plainEditorialNotes":{"standard":"编辑介绍"},
			"editorialArtwork":{"musicContentColorLogoTrimmed":{"url":"https://a.test/logo/{w}x{h}bb.png"}},
			"editorialVideo":{"motionArtistSquare1x1":{"video":"https://a.test/v.m3u8"}}}`),
	}), "details", artistCall)
	if code != "" {
		t.Fatal(code)
	}
	bio, _ := got["biography"].(map[string]any)
	if bio["source"] != "biography" || bio["text"] != "第一段\n第二段 & 完" {
		t.Errorf("biography = %v", bio)
	}
	if logo := at(got, "artworks", "musicContentColorLogoTrimmed", "url"); logo != "https://a.test/logo/{w}x{h}{c}.{f}" {
		t.Errorf("logo = %v", logo)
	}
	if at(got, "motions", "motionArtistSquare1x1", "video") != "https://a.test/v.m3u8" {
		t.Errorf("motions = %v", got["motions"])
	}
	songs, _ := at(got, "shelves", "top-songs", "items").([]any)
	if len(songs) != 1 || at(got, "shelves", "top-songs", "nextOffset") != 10.0 {
		t.Errorf("top-songs = %v", at(got, "shelves", "top-songs"))
	}
	// 上游没有给出的版块不能当成空的
	if at(got, "shelves", "similar-artists") != nil {
		t.Errorf("similar-artists = %v", at(got, "shelves", "similar-artists"))
	}
}

// at 依次取嵌套对象的字段，中途缺少时答 nil
func at(value any, path ...string) any {
	for _, key := range path {
		object, _ := value.(map[string]any)
		value = object[key]
	}
	return value
}

func TestImageKeepsTheCropApplePicked(t *testing.T) {
	const base = "https://a.test/cover.png/"
	for given, want := range map[string]image{
		"{w}x{h}bb.jpg":                 {},
		"{w}x{h}{c}.{f}":                {},
		"{w}x{h}cc.jpg":                 {Crop: "cc"},
		"{w}x{h}mv.{f}":                 {Crop: "mv"},
		"{w}x{h}SC.DN02.jpg?l=zh-Hans":  {Crop: "SC.DN02", CropLanguage: "zh-Hans"},
		"{w}x{h}SC.FPESS05.jpg?l=en-GB": {Crop: "SC.FPESS05", CropLanguage: "en-GB"},
	} {
		want.URL, want.Width, want.Height = base+"{w}x{h}{c}.{f}", 4320, 1080
		got := imageOf(&ampapi.Artwork{URL: base + given, Width: 4320, Height: 1080})
		if got == nil || *got != want {
			t.Errorf("%s: got %+v, want %+v", given, got, want)
		}
	}
}

func TestSongDetails(t *testing.T) {
	const path = "/v1/catalog/cn/songs/9"
	got, code := ask(t, newApple(map[string]func(*http.Request) (int, string){
		path: reply(200, `{"data":[{"id":"9","type":"songs"}],"resources":{
			"songs":{"9":{"id":"9","type":"songs","attributes":{"name":"红豆","isrc":"HKA819801091","hasLyrics":true,"hasTimeSyncedLyrics":false,"playParams":{"id":"9"}},
				"relationships":{"artists":{"data":[{"id":"1","type":"artists"}]},"albums":{"data":[{"id":"5","type":"albums"}]}}}},
			"artists":{"1":{"id":"1","type":"artists","attributes":{"name":"王菲"}}}}}`),
	}), "details", `{"kind":"songs","id":"9","storefront":"cn"}`)
	if code != "" || got["albumId"] != "5" || got["lyrics"] != "plain" || got["playable"] != true || fmt.Sprint(got["artists"]) != "[map[id:1 name:王菲]]" {
		t.Errorf("got %v", got)
	}
}

func TestShelfReadsOnlyDeclaredShelves(t *testing.T) {
	upstream := newApple(map[string]func(*http.Request) (int, string){
		artistPath + "/view/full-albums": func(req *http.Request) (int, string) {
			if got := req.URL.Query().Encode(); !strings.Contains(got, "limit=100") || !strings.Contains(got, "offset=10") {
				t.Errorf("query = %q", got)
			}
			return 200, `{"next":"/v1/x?offset=20","data":[{"id":"5","type":"albums","attributes":{"name":"唱游"}}]}`
		},
		"/v1/catalog/cn/albums/5/tracks": reply(200, `{"data":[{"id":"9","type":"songs","attributes":{"name":"红豆"}}]}`),
	})
	for input, want := range map[string]string{
		`{"kind":"artists","id":"41760704","storefront":"cn","shelf":"full-albums","offset":10}`: "唱游 20",
		`{"kind":"albums","id":"5","storefront":"cn","shelf":"tracks"}`:                          "红豆 <nil>",
		`{"kind":"artists","id":"41760704","storefront":"cn","shelf":"library"}`:                 codeInvalid,
		`{"kind":"me","id":"5","storefront":"cn","shelf":"tracks"}`:                              codeInvalid,
	} {
		got, code := ask(t, upstream, "shelf", input)
		if items, _ := got["items"].([]any); code == "" && len(items) == 1 {
			code = fmt.Sprint(at(items[0], "name"), " ", got["nextOffset"])
		}
		if code != want {
			t.Errorf("%s: %q, want %q", input, code, want)
		}
	}
}

func TestCandidatesStopAtTheFirstEvidence(t *testing.T) {
	const path = "/v1/catalog/cn/songs"
	song := func(id string) string {
		return `{"data":[{"id":"` + id + `","type":"songs","attributes":{"name":"红豆"}}]}`
	}
	upstream := newApple(map[string]func(*http.Request) (int, string){
		path: func(req *http.Request) (int, string) {
			query := req.URL.Query()
			switch {
			case query.Get("ids") == "1":
				return 200, song("1")
			case query.Get("filter[isrc]") == "HKA819801091":
				return 200, song("2")
			}
			return 200, `{"data":[]}`
		},
		searchPath: func(req *http.Request) (int, string) {
			if req.URL.Query().Get("term") == "没有" {
				return 200, `{"results":{}}`
			}
			return 200, `{"results":{"song":` + song("3") + `}}`
		},
	})
	for input, want := range map[string]string{
		`"id":"1","code":"HKA819801091","query":"红豆"`: "id 1",
		// 目录 ID 在这个地区已经下架
		`"id":"8","code":"HKA819801091","query":"红豆"`: "code 2",
		`"id":"8","code":"ZZZZZ9999999","query":"红豆"`: "query 3",
		`"query":"没有"`: " 0",
		`"id":"8"`:     " 0",
	} {
		got, code := ask(t, upstream, "candidates", `{"kind":"songs","storefront":"cn",`+input+`}`)
		items, _ := got["items"].([]any)
		found := fmt.Sprint(got["by"], " ", len(items))
		if len(items) == 1 {
			found = fmt.Sprint(got["by"], " ", at(items[0], "id"))
		}
		if code != "" || found != want {
			t.Errorf("%s: %q, code %q, want %q", input, found, code, want)
		}
	}
	if _, code := ask(t, upstream, "candidates", `{"kind":"artists","storefront":"cn","query":"王菲"}`); code != codeInvalid {
		t.Errorf("artists: %q", code)
	}
}

func TestCandidatesReportFailureInsteadOfFallingBack(t *testing.T) {
	_, code := ask(t, newApple(map[string]func(*http.Request) (int, string){
		"/v1/catalog/cn/songs": reply(500, ``), searchPath: reply(200, `{"results":{}}`),
	}), "candidates", `{"kind":"songs","storefront":"cn","code":"HKA819801091","query":"红豆"}`)
	if code != codeUnavailable {
		t.Errorf("code = %q", code)
	}
}

func TestChartsPageThroughTheirOwnCursor(t *testing.T) {
	upstream := newApple(map[string]func(*http.Request) (int, string){
		"/v1/catalog/cn/charts": func(req *http.Request) (int, string) {
			// 不点名时 Apple 不给歌单的曲目数、海报与动态图
			if extend := req.URL.Query().Get("extend[playlists]"); extend != "trackCount,editorialArtwork,editorialVideo" {
				t.Errorf("extend[playlists] = %q", extend)
			}
			if req.URL.Query().Get("offset") == "50" {
				if types := req.URL.Query().Get("types"); types != "songs" {
					t.Errorf("types = %q", types)
				}
				return 200, `{"results":{"songs":[{"chart":"most-played","name":"热门歌曲","data":[{"id":"2","type":"songs","attributes":{"name":"乙"}}]}]}}`
			}
			return 200, `{"results":{"albums":[{"chart":"most-played","name":"热门专辑","data":[]}],
				"songs":[{"chart":"most-played","name":"热门歌曲","next":"/v1/catalog/cn/charts?chart=most-played&offset=50&types=songs&with=x","data":[{"id":"1","type":"songs","attributes":{"name":"甲"}}]}]}}`
		},
	})
	service := newCatalog(upstream, "")
	first, err := service.run(t.Context(), "charts", `{"storefront":"cn"}`)
	list, _ := first.([]chart)
	if err != nil || len(list) != 1 || list[0].Title != "热门歌曲" || list[0].Cursor == nil {
		t.Fatalf("first = %+v, %v", first, err)
	}
	second, err := service.run(t.Context(), "charts", `{"storefront":"cn","cursor":"`+*list[0].Cursor+`"}`)
	list, _ = second.([]chart)
	if err != nil || len(list) != 1 || list[0].Items[0].ID != "2" || list[0].Cursor != nil {
		t.Fatalf("second = %+v, %v", second, err)
	}
	if _, err := service.run(t.Context(), "charts", `{"storefront":"cn","cursor":"offset=1&extend=x"}`); failureCode(err) != codeInvalid {
		t.Errorf("unexpected cursor key: %v", err)
	}
}

func TestArtistAlbumsKeepCandidatesApart(t *testing.T) {
	service := newCatalog(newApple(map[string]func(*http.Request) (int, string){
		"/v1/catalog/cn/artists": func(req *http.Request) (int, string) {
			if ids := req.URL.Query().Get("ids"); ids != "1,2,3" {
				t.Errorf("ids = %q", ids)
			}
			return 200, `{"data":[{"id":"1","type":"artists"},{"id":"2","type":"artists"}],"resources":{
				"artists":{"1":{"id":"1","type":"artists","attributes":{"name":"王菲"},"relationships":{"albums":{"next":"/x?offset=100","data":[{"id":"5","type":"albums"}]}}},
					"2":{"id":"2","type":"artists","attributes":{"name":"王菲"},"relationships":{"albums":{"data":[]}}}},
				"albums":{"5":{"id":"5","type":"albums","attributes":{"name":"唱游","releaseDate":"1998-10-13","trackCount":13}}}}}`
		},
	}), "")
	got, err := service.run(t.Context(), "artist-albums", `{"storefront":"cn","ids":["1","2","3"]}`)
	list, _ := got.([]artistAlbums)
	if err != nil || len(list) != 2 || len(list[0].Albums.Items) != 1 || list[0].Albums.Items[0].TrackCount != 13 ||
		list[0].Albums.NextOffset == nil || len(list[1].Albums.Items) != 0 {
		t.Fatalf("got %+v, %v", got, err)
	}
}

func TestArtistBiographySource(t *testing.T) {
	for attributes, want := range map[string]any{
		`{"name":"王菲","artistBio":"","plainEditorialNotes":{"short":"编辑介绍"}}`: "editorial",
		`{"name":"王菲"}`: nil,
	} {
		got, code := ask(t, newApple(map[string]func(*http.Request) (int, string){artistPath: artistReply(attributes)}), "details", artistCall)
		bio, _ := got["biography"].(map[string]any)
		if code != "" || bio["source"] != want {
			t.Errorf("%s: biography = %v, code %q", attributes, got["biography"], code)
		}
	}
}

func TestEditorialSummaryIsLeftOutWhenItRepeatsTheText(t *testing.T) {
	for notes, want := range map[string]any{
		`{"short":"一句话","standard":"全文"}`: "一句话",
		`{"short":"全文","standard":"全文"}`:  nil,
		`{"standard":"全文"}`:               nil,
	} {
		got, code := ask(t, newApple(map[string]func(*http.Request) (int, string){artistPath: artistReply(`{"name":"王菲","plainEditorialNotes":` + notes + `}`)}), "details", artistCall)
		bio, _ := got["biography"].(map[string]any)
		if code != "" || bio["text"] != "全文" || bio["summary"] != want {
			t.Errorf("%s: biography = %v, code %q", notes, got["biography"], code)
		}
	}
}

func TestLanguageIsResolvedAgainstTheStorefront(t *testing.T) {
	for wanted, want := range map[string]string{"en-US": "en-GB", "zh-CN": "zh-Hans-CN", "": "zh-Hans-CN", "ja": "zh-Hans-CN"} {
		sent := ""
		answer := artistReply(`{"name":"王菲"}`)
		got, code := ask(t, newApple(map[string]func(*http.Request) (int, string){
			artistPath: func(req *http.Request) (int, string) {
				sent = req.URL.Query().Get("l")
				return answer(req)
			},
		}), "details", `{"kind":"artists","id":"41760704","storefront":"cn","language":"`+wanted+`"}`)
		if code != "" || sent != want || got["language"] != want {
			t.Errorf("%q: sent %q, answered %v, code %q", wanted, sent, got["language"], code)
		}
	}
}

func TestFailures(t *testing.T) {
	for name, item := range map[string]struct {
		operation, input string
		answer           func(*http.Request) (int, string)
		want             string
	}{
		"未知艺人":     {"details", artistCall, reply(404, `{}`), codeNotFound},
		"没有条目":     {"details", artistCall, reply(200, `{"data":[]}`), codeNotFound},
		"缺少条目字段":   {"details", artistCall, reply(200, `{}`), codeUnreadable},
		"答了另一位艺人":  {"details", artistCall, reply(200, `{"data":[{"id":"2","type":"artists","attributes":{"name":"别人"}}]}`), codeUnreadable},
		"不是 JSON":  {"details", artistCall, reply(200, `<html>`), codeUnreadable},
		"搜索缺少结果字段": {"search", searchCall, reply(200, `{}`), codeUnreadable},
		"限流":       {"search", searchCall, reply(429, ``), codeRateLimited},
		"上游故障":     {"search", searchCall, reply(500, ``), codeUnavailable},
		"连接断开":     {"search", searchCall, reply(0, ``), codeUnavailable},
		"未知地区":     {"details", `{"kind":"artists","id":"41760704","storefront":"zz"}`, reply(200, `{}`), codeInvalid},
		"未知操作":     {"nope", `{}`, reply(200, `{}`), codeUnsupported},
	} {
		upstream := newApple(map[string]func(*http.Request) (int, string){searchPath: item.answer, artistPath: item.answer})
		if _, code := ask(t, upstream, item.operation, item.input); code != item.want {
			t.Errorf("%s: code = %q, want %q", name, code, item.want)
		}
	}
}

func TestDroppedConnectionIsRetriedOnce(t *testing.T) {
	attempts := 0
	_, code := ask(t, newApple(map[string]func(*http.Request) (int, string){
		searchPath: func(*http.Request) (int, string) {
			if attempts++; attempts == 1 {
				return 0, ""
			}
			return 200, `{"results":{}}`
		},
	}), "search", searchCall)
	if code != "" || attempts != 2 {
		t.Fatalf("code %q after %d attempts", code, attempts)
	}
}

func TestCatalogSearchGoesToTheEdgeFirst(t *testing.T) {
	for name, item := range map[string]struct {
		edge, api, apiCalls int
		code                string
	}{
		"edge 能答时不用 api": {200, 429, 0, ""},
		"edge 被限流时用 api": {429, 200, 1, ""},
		"edge 出错时用 api":  {503, 200, 1, ""},
		"两边都被限流":         {429, 429, 1, codeRateLimited},
	} {
		t.Run(name, func(t *testing.T) {
			upstream := newApple(map[string]func(*http.Request) (int, string){
				searchPath: func(req *http.Request) (int, string) {
					if req.URL.Host == edgeHost {
						return item.edge, `{"results":{}}`
					}
					return item.api, `{"results":{}}`
				},
			})
			_, err := newCatalog(upstream, "").run(t.Context(), "search", searchCall)
			if err != nil || item.code != "" {
				if code := failureCode(err); code != item.code {
					t.Fatalf("code %q, want %q", code, item.code)
				}
			}
			if calls := upstream.calls[apiHost+searchPath]; calls != item.apiCalls || upstream.calls[edgeHost+searchPath] != 1 {
				t.Errorf("calls = %v", upstream.calls)
			}
		})
	}
}

func TestSearchCooldownLeavesOtherRequestsAlone(t *testing.T) {
	const library = "/v1/me/library"
	upstream := newApple(map[string]func(*http.Request) (int, string){
		searchPath: reply(429, ``), library: reply(200, `{}`),
	})
	upstream.header.Set("Retry-After", "30")
	guard := &upstreamGuard{next: upstream, until: map[string]time.Time{}}
	for path, want := range map[string]int{searchPath: 429, library: 200} {
		for range 2 {
			req, _ := http.NewRequestWithContext(t.Context(), http.MethodGet, "https://"+apiHost+path, nil)
			resp, err := guard.RoundTrip(req)
			if err != nil || resp.StatusCode != want {
				t.Fatalf("%s: %v %v", path, resp, err)
			}
		}
	}
}

func TestCooldownAnswersWithoutCallingUpstream(t *testing.T) {
	upstream := newApple(map[string]func(*http.Request) (int, string){searchPath: reply(429, ``)})
	upstream.header.Set("Retry-After", "30")
	service := newCatalog(upstream, "")
	for range 2 {
		started := time.Now()
		_, err := service.run(t.Context(), "search", searchCall)
		if code := failureCode(err); code != codeRateLimited || time.Since(started) > 5*time.Second {
			t.Fatalf("code %q after %v", code, time.Since(started))
		}
	}
	if calls := upstream.calls["amp-api.music.apple.com"+searchPath]; calls != 1 {
		t.Fatalf("upstream received %d requests", calls)
	}
}

func TestCancelledOperationDoesNotAffectAnother(t *testing.T) {
	entered := make(chan struct{}, 2)
	upstream := newApple(map[string]func(*http.Request) (int, string){
		"/assets/index~test.js": func(req *http.Request) (int, string) {
			entered <- struct{}{}
			select {
			case <-req.Context().Done():
				return 0, ""
			case <-time.After(200 * time.Millisecond):
				return 200, `"` + developerToken() + `"`
			}
		},
		searchPath: reply(200, `{"results":{}}`),
	})
	service := newCatalog(upstream, "")
	first, cancel := context.WithCancel(t.Context())
	firstCode := make(chan string, 1)
	go func() {
		_, err := service.run(first, "search", searchCall)
		firstCode <- failureCode(err)
	}()
	<-entered
	second := make(chan error, 1)
	go func() {
		_, err := service.run(t.Context(), "search", searchCall)
		second <- err
	}()
	cancel()
	if code := <-firstCode; code != codeCancelled {
		t.Errorf("first: %q", code)
	}
	if err := <-second; err != nil {
		t.Errorf("second: %v", err)
	}
}

func TestSavedTokenReplacesTheWebPlayerLookup(t *testing.T) {
	saved := tokenFor(48 * time.Hour)
	for name, item := range map[string]struct {
		token    string
		rejected bool
		lookups  int
	}{
		"仍有效":  {saved, false, 0},
		"快到期":  {tokenFor(30 * time.Minute), false, 1},
		"不是令牌": {"坏的", false, 1},
		"被拒绝":  {saved, true, 1},
	} {
		upstream := newApple(map[string]func(*http.Request) (int, string){
			searchPath: func(req *http.Request) (int, string) {
				if item.rejected && req.Header.Get("Authorization") == "Bearer "+saved {
					return 401, `{}`
				}
				return 200, `{"results":{}}`
			},
		})
		service := newCatalog(upstream, item.token)
		if _, err := service.run(t.Context(), "search", searchCall); err != nil {
			t.Errorf("%s: %v", name, err)
		}
		if got := upstream.calls["music.apple.com/assets/index~test.js"]; got != item.lookups {
			t.Errorf("%s: looked up %d times, want %d", name, got, item.lookups)
		}
	}
}

func TestOnlyDeclaredHostsAreReached(t *testing.T) {
	upstream := newApple(nil)
	guard := &upstreamGuard{next: upstream, until: map[string]time.Time{}}
	for _, target := range []string{"http://music.apple.com/", "https://example.test/", "https://music.apple.com:8443/"} {
		req, _ := http.NewRequest(http.MethodGet, target, nil)
		if _, err := guard.RoundTrip(req); failureCode(err) != codeUnsupported {
			t.Errorf("%s: %v", target, err)
		}
	}
	// 资料接口只放行开电台、取电台的曲目、标喜爱、添加到资料库与写自建歌单这几种写入
	for _, path := range []string{"/v1/me/library/playlist-folders", stationPath + "/x", nextTracksPath + "ra.1/x", nextTracksPath + "x"} {
		req, _ := http.NewRequest(http.MethodPost, "https://amp-api.music.apple.com"+path, nil)
		if _, err := guard.RoundTrip(req); failureCode(err) != codeUnsupported {
			t.Errorf("POST %s: %v", path, err)
		}
	}
	// 从资料库删除只放行单个歌曲、专辑与歌单
	for _, path := range []string{libraryAddPath, libraryAddPath + "/playlist-folders/p.a", libraryAddPath + "/songs/i.a/tracks"} {
		req, _ := http.NewRequest(http.MethodDelete, "https://amp-api.music.apple.com"+path, nil)
		if _, err := guard.RoundTrip(req); failureCode(err) != codeUnsupported {
			t.Errorf("DELETE %s: %v", path, err)
		}
	}
	if len(upstream.calls) != 0 {
		t.Errorf("calls = %v", upstream.calls)
	}
}

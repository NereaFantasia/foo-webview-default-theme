package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"testing"

	"github.com/SyngUp/amcore-hiro-go/ampapi"
)

const (
	userToken      = "0.user+token/0123456789=="
	storefrontPath = "/v1/me/storefront"
	renewURLPath   = "/WebObjects/MZPlay.woa/wa/renewMusicToken"
)

// signedIn 在 answers 之外补上账号地区的应答，并核对每个个人请求都带着用户令牌
func signedIn(t *testing.T, answers map[string]func(*http.Request) (int, string)) *apple {
	t.Helper()
	all := map[string]func(*http.Request) (int, string){
		storefrontPath: reply(200, `{"data":[{"id":"cn","attributes":{"defaultLanguageTag":"zh-Hans-CN"}}]}`),
	}
	for path, answer := range answers {
		all[path] = func(req *http.Request) (int, string) {
			if got := req.Header.Get("Media-User-Token"); got != userToken || req.URL.Host != "amp-api.music.apple.com" {
				t.Errorf("%s: host %q, user token %q", req.URL.Path, req.URL.Host, got)
			}
			return answer(req)
		}
	}
	return newApple(all)
}

func withToken(fields string) string {
	if fields != "" {
		fields = "," + fields
	}
	return `{"token":"` + userToken + `"` + fields + `}`
}

// text 执行答复不是对象的操作
func text(t *testing.T, upstream http.RoundTripper, operation, input string) (any, string) {
	t.Helper()
	value, err := newCatalog(upstream, "").run(t.Context(), operation, input)
	if err != nil {
		return nil, failureCode(err)
	}
	return value, ""
}

func TestCatalogRequestsCarryNoUserToken(t *testing.T) {
	upstream := newApple(map[string]func(*http.Request) (int, string){
		searchPath: func(req *http.Request) (int, string) {
			if got := req.Header.Get("Media-User-Token"); got != "" {
				t.Errorf("user token %q", got)
			}
			return 200, `{"results":{}}`
		},
	})
	if _, code := ask(t, upstream, "search", withToken(`"kind":"artists","term":"王菲","storefront":"cn"`)); code != "" {
		t.Fatalf("code %q", code)
	}
}

func TestRejectedLoginIsToldApartFromMissingAccess(t *testing.T) {
	lyrics := "/v1/catalog/cn/songs/1/syllable-lyrics"
	for name, item := range map[string]struct {
		status     int
		storefront []int
		want       string
	}{
		"内容不对账号开放":   {403, []int{200, 200}, codeMembership},
		"登录在途中失效":    {401, []int{200, 401}, codeAuthentication},
		"登录已经失效":     {200, []int{403}, codeAuthentication},
		"没法确认登录是否有效": {403, []int{200, 500}, codeUnavailable},
	} {
		reads := 0
		upstream := signedIn(t, map[string]func(*http.Request) (int, string){
			lyrics: reply(item.status, `{"data":[]}`),
			storefrontPath: func(*http.Request) (int, string) {
				status := item.storefront[min(reads, len(item.storefront)-1)]
				reads++
				return status, `{"data":[{"id":"cn","attributes":{"defaultLanguageTag":"zh-Hans-CN"}}]}`
			},
		})
		if _, code := text(t, upstream, "lyrics", withToken(`"id":"1"`)); code != item.want {
			t.Errorf("%s: code = %q, want %q", name, code, item.want)
		}
	}
}

func TestRejectedLoginDoesNotFetchANewDeveloperToken(t *testing.T) {
	const script = "music.apple.com/assets/index~test.js"
	for name, item := range map[string]struct{ check, downloads int }{
		"开发者令牌有效": {200, 1}, "开发者令牌也失效": {401, 2},
	} {
		upstream := newApple(map[string]func(*http.Request) (int, string){
			storefrontPath:       reply(401, `{}`),
			"/v1/storefronts/us": reply(item.check, `{"data":[]}`),
		})
		if _, code := text(t, upstream, "library", withToken(`"kind":"songs"`)); code != codeAuthentication {
			t.Errorf("%s: code %q", name, code)
		}
		if got := upstream.calls[script]; got != item.downloads {
			t.Errorf("%s: %d downloads, want %d", name, got, item.downloads)
		}
	}
}

func TestLyrics(t *testing.T) {
	const word, line = "/v1/catalog/cn/songs/1/syllable-lyrics", "/v1/catalog/cn/songs/1/lyrics"
	const document = `{"data":[{"attributes":{"ttmlLocalizations":"<tt/>"}}]}`
	for name, item := range map[string]struct {
		word, line func(*http.Request) (int, string)
		want       any
		code       string
	}{
		"逐字":     {reply(200, document), nil, "<tt/>", ""},
		"只有逐行":   {reply(404, `{}`), reply(200, document), "<tt/>", ""},
		"没有歌词":   {reply(404, `{}`), reply(404, `{}`), nil, ""},
		"应答里没有词": {reply(200, `{"data":[]}`), reply(200, `{"data":[]}`), nil, ""},
		"限流":     {reply(429, `{}`), nil, nil, codeRateLimited},
		"请求失败":   {reply(404, `{}`), reply(500, `{}`), nil, codeUnavailable},
		"读不出":    {reply(200, `<html>`), nil, nil, codeUnreadable},
	} {
		answers := map[string]func(*http.Request) (int, string){word: item.word}
		if item.line != nil {
			answers[line] = item.line
		}
		got, code := text(t, signedIn(t, answers), "lyrics", withToken(`"id":"1"`))
		if got != item.want || code != item.code {
			t.Errorf("%s: got %v, code %q", name, got, code)
		}
	}
	upstream := signedIn(t, map[string]func(*http.Request) (int, string){
		word: func(req *http.Request) (int, string) {
			if q := req.URL.Query(); q.Get("l[lyrics]") != "en-GB" || q.Get("l[script]") != "en-Latn" {
				t.Errorf("query = %v", q)
			}
			return 200, document
		},
	})
	if _, code := text(t, upstream, "lyrics", withToken(`"id":"1","language":"en"`)); code != "" {
		t.Errorf("code %q", code)
	}
}

func TestLibraryKeepsRepeatedTracksAndUploads(t *testing.T) {
	got, code := ask(t, signedIn(t, map[string]func(*http.Request) (int, string){
		"/v1/me/library/playlists/p.1/tracks": reply(200, `{"next":"/v1/me/library/playlists/p.1/tracks?offset=100","meta":{"total":103},
			"data":[{"id":"i.a","type":"library-songs"},{"id":"i.b","type":"library-songs"},{"id":"i.a","type":"library-songs"}],
			"resources":{"library-songs":{
				"i.a":{"id":"i.a","type":"library-songs","attributes":{"name":"红豆","dateAdded":"2025-01-02T03:04:05Z","playParams":{"id":"i.a","kind":"song","catalogId":"965771855"}}},
				"i.b":{"id":"i.b","type":"library-songs","attributes":{"name":"自己录的","dateAdded":"1970-01-01T00:00:00Z","playParams":{"id":"i.b","kind":"song"}}}}}}`),
	}), "library-shelf", withToken(`"kind":"playlists","id":"p.1"`))
	items, _ := got["items"].([]any)
	if code != "" || len(items) != 3 || got["nextOffset"] != 100.0 || got["total"] != 103.0 {
		t.Fatalf("got %v, code %q", got, code)
	}
	first, _ := items[0].(map[string]any)
	uploaded, _ := items[1].(map[string]any)
	last, _ := items[2].(map[string]any)
	if first["catalogId"] != "965771855" || first["uploaded"] != nil || first["added"] != "2025-01-02T03:04:05Z" || last["id"] != "i.a" {
		t.Errorf("first = %v, last = %v", first, last)
	}
	if uploaded["uploaded"] != true || uploaded["catalogId"] != nil || uploaded["added"] != nil {
		t.Errorf("uploaded = %v", uploaded)
	}
}

func TestLibrarySongsTakeCreditsFromTheCatalog(t *testing.T) {
	got, code := ask(t, signedIn(t, map[string]func(*http.Request) (int, string){
		"/v1/me/library/songs": func(req *http.Request) (int, string) {
			if include := req.URL.Query().Get("include"); include != "catalog" {
				t.Errorf("include = %q", include)
			}
			return 200, `{"data":[{"id":"i.a","type":"library-songs"},{"id":"i.b","type":"library-songs"},{"id":"i.c","type":"library-songs"}],"resources":{
				"library-songs":{
					"i.a":{"id":"i.a","type":"library-songs","attributes":{"name":"晴天","artistName":"周杰伦","playParams":{"id":"i.a","kind":"song","catalogId":"9"}},
						"relationships":{"catalog":{"data":[{"id":"9","type":"songs"}]}}},
					"i.b":{"id":"i.b","type":"library-songs","attributes":{"name":"自己录的","artistName":"我","playParams":{"id":"i.b","kind":"song"}},
						"relationships":{"catalog":{"data":[]}}},
					"i.c":{"id":"i.c","type":"library-songs","attributes":{"name":"晴天","artistName":"周杰伦","albumName":"自定专辑","releaseDate":"2020-01-01","durationInMillis":180000,"discNumber":2,"trackNumber":8,"playParams":{"id":"i.c","kind":"song","catalogId":"9"}},
						"relationships":{"catalog":{"data":[{"id":"9","type":"songs"}]}}}},
				"songs":{"9":{"id":"9","type":"songs","attributes":{"name":"晴天","albumName":"叶惠美","releaseDate":"2003-07-31","durationInMillis":269000,"discNumber":1,"trackNumber":3,"audioTraits":["lossless"]},
					"relationships":{"artists":{"data":[{"id":"300","type":"artists"}]},"albums":{"data":[{"id":"535","type":"albums"}]}}}},
				"artists":{"300":{"id":"300","type":"artists","attributes":{"name":"周杰伦"}}}}}`
		},
	}), "library", withToken(`"kind":"songs"`))
	items, _ := got["items"].([]any)
	if code != "" || len(items) != 3 {
		t.Fatalf("got %v, code %q", got, code)
	}
	artists, _ := at(items[0], "artists").([]any)
	traits, _ := at(items[0], "traits").([]any)
	if at(items[0], "albumId") != "535" || len(artists) != 1 || at(artists[0], "id") != "300" || len(traits) != 1 ||
		at(items[0], "albumName") != "叶惠美" || at(items[0], "releaseDate") != "2003-07-31" ||
		at(items[0], "durationMs") != 269000.0 || at(items[0], "discNumber") != 1.0 || at(items[0], "trackNumber") != 3.0 {
		t.Errorf("linked = %v", items[0])
	}
	if at(items[1], "albumId") != nil || at(items[1], "artists") != nil || at(items[1], "traits") != nil {
		t.Errorf("uploaded = %v", items[1])
	}
	if at(items[2], "albumName") != "自定专辑" || at(items[2], "releaseDate") != "2020-01-01" ||
		at(items[2], "durationMs") != 180000.0 || at(items[2], "discNumber") != 2.0 || at(items[2], "trackNumber") != 8.0 {
		t.Errorf("kept = %v", items[2])
	}
}

func TestLibraryItemsAreFilledInFromTheCatalog(t *testing.T) {
	const art = `"artwork":{"url":"https://a.test/x.png/{w}x{h}SC.DN02.jpg?l=zh-Hans"}`
	const catalog = `"relationships":{"catalog":{"data":[{"id":"9","type":"%s"}]}}`
	for name, item := range map[string]struct{ kind, attributes, linked, field, want string }{
		"艺人的头像":     {"artists", `"name":"周杰伦"`, `"name":"周杰伦",` + art, "image", `"crop":"SC.DN02","cropLanguage":"zh-Hans"`},
		"歌单的曲目数":    {"playlists", `"name":"今日热门"`, `"name":"今日热门","trackCount":75`, "trackCount", "75"},
		"歌单的封面":     {"playlists", `"name":"今日热门","artwork":{"url":"https://a.test/x.png/{w}x{h}SC.DN02.jpg"}`, art, "image", `"cropLanguage":"zh-Hans"`},
		"自建歌单的封面不换": {"playlists", `"name":"我的","canEdit":true,"artwork":{"url":"https://a.test/mine.png/{w}x{h}bb.jpg"}`, art, "image", "mine.png"},
	} {
		body := fmt.Sprintf(`{"data":[{"id":"l.1","type":"library-%[1]s"}],"resources":{
			"library-%[1]s":{"l.1":{"id":"l.1","type":"library-%[1]s","attributes":{%[2]s},`+fmt.Sprintf(catalog, item.kind)+`}},
			"%[1]s":{"9":{"id":"9","type":"%[1]s","attributes":{%[3]s}}}}}`, item.kind, item.attributes, item.linked)
		got, code := ask(t, signedIn(t, map[string]func(*http.Request) (int, string){
			"/v1/me/library/" + item.kind: reply(200, body),
		}), "library", withToken(`"kind":"`+item.kind+`"`))
		items, _ := got["items"].([]any)
		if code != "" || len(items) != 1 {
			t.Fatalf("%s: got %v, code %q", name, got, code)
		}
		if found, _ := json.Marshal(at(items[0], item.field)); !strings.Contains(string(found), item.want) {
			t.Errorf("%s: %s = %s", name, item.field, found)
		}
	}
}

func TestLibraryPages(t *testing.T) {
	const songs, tracks = "/v1/me/library/songs", "/v1/me/library/albums/l.1/tracks"
	for name, item := range map[string]struct {
		operation, fields, path string
		status                  int
		body                    string
		code                    string
	}{
		"空的媒体库":    {"library", `"kind":"songs"`, songs, 200, `{"data":[]}`, ""},
		"没有列表":     {"library", `"kind":"songs"`, songs, 200, `{}`, codeUnreadable},
		"有一项读不出":   {"library", `"kind":"songs"`, songs, 200, `{"data":[{"id":"i.1","type":"library-songs"}]}`, codeUnreadable},
		"偏移超出末尾":   {"library-shelf", `"kind":"albums","id":"l.1","offset":100`, tracks, 404, `{}`, ""},
		"专辑不在媒体库里": {"library-shelf", `"kind":"albums","id":"l.1"`, tracks, 404, `{}`, codeNotFound},
		"没搜到":      {"library-search", `"kind":"songs","term":"x"`, "/v1/me/library/search", 200, `{"results":{}}`, ""},
		"搜索应答不完整":  {"library-search", `"kind":"songs","term":"x"`, "/v1/me/library/search", 200, `{}`, codeUnreadable},
		"最近没有播放":   {"personal", `"kind":"recently-played"`, "/v1/me/recent/played/tracks", 200, `{"data":[]}`, ""},
		"没有的种类":    {"library", `"kind":"stations"`, "", 0, "", codeInvalid},
		"艺人不能按时间排": {"library", `"kind":"artists","sort":"-dateAdded"`, "", 0, "", codeInvalid},
		"不认识的排序":   {"library", `"kind":"songs","sort":"artistName"`, "", 0, "", codeInvalid},
		"MV 不能只看收藏":  {"library", `"kind":"music-videos","favorites":true`, "", 0, "", codeInvalid},
		"歌曲没有下一级":  {"library-shelf", `"kind":"songs","id":"i.1"`, "", 0, "", codeInvalid},
		"不认识的个人内容": {"personal", `"kind":"friends"`, "", 0, "", codeInvalid},
		"文件夹没有详情":  {"library-details", `"kind":"playlist-folders","id":"p.1"`, "", 0, "", codeInvalid},
		"没有带上用户令牌": {"library", "", "", 0, "", codeAuthentication},
	} {
		answers := map[string]func(*http.Request) (int, string){}
		if item.path != "" {
			answers[item.path] = reply(item.status, item.body)
		}
		input := withToken(item.fields)
		if item.fields == "" {
			input = `{"kind":"songs"}`
		}
		got, code := ask(t, signedIn(t, answers), item.operation, input)
		items, isList := got["items"].([]any)
		if code != item.code || code == "" && (!isList || len(items) != 0) {
			t.Errorf("%s: got %v, code %q", name, got, code)
		}
	}
}

func TestLibraryDetailsBringTheFirstPage(t *testing.T) {
	got, code := ask(t, signedIn(t, map[string]func(*http.Request) (int, string){
		"/v1/me/library/playlists/p.1": reply(200, `{"data":[{"id":"p.1","type":"library-playlists","attributes":{"name":"我的歌单","canEdit":true},
			"relationships":{"catalog":{"data":[]},"tracks":{"next":"?offset=100","data":[{"id":"i.1","type":"library-songs","attributes":{"name":"红豆"}}]}}}]}`),
	}), "library-details", withToken(`"kind":"playlists","id":"p.1"`))
	children, _ := got["children"].(map[string]any)
	items, _ := children["items"].([]any)
	if code != "" || got["name"] != "我的歌单" || got["editable"] != true || len(items) != 1 || children["nextOffset"] != 100.0 {
		t.Fatalf("got %v, code %q", got, code)
	}
}

func TestRecommendationsSkipGroupsWithoutItems(t *testing.T) {
	value, code := text(t, signedIn(t, map[string]func(*http.Request) (int, string){
		"/v1/me/recommendations": func(req *http.Request) (int, string) {
			if got := req.URL.Query().Get("timezone"); got != "+08:00" {
				t.Errorf("timezone = %q", got)
			}
			if got := req.URL.Query().Get("extend[albums]"); got != "editorialArtwork,editorialVideo,plainEditorialCard" {
				t.Errorf("extend[albums] = %q", got)
			}
			return 200, `{"data":[
				{"id":"1","type":"personal-recommendation","attributes":{"title":{"stringForDisplay":"为你推荐"},"hasSeeAll":true},"relationships":{"contents":{"data":[
					{"id":"5","type":"albums","attributes":{"name":"唱游","editorialVideo":{"motionDetailSquare":{"video":"https://a.test/v.m3u8"}}}},{"id":"6","type":"social-profiles","attributes":{"name":"朋友"}}]}}},
				{"id":"2","type":"personal-recommendation","attributes":{"title":{"stringForDisplay":"朋友在听"}},"relationships":{"contents":{"data":[]}}}]}`
		},
	}), "recommendations", withToken(`"timezone":"+08:00"`))
	groups, _ := value.([]recommendation)
	if code != "" || len(groups) != 1 || groups[0].Title != "为你推荐" || !groups[0].More || len(groups[0].Items) != 1 || groups[0].Items[0].ID != "5" {
		t.Fatalf("groups = %+v, code %q", groups, code)
	}
	if got := groups[0].Items[0].Motions["motionDetailSquare"].Video; got != "https://a.test/v.m3u8" {
		t.Errorf("motion = %q", got)
	}
}

func TestRecommendationsCarryReasons(t *testing.T) {
	value, code := text(t, signedIn(t, map[string]func(*http.Request) (int, string){
		"/v1/me/recommendations": reply(200, `{"data":[{"id":"19-a","type":"personal-recommendation"},{"id":"15-b","type":"personal-recommendation"}],"resources":{
			"personal-recommendation":{"19-a":{"id":"19-a","type":"personal-recommendation","attributes":{"title":{"stringForDisplay":"专属精选推荐"}},"relationships":{"contents":{"data":[
				{"id":"5","type":"albums","meta":{"reason":{"stringForDisplay":"再听一次"}}},{"id":"6","type":"albums"}]}}},
				"15-b":{"id":"15-b","type":"personal-recommendation","attributes":{},"relationships":{"contents":{"data":[{"id":"7","type":"albums","meta":{"editorialCard":"emc.1"}}]}}}},
			"albums":{"7":{"id":"7","type":"albums","attributes":{"name":"Megamix","plainEditorialCard":{"emc.1":{"plainEditorialNotes":{"tagline":"独家 DJ 混音"}}}}},"5":{"id":"5","type":"albums","attributes":{"name":"唱游","editorialArtwork":{"superHeroTall":{"url":"https://a.mzstatic.com/image/thumb/a.png/{w}x{h}SHT.AMTPPS01.jpg?l=zh-Hans","width":1680,"height":2240}}}},
				"6":{"id":"6","type":"albums","attributes":{"name":"寓言"}}}}}`),
	}), "recommendations", withToken(`"timezone":"+08:00"`))
	groups, _ := value.([]recommendation)
	if code != "" || len(groups) != 2 || len(groups[0].Items) != 2 || len(groups[1].Items) != 1 {
		t.Fatalf("groups = %+v, code %q", groups, code)
	}
	first, second := groups[0].Items[0], groups[0].Items[1]
	if first.Reason != "再听一次" || first.Poster == nil || first.Poster.Crop != "SHT.AMTPPS01" || second.Reason != "" {
		t.Errorf("items = %+v, %+v", first, second)
	}
	if card := groups[1].Items[0]; groups[1].Title != "" || card.Reason != "独家 DJ 混音" {
		t.Errorf("card = %+v", card)
	}
}

func TestRecommendationsNameTheirSeed(t *testing.T) {
	value, code := text(t, signedIn(t, map[string]func(*http.Request) (int, string){
		"/v1/me/recommendations": reply(200, `{"data":[{"id":"6-a","type":"personal-recommendation"},{"id":"15-b","type":"personal-recommendation"}],"resources":{
			"personal-recommendation":{
				"6-a":{"id":"6-a","type":"personal-recommendation","attributes":{"title":{"stringForDisplay":"专属推荐歌单"}},"relationships":{"contents":{"data":[{"id":"pl.pm-1","type":"playlists"}]}}},
				"15-b":{"id":"15-b","type":"personal-recommendation","attributes":{"title":{"stringForDisplay":"更多类似《寓言》的作品"},"titleWithoutName":{"stringForDisplay":"更多相似作品"}},"relationships":{
					"primary-content":{"data":[{"id":"6","type":"albums"}]},"contents":{"data":[{"id":"5","type":"albums"}]}}}},
			"playlists":{"pl.pm-1":{"id":"pl.pm-1","type":"playlists","attributes":{"name":"能量充电","artistNames":"Aimer、葵"}}},
			"albums":{"5":{"id":"5","type":"albums","attributes":{"name":"唱游"}},"6":{"id":"6","type":"albums","attributes":{"name":"寓言"}}}}}`),
	}), "recommendations", withToken(`"timezone":"+08:00"`))
	groups, _ := value.([]recommendation)
	if code != "" || len(groups) != 2 {
		t.Fatalf("groups = %+v, code %q", groups, code)
	}
	if got := groups[0]; got.About != nil || got.Label != "" || got.Items[0].ArtistNames != "Aimer、葵" {
		t.Errorf("mixes = %+v", got)
	}
	if got := groups[1]; got.About == nil || got.About.Name != "寓言" || got.Label != "更多相似作品" {
		t.Errorf("like = %+v", got)
	}
}

func TestStation(t *testing.T) {
	upstream := signedIn(t, map[string]func(*http.Request) (int, string){
		nextTracksPath + "ra.q-1": func(req *http.Request) (int, string) {
			if limit := req.URL.Query().Get("limit"); req.Method != http.MethodPost || limit != "10" {
				t.Errorf("%s limit = %q", req.Method, limit)
			}
			return 200, `{"data":[{"id":"1","type":"songs"}],"resources":{"songs":{"1":{"id":"1","type":"songs","attributes":{"name":"红豆","artistName":"王菲"}}}}}`
		},
	})
	value, code := text(t, upstream, "station", withToken(`"id":"ra.q-1"`))
	if tracks, _ := value.([]item); code != "" || len(tracks) != 1 || tracks[0].Name != "红豆" {
		t.Errorf("tracks = %+v, code %q", value, code)
	}
	if _, code := text(t, upstream, "station", withToken(`"id":"../library"`)); code != codeInvalid {
		t.Errorf("code = %q", code)
	}
}

func TestStationArtworkKeepsItsParts(t *testing.T) {
	got := imageOf(&ampapi.Artwork{URL: "https://a.mzstatic.com/image/thumb/a.png/{w}x{h}AM.RSMA04.{f}?imgLeft=Features%2Fa.png&imgRight=b.png&l=zh-Hans"})
	if got.Crop != "AM.RSMA04" || got.CropLanguage != "zh-Hans" || got.Overlay != "imgLeft=Features%2Fa.png&imgRight=b.png" {
		t.Errorf("image = %+v", got)
	}
}

func TestSimilar(t *testing.T) {
	const input = `"id":"100"`
	upstream := signedIn(t, map[string]func(*http.Request) (int, string){
		stationPath: func(req *http.Request) (int, string) {
			body, _ := io.ReadAll(req.Body)
			if got := string(body); req.Method != http.MethodPost || got != `{"data":[{"id":"100","type":"songs"}]}` {
				t.Errorf("%s %s", req.Method, got)
			}
			if got := req.URL.Query().Get("with"); got != "tracks" {
				t.Errorf("with = %q", got)
			}
			// Apple 对超过 10 首的请求答 400
			if limit, _ := strconv.Atoi(req.URL.Query().Get("limit[results:tracks]")); limit < 1 || limit > 10 {
				return 400, `{"errors":[{"code":"40005"}]}`
			}
			return 200, `{"results":{"station":{"id":"ra.1","type":"stations"},"tracks":[{"id":"1","type":"songs"},{"id":"2","type":"songs"}]},
				"resources":{"songs":{"1":{"id":"1","type":"songs","attributes":{"name":"红豆","artistName":"王菲"},
					"relationships":{"albums":{"data":[{"id":"9","type":"albums"}]}}}}}}`
		},
	})
	value, code := text(t, upstream, "similar", withToken(input))
	songs, _ := value.([]item)
	if code != "" || len(songs) != 1 || songs[0].ID != "1" || songs[0].Name != "红豆" || songs[0].AlbumID != "9" {
		t.Fatalf("songs = %+v, code %q", songs, code)
	}
	for name, tc := range map[string]struct{ input, body, want string }{
		"没有电台":     {input, `{"results":{}}`, ""},
		"没有结果":     {input, `{}`, codeUnreadable},
		"不是目录里的歌曲": {`"id":"i.1"`, `{"results":{}}`, codeInvalid},
	} {
		upstream := signedIn(t, map[string]func(*http.Request) (int, string){stationPath: reply(200, tc.body)})
		if _, code := text(t, upstream, "similar", withToken(tc.input)); code != tc.want {
			t.Errorf("%s: code %q, want %q", name, code, tc.want)
		}
	}
}

func TestReplay(t *testing.T) {
	const path = "/v1/me/music-summaries"
	withSongs := func(body string) func(*http.Request) (int, string) {
		return func(req *http.Request) (int, string) {
			if got := req.URL.Query().Get("include[song-period-summaries]"); got != "song" {
				t.Errorf("include = %q", got)
			}
			return 200, body
		}
	}
	got, code := ask(t, signedIn(t, map[string]func(*http.Request) (int, string){
		path: withSongs(`{"data":[{"id":"y","type":"music-summaries"}],"resources":{
			"music-summaries":{"y":{"id":"y","type":"music-summaries","attributes":{"period":"year","year":2026,"listenTimeInMinutes":1234},
				"views":{"top-songs":{"data":[{"id":"s","type":"song-period-summaries"}]},"top-artists":{"data":[{"id":"a","type":"artist-period-summaries"}]}}}},
			"song-period-summaries":{"s":{"id":"s","type":"song-period-summaries","attributes":{"playCount":42,"year":"2026"},"relationships":{"song":{"data":[{"id":"1","type":"songs"}]}}}},
			"artist-period-summaries":{"a":{"id":"a","type":"artist-period-summaries","attributes":{"playCount":50,"listenTimeInMinutes":99,"year":"2026"},"relationships":{"artist":{"data":[{"id":"9","type":"artists"}]}}}},
			"songs":{"1":{"id":"1","type":"songs","attributes":{"name":"红豆"}}},"artists":{"9":{"id":"9","type":"artists","attributes":{"name":"王菲"}}}}}`),
	}), "replay", withToken(""))
	songs, _ := got["songs"].([]any)
	artists, _ := got["artists"].([]any)
	albums, _ := got["albums"].([]any)
	if code != "" || got["year"] != 2026.0 || got["minutes"] != 1234.0 || len(songs) != 1 || len(artists) != 1 || albums == nil {
		t.Fatalf("got %v, code %q", got, code)
	}
	song, _ := songs[0].(map[string]any)
	artist, _ := artists[0].(map[string]any)
	if song["name"] != "红豆" || song["plays"] != 42.0 || artist["name"] != "王菲" || artist["minutes"] != 99.0 {
		t.Errorf("song = %v, artist = %v", song, artist)
	}
	for body, want := range map[string]string{`{"data":[]}`: "", `{}`: codeUnreadable} {
		if value, code := text(t, signedIn(t, map[string]func(*http.Request) (int, string){path: reply(200, body)}), "replay", withToken("")); value != nil || code != want {
			t.Errorf("%s: got %v, code %q", body, value, code)
		}
	}
}

func TestProfile(t *testing.T) {
	const about, social = "/v1/me/account", "/v1/me/social-profile"
	got, code := ask(t, signedIn(t, map[string]func(*http.Request) (int, string){
		about:  reply(200, `{"data":[{"id":"me","type":"accounts","attributes":{}}],"meta":{"subscription":{"active":true}}}`),
		social: reply(200, `{"data":[{"id":"sp.1","type":"social-profiles","attributes":{"name":" 小明 ","artwork":{"url":"https://a.test/{w}x{h}bb.jpg"}}}]}`),
	}), "profile", withToken(""))
	if code != "" || got["storefront"] != "cn" || got["name"] != "小明" || got["subscribed"] != true || got["avatar"] == nil {
		t.Errorf("got %v, code %q", got, code)
	}
	// 摘要取不到不影响登录
	got, code = ask(t, signedIn(t, map[string]func(*http.Request) (int, string){
		about: reply(500, `{}`), social: reply(404, `{}`),
	}), "profile", withToken(""))
	if code != "" || got["storefront"] != "cn" || got["name"] != nil || got["subscribed"] != nil {
		t.Errorf("got %v, code %q", got, code)
	}
}

func TestRenewAndRevoke(t *testing.T) {
	answer := func(status int, body string) *apple {
		return newApple(map[string]func(*http.Request) (int, string){
			renewURLPath: func(req *http.Request) (int, string) {
				if req.Method != http.MethodPost || req.Header.Get("X-Apple-Music-User-Token") != userToken ||
					req.Header.Get("Content-Type") != "application/json" {
					t.Errorf("%s %v", req.Method, req.Header)
				}
				return status, body
			},
		})
	}
	input := `"` + userToken + `"`
	if got, code := text(t, answer(200, `{"music-token":"new"}`), "renew", input); code != "" || got != "new" {
		t.Errorf("got %v, code %q", got, code)
	}
	for status, want := range map[int]string{200: codeUnreadable, 401: codeAuthentication, 500: codeUnavailable} {
		if _, code := text(t, answer(status, `{}`), "renew", input); code != want {
			t.Errorf("%d: code %q, want %q", status, code, want)
		}
	}
	upstream := newApple(map[string]func(*http.Request) (int, string){"/WebObjects/MZPlay.woa/wa/webPlayerLogout": reply(200, `{}`)})
	if _, code := text(t, upstream, "revoke", input); code != "" {
		t.Errorf("revoke: code %q", code)
	}
}

func TestAudioEndpointsAreAllowed(t *testing.T) {
	cases := []struct {
		method string
		rawURL string
		want   bool
	}{
		{http.MethodPost, "https://play.itunes.apple.com" + webPlaybackPath, true},
		{http.MethodPost, "https://play.itunes.apple.com" + audioLicensePath, true},
		{http.MethodGet, "https://aod-ssl.itunes.apple.com/asset.m3u8", true},
		{http.MethodGet, "https://aod.itunes.apple.com/segment.m4s", true},
		{http.MethodGet, "https://s.mzstatic.com/skdtool_2021_certbundle.bin", true},
		{http.MethodGet, "https://play.itunes.apple.com" + webPlaybackPath, false},
		{http.MethodPost, "https://aod-ssl.itunes.apple.com/asset.m3u8", false},
		{http.MethodGet, "https://example.test/asset.m3u8", false},
	}
	for _, tc := range cases {
		address, err := url.Parse(tc.rawURL)
		if err != nil {
			t.Fatalf("parse %q: %v", tc.rawURL, err)
		}
		if got := allowed(tc.method, address); got != tc.want {
			t.Errorf("allowed(%s, %s) = %t, want %t", tc.method, tc.rawURL, got, tc.want)
		}
	}
}

func TestLoginURL(t *testing.T) {
	value, code := text(t, newApple(nil), "login-url", `{"origin":"https://foo-ui-webview2.local"}`)
	address, _ := value.(string)
	parsed, err := url.Parse(address)
	if code != "" || err != nil || !strings.HasPrefix(address, "https://authorize.music.apple.com/woa?") ||
		parsed.Query().Get("a") == "" || parsed.Query().Get("referrer") != "https://foo-ui-webview2.local" {
		t.Fatalf("address = %q, code %q", address, code)
	}
}

const favoriteLists = `{"data":[{"id":"p.own","type":"library-playlists"},{"id":"p.fav","type":"library-playlists"}],"resources":{"library-playlists":{
	"p.own":{"id":"p.own","type":"library-playlists","attributes":{"name":"自己建的","canEdit":true,"canDelete":true}},
	"p.fav":{"id":"p.fav","type":"library-playlists","attributes":{"name":"喜爱的歌曲","canEdit":false,"canDelete":false,"hasCatalog":false}}}}}`

func names(got map[string]any) string {
	out := []string{}
	items, _ := got["items"].([]any)
	for _, entry := range items {
		if fields, ok := entry.(map[string]any); ok {
			out = append(out, fmt.Sprint(fields["name"]))
		}
	}
	return strings.Join(out, ",")
}

func TestFavoriteSongsComeFromTheSystemPlaylist(t *testing.T) {
	upstream := signedIn(t, map[string]func(*http.Request) (int, string){
		"/v1/me/library/playlists": func(req *http.Request) (int, string) {
			if req.URL.Query().Get("filter[inFavorites]") != "true" {
				t.Errorf("query %q", req.URL.RawQuery)
			}
			return 200, favoriteLists
		},
		"/v1/me/library/playlists/p.fav/tracks": reply(200, `{"meta":{"total":1},"data":[{"id":"i.a","type":"library-songs"}],"resources":{"library-songs":{
			"i.a":{"id":"i.a","type":"library-songs","attributes":{"name":"红豆","playParams":{"id":"i.a","kind":"song","catalogId":"965771855"}}}}}}`),
	})
	if got, code := ask(t, upstream, "favorites", withToken(`"kind":"songs"`)); code != "" || names(got) != "红豆" {
		t.Errorf("songs %v, code %q", got, code)
	}
	// 系统歌单不算收藏的歌单
	if got, code := ask(t, upstream, "favorites", withToken(`"kind":"playlists"`)); code != "" || names(got) != "自己建的" {
		t.Errorf("playlists %v, code %q", got, code)
	}
}

func TestFavoriteSongsFallBackToTheLibrary(t *testing.T) {
	got, code := ask(t, signedIn(t, map[string]func(*http.Request) (int, string){
		"/v1/me/library/playlists": reply(200, `{"data":[]}`),
		"/v1/me/library/songs": func(req *http.Request) (int, string) {
			if req.URL.Query().Get("filter[inFavorites]") != "true" {
				t.Errorf("query %q", req.URL.RawQuery)
			}
			return 200, `{"data":[]}`
		},
	}), "favorites", withToken(`"kind":"songs"`))
	if code != "" || names(got) != "" {
		t.Errorf("got %v, code %q", got, code)
	}
	if _, code := ask(t, signedIn(t, map[string]func(*http.Request) (int, string){
		"/v1/me/library/albums": reply(500, `{}`),
	}), "favorites", withToken(`"kind":"albums"`)); code != codeUnavailable {
		t.Errorf("code %q", code)
	}
}

func TestFavoriteWrites(t *testing.T) {
	var sent []string
	upstream := signedIn(t, map[string]func(*http.Request) (int, string){
		favoritesPath: func(req *http.Request) (int, string) {
			sent = append(sent, req.Method+" "+req.URL.RawQuery)
			return 202, ``
		},
	})
	for input, want := range map[string]string{
		`"kind":"songs","id":"7","on":true`:         "POST ids[songs]=7",
		`"kind":"artists","id":"7"`:                 "DELETE ids[artists]=7",
		`"kind":"playlists","id":"pl.a","on":true`:  "POST ids[playlists]=pl.a",
		`"kind":"playlists","id":"p.own","on":true`: "POST ids[library-playlists]=p.own",
	} {
		sent = nil
		_, code := text(t, upstream, "favorite", withToken(input))
		got, _ := url.QueryUnescape(strings.Join(sent, ";"))
		if code != "" || got != want {
			t.Errorf("%s: sent %q, code %q", input, got, code)
		}
	}
	sent = nil
	for _, input := range []string{`"kind":"songs","id":"i.7"`, `"kind":"playlists","id":"7"`, `"kind":"stations","id":"ra.7"`} {
		if _, code := text(t, upstream, "favorite", withToken(input)); code != codeInvalid || len(sent) > 0 {
			t.Errorf("%s: sent %v, code %q", input, sent, code)
		}
	}
}

func TestRecentAlbumsAndPlaylists(t *testing.T) {
	got, code := ask(t, signedIn(t, map[string]func(*http.Request) (int, string){
		"/v1/me/recent/played": func(req *http.Request) (int, string) {
			if query := req.URL.Query(); !query.Has("format[resources]") || query.Get("format[resources]") != "" {
				t.Errorf("query %q", req.URL.RawQuery)
			}
			return 200, `{"data":[{"id":"9","type":"albums","attributes":{"name":"专辑"}},{"id":"pl.a","type":"playlists","attributes":{"name":"歌单"}}]}`
		},
	}), "personal", withToken(`"kind":"recent"`))
	if code != "" || names(got) != "专辑,歌单" {
		t.Errorf("got %v, code %q", got, code)
	}
}

func TestLibraryStateAndWrites(t *testing.T) {
	var writes []string
	record := func(req *http.Request) (int, string) {
		writes = append(writes, req.Method+" "+req.URL.Path+" "+req.URL.Query().Get("ids[albums]"))
		return 202, `{}`
	}
	upstream := signedIn(t, map[string]func(*http.Request) (int, string){
		"/v1/catalog/cn": reply(200, `{"data":[`+
			`{"id":"1","type":"songs","attributes":{"inLibrary":true}},`+
			`{"id":"2","type":"songs","attributes":{"inLibrary":false}}]}`),
		"/v1/catalog/cn/songs/12": reply(200, `{"data":[{"id":"12","type":"songs",`+
			`"relationships":{"library":{"data":[{"id":"i.abc","type":"library-songs"}]}}}]}`),
		"/v1/me/library":             record,
		"/v1/me/library/songs/i.abc": record,
	})
	got, code := ask(t, upstream, "library-state", withToken(`"kind":"songs","ids":["1","2"]`))
	if code != "" || fmt.Sprint(got["added"]) != "[1]" {
		t.Fatalf("state: %v %q", got, code)
	}
	for _, input := range []string{`"kind":"albums","id":"7","on":true`, `"kind":"songs","id":"12","on":false`} {
		if _, code := text(t, upstream, "library-set", withToken(input)); code != "" {
			t.Fatalf("%s: code %q", input, code)
		}
	}
	want := "POST /v1/me/library 7|DELETE /v1/me/library/songs/i.abc "
	if sent := strings.Join(writes, "|"); sent != want {
		t.Errorf("writes %q, want %q", sent, want)
	}
}

// 账号里上传的歌曲与自己建的歌单删掉后找不回来，只收目录 ID
func TestLibraryWritesOnlyTakeCatalogObjects(t *testing.T) {
	upstream := signedIn(t, nil)
	for _, input := range []string{
		`"kind":"songs","id":"i.abc","on":false`,
		`"kind":"albums","id":"l.abc","on":false`,
		`"kind":"playlists","id":"p.abc","on":false`,
		`"kind":"artists","id":"5","on":true`,
	} {
		if _, code := text(t, upstream, "library-set", withToken(input)); code != codeInvalid {
			t.Errorf("%s: code %q", input, code)
		}
	}
}

package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"

	amcore "github.com/SyngUp/amcore-hiro-go"
	"github.com/SyngUp/amcore-hiro-go/ampapi"
	"github.com/SyngUp/amcore-hiro-go/recognize"
)

type catalog struct {
	api           *ampapi.Client
	http          *http.Client
	shazam        *recognize.ShazamClient
	certMu        sync.Mutex
	cert          []byte
	nativeDir     string
	storageCodec  amcore.StorageCodec
	mgrMu         sync.Mutex
	mgr           *amcore.Manager
	profileMu     sync.Mutex
	cachedProfile *account
	mvMasterMu    sync.Mutex
	mvMasters     map[string]cachedMVMaster
}

// place 是每个操作都有的地区与语言
type place struct {
	Storefront string `json:"storefront"`
	Language   string `json:"language"`
}

type searchInput struct {
	place
	Kind   string `json:"kind"`
	Term   string `json:"term"`
	Offset int    `json:"offset"`
}

type detailsInput struct {
	place
	Kind string `json:"kind"`
	ID   string `json:"id"`
}

type shelfInput struct {
	detailsInput
	Shelf  string `json:"shelf"`
	Offset int    `json:"offset"`
}

type chartsInput struct {
	place
	Genre  string `json:"genre"`
	Cursor string `json:"cursor"`
}

type candidatesInput struct {
	detailsInput
	// 歌曲的 ISRC 或专辑的 UPC
	Code  string `json:"code"`
	Query string `json:"query"`
}

type artistsInput struct {
	place
	IDs []string `json:"ids"`
}

// biography 的 Source：biography 是艺人简介，editorial 是 Apple 的编辑介绍
type biography struct {
	Text   string `json:"text"`
	Source string `json:"source"`
	// 介绍的一句话写法；没有或与正文相同时不输出
	Summary string `json:"summary,omitempty"`
}

type details struct {
	item
	Storefront string `json:"storefront"`
	// 内容实际使用的语言，见 catalog.language
	Language string `json:"language"`
	// 艺人以外的种类是 Apple 的介绍或歌单说明，都记为 editorial
	Biography    *biography `json:"biography"`
	Origin       string     `json:"origin,omitempty"`
	BornOrFormed string     `json:"bornOrFormed,omitempty"`
	Group        bool       `json:"group,omitempty"`
	Modified     string     `json:"modified,omitempty"`
	// 宽图、艺术字与动态图，键是 Apple 的用途名，如 bannerUber、motionArtistSquare1x1
	Artworks map[string]image  `json:"artworks"`
	Motions  map[string]motion `json:"motions"`
	// 专辑里热门曲目的 ID
	Popular []string `json:"popular,omitempty"`
	// 专辑整张是 Apple Digital Master
	Master bool `json:"master,omitempty"`
	// 键是版块名，见 kinds。上游没有给出的版块不在表里，与空的版块不同
	Shelves map[string]shelf `json:"shelves"`
}

// albumExtras 是上游库的类型里没有的内容
type albumExtras struct {
	Resources struct {
		Albums map[string]struct {
			Attributes struct {
				// 与单曲的 isAppleDigitalMaster 是同一个标记
				Master bool `json:"isMasteredForItunes"`
			} `json:"attributes"`
		} `json:"albums"`
	} `json:"resources"`
}

// withMotions 让列表里的专辑与歌单带上动态图，歌单另带竖版海报
func withMotions(query url.Values) url.Values {
	query.Set("extend[playlists]", "trackCount,editorialArtwork,editorialVideo")
	query.Set("extend[albums]", "editorialVideo")
	return query
}

type chart struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	Items []item `json:"items"`
	// 原样传回 chartsInput.Cursor 取这个榜的下一页，没有下一页时为 null
	Cursor *string `json:"cursor"`
}

type candidates struct {
	// 按什么找到的：id、code 或 query；没有找到时为空串
	By    string `json:"by"`
	Items []item `json:"items"`
}

type artistAlbums struct {
	item
	Albums shelf `json:"albums"`
}

func (c *catalog) run(ctx context.Context, operation, input string) (any, error) {
	switch operation {
	case "search":
		return decoded(input, func(in searchInput) (any, error) { return c.search(ctx, in) })
	case "details":
		return decoded(input, func(in detailsInput) (any, error) { return c.details(ctx, in) })
	case "song":
		return decoded(input, func(in detailsInput) (any, error) { return c.song(ctx, in) })
	case "variants":
		return decoded(input, func(in variantsInput) (any, error) { return c.variants(ctx, in) })
	case "shelf":
		return decoded(input, func(in shelfInput) (any, error) { return c.shelf(ctx, in) })
	case "charts":
		return decoded(input, func(in chartsInput) (any, error) { return c.charts(ctx, in) })
	case "browse":
		return decoded(input, func(in place) (any, error) { return c.browse(ctx, in) })
	case "categories":
		return decoded(input, func(in place) (any, error) { return c.categories(ctx, in) })
	case "category":
		return decoded(input, func(in categoryInput) (any, error) { return c.category(ctx, in) })
	case "genres":
		return decoded(input, func(in place) (any, error) { return c.genres(ctx, in) })
	case "candidates":
		return decoded(input, func(in candidatesInput) (any, error) { return c.candidates(ctx, in) })
	case "artist-albums":
		return decoded(input, func(in artistsInput) (any, error) { return c.artistAlbums(ctx, in) })
	case "login-url":
		return decoded(input, func(in loginInput) (any, error) { return c.loginURL(ctx, in) })
	case "profile":
		return private(ctx, c, input, c.profile)
	case "lyrics":
		return private(ctx, c, input, c.lyrics)
	case "library":
		return private(ctx, c, input, c.library)
	case "library-details":
		return private(ctx, c, input, c.libraryDetails)
	case "library-shelf":
		return private(ctx, c, input, c.libraryShelf)
	case "library-search":
		return private(ctx, c, input, c.librarySearch)
	case "personal":
		return private(ctx, c, input, c.personal)
	case "recommendations":
		return private(ctx, c, input, c.recommendations)
	case "similar":
		return private(ctx, c, input, c.similar)
	case "station":
		return private(ctx, c, input, c.station)
	case "favorites":
		return private(ctx, c, input, c.favorites)
	case "favorite":
		return private(ctx, c, input, c.favorite)
	case "library-state":
		return private(ctx, c, input, c.libraryState)
	case "library-set":
		return private(ctx, c, input, c.librarySet)
	case "playlist-write":
		return private(ctx, c, input, c.playlistWrite)
	case "report-play":
		return private(ctx, c, input, c.reportPlay)
	case "replay":
		return private(ctx, c, input, c.replay)
	case "renew":
		return decoded(input, func(token string) (any, error) { return c.renew(ctx, token) })
	case "revoke":
		return decoded(input, func(token string) (any, error) { return c.revoke(ctx, token) })
	case "recognize":
		return decoded(input, func(in recognizeInput) (any, error) { return c.recognize(ctx, in) })
	case "alac-repair":
		return decoded(input, func(in alacRepairInput) (any, error) { return c.alacRepair(in) })
	case "audio":
		if c.hasNativeAccount() {
			return decoded(input, func(in audioInput) (any, error) {
				if in.Token != "" {
					return private(ctx, c, input, c.audio)
				}
				return c.nativeAudio(ctx, in)
			})
		}
		return private(ctx, c, input, c.audio)
	case "audio-stream":
		if c.hasNativeAccount() {
			return decoded(input, func(in audioInput) (any, error) {
				if in.Token != "" {
					return private(ctx, c, input, c.audioStream)
				}
				return c.nativeAudioStream(ctx, in)
			})
		}
		return private(ctx, c, input, c.audioStream)
	case "mv-info":
		return decoded(input, func(in mvInput) (any, error) { return c.mvInfo(ctx, in) })
	case "mv-audio-stream":
		return decoded(input, func(in mvInput) (any, error) { return c.mvAudioStream(ctx, in) })
	case "mv-audio":
		return decoded(input, func(in mvInput) (any, error) { return c.mvAudio(ctx, in) })
	case "mv-video-stream":
		return decoded(input, func(in mvInput) (any, error) { return c.mvVideoStream(ctx, in) })
	case "mv-video":
		return decoded(input, func(in mvInput) (any, error) { return c.mvVideo(ctx, in) })
	case "native-account":
		return decoded(input, func(in nativeAccountInput) (any, error) { return c.nativeAccount(ctx, in) })
	case "native-login-start":
		return decoded(input, func(in nativeLoginStartInput) (any, error) { return c.nativeLoginStart(ctx, in) })
	case "native-login-2fa":
		return decoded(input, func(in nativeLogin2FAInput) (any, error) { return c.nativeLogin2FA(ctx, in) })
	case "native-login-cancel":
		return decoded(input, func(in nativeLoginCancelInput) (any, error) { return c.nativeLoginCancel(in) })
	case "native-logout":
		return c.nativeLogout()
	case "native-slots":
		return c.nativeDeviceSlots(ctx)
	case "native-slot-remove":
		return decoded(input, func(in nativeSlotRemoveInput) (any, error) { return c.nativeRemoveDeviceSlot(ctx, in) })
	}
	return nil, failure(codeUnsupported)
}

func decoded[T any](input string, use func(T) (any, error)) (any, error) {
	var value T
	if json.Unmarshal([]byte(input), &value) != nil {
		return nil, failure(codeInvalid)
	}
	return use(value)
}

// language 答 storefront 支持的语言里与 wanted 最接近的一种，没有相近的或 wanted 为空时答默认语言。
// Apple 遇到不支持的语言会改用默认语言，但应答里不说明，所以要在请求前换算
func (c *catalog) language(ctx context.Context, in place) (string, error) {
	info, err := c.api.Storefront(ctx, in.Storefront)
	if ampapi.IsNotFound(err) {
		return "", failure(codeInvalid)
	}
	if err != nil {
		return "", err
	}
	return ampapi.ResolveLanguage(in.Language, info), nil
}

func (c *catalog) get(ctx context.Context, in place, path string, query url.Values, out any) (string, error) {
	return c.read(ctx, in, "", "/v1/catalog/"+in.Storefront+path, query, out)
}

// read 读一个地址并解析进 out，答实际使用的语言。token 是用户令牌，只有读个人内容时才给。
// 目录里的歌曲、专辑与 MV 都带上艺人，供各处列出艺人 ID
func (c *catalog) read(ctx context.Context, in place, token, path string, query url.Values, out any) (string, error) {
	return c.send(ctx, in, ampapi.RequestOptions{PathOrURL: path, Query: query, MediaUserToken: token}, out)
}

// send 同 read，请求方法与正文由 request 给出；request.Query 不能为 nil
func (c *catalog) send(ctx context.Context, in place, request ampapi.RequestOptions, out any) (string, error) {
	language, err := c.language(ctx, in)
	if err != nil {
		return "", err
	}
	for key, value := range map[string]string{
		"l": language, "platform": "web", "format[resources]": "map",
		"include[songs]": "artists", "relate[songs]": "albums,music-videos",
		"include[albums]": "artists", "include[music-videos]": "artists",
		// 歌单的曲目数不点名就不给
		"extend[playlists]": "trackCount",
	} {
		if !request.Query.Has(key) {
			request.Query.Set(key, value)
		}
	}
	return language, c.api.DoJSON(ctx, request, out)
}

func (c *catalog) search(ctx context.Context, in searchInput) (*shelf, error) {
	group := kinds[in.Kind].group
	if in.Kind == "top" {
		// Apple 挑出的最相关结果，各种类混排
		group = "top"
	}
	if group == "" {
		return nil, failure(codeInvalid)
	}
	language, err := c.language(ctx, in.place)
	if err != nil {
		return nil, err
	}
	// 网页端的分组搜索比普通搜索多认出一些艺人
	found, err := c.api.Search(ctx, in.Storefront, in.Term, ampapi.SearchOptions{
		// 通用搜索每页最多收 20 条，和主题后端的结果校验保持一致
		Groups: []string{group}, Limit: 20, Offset: in.Offset, Language: language,
	})
	if err != nil {
		return nil, err
	}
	if found.Results == nil {
		return nil, failure(codeUnreadable)
	}
	page := &shelf{Items: []item{}}
	if hits := found.Results[group]; hits != nil {
		page.Items = itemsOf(&found.Document, hits.Data)
		if in.Kind != "top" {
			page.Items = slices.DeleteFunc(page.Items, func(hit item) bool { return hit.Kind != in.Kind })
		}
		page.NextOffset = nextOffset(hits.Next)
	}
	return page, nil
}

func (c *catalog) details(ctx context.Context, in detailsInput) (*details, error) {
	about, known := kinds[in.Kind]
	if !known {
		return nil, failure(codeInvalid)
	}
	query := url.Values{
		"extend": {strings.Trim(about.extend+",editorialArtwork,editorialVideo,plainEditorialNotes", ",")},
	}
	if len(about.relations) > 0 {
		include := "include"
		if in.Kind == kindSongs {
			// 原因见 catalog.song
			include = "include[songs]"
		}
		query.Set(include, strings.Join(about.relations, ","))
	}
	if in.Kind == kindAlbums {
		query.Set("meta[albums:tracks]", "popularity")
	}
	if len(about.views) > 0 {
		query.Set("views", strings.Join(about.views, ","))
	}
	var raw json.RawMessage
	language, err := c.get(ctx, in.place, "/"+in.Kind+"/"+url.PathEscape(in.ID), query, &raw)
	if err != nil {
		return nil, err
	}
	var doc ampapi.Document
	if json.Unmarshal(raw, &doc) != nil || doc.Data == nil {
		return nil, failure(codeUnreadable)
	}
	if len(doc.Data) == 0 {
		return nil, failure(codeNotFound)
	}
	found := doc.Resolve(doc.Data[0])
	if found == nil || found.ID != in.ID || found.Attrs().Name == "" {
		return nil, failure(codeUnreadable)
	}
	a := found.Attrs()
	out := &details{
		item: itemOf(&doc, found), Storefront: in.Storefront, Language: language,
		Biography: biographyOf(a), Origin: a.Origin, BornOrFormed: a.BornOrFormed, Group: a.IsGroup,
		Modified: a.LastModifiedDate,
		Artworks: artworksOf(a.EditorialArtwork), Motions: motionsOf(a.EditorialVideo),
		Shelves: map[string]shelf{},
	}
	for _, name := range about.relations {
		if list := found.Relationships[name]; list != nil {
			out.Shelves[name] = shelfOf(&doc, list)
		}
	}
	for _, name := range about.views {
		if list := found.View(name); list != nil {
			out.Shelves[name] = shelfOf(&doc, list)
		}
	}
	if in.Kind == kindAlbums {
		out.Popular = popularTracks(found.Related("tracks").Data)
		var extras albumExtras
		if json.Unmarshal(raw, &extras) == nil {
			out.Master = extras.Resources.Albums[found.ID].Attributes.Master
		}
	}
	return out, nil
}

// biographyOf 里艺人没有简介时改用编辑介绍；其他种类只有编辑介绍或说明
func biographyOf(a *ampapi.Attributes) *biography {
	if text := ampapi.StripHTML(a.ArtistBio); text != "" {
		return &biography{Text: text, Source: "biography"}
	}
	for _, notes := range []*ampapi.EditorialNotes{a.PlainEditorialNotes, a.EditorialNotes, a.Description} {
		if text := ampapi.StripHTML(notes.Long()); text != "" {
			found := &biography{Text: text, Source: "editorial"}
			if brief := ampapi.StripHTML(notes.Brief()); brief != text {
				found.Summary = brief
			}
			return found
		}
	}
	return nil
}

func (c *catalog) shelf(ctx context.Context, in shelfInput) (*shelf, error) {
	about := kinds[in.Kind]
	path := "/" + in.Kind + "/" + url.PathEscape(in.ID) + "/"
	switch {
	case slices.Contains(about.views, in.Shelf):
		path += "view/"
	case !slices.Contains(about.relations, in.Shelf):
		return nil, failure(codeInvalid)
	}
	var doc ampapi.Document
	if _, err := c.get(ctx, in.place, path+in.Shelf, url.Values{"offset": {strconv.Itoa(in.Offset)}}, &doc); err != nil {
		return nil, err
	}
	if doc.Data == nil {
		return nil, failure(codeUnreadable)
	}
	return &shelf{Items: itemsOf(&doc, doc.Data), NextOffset: nextOffset(doc.Next)}, nil
}

// chartGroups 是榜单应答里的各组，按这个次序输出
var chartGroups = []string{kindSongs, kindAlbums, "playlists", "music-videos", "dailyGlobalTopCharts", "cityCharts"}

// chartKeys 是翻页游标里允许出现的参数
var chartKeys = []string{"chart", "chartId", "genre", "limit", "offset", "types"}

func (c *catalog) charts(ctx context.Context, in chartsInput) (any, error) {
	query := url.Values{
		"types": {"songs,albums,playlists,music-videos"}, "limit": {"50"}, "with": {"cityCharts,dailyGlobalTopCharts"},
	}
	if in.Genre != "" {
		query.Set("genre", in.Genre)
	}
	if in.Cursor != "" {
		given, err := url.ParseQuery(in.Cursor)
		if err != nil {
			return nil, failure(codeInvalid)
		}
		for key := range given {
			if !slices.Contains(chartKeys, key) {
				return nil, failure(codeInvalid)
			}
		}
		query = given
	}
	var doc struct {
		ampapi.Document
		Results map[string][]struct {
			Chart string             `json:"chart"`
			Name  string             `json:"name"`
			Next  string             `json:"next"`
			Data  []*ampapi.Resource `json:"data"`
		} `json:"results"`
	}
	if _, err := c.get(ctx, in.place, "/charts", withMotions(query), &doc); err != nil {
		return nil, err
	}
	if doc.Results == nil {
		return nil, failure(codeUnreadable)
	}
	out := []chart{}
	for _, name := range chartGroups {
		for _, found := range doc.Results[name] {
			entry := chart{ID: found.Chart, Title: found.Name, Items: itemsOf(&doc.Document, found.Data)}
			if next, err := url.Parse(found.Next); err == nil && found.Next != "" {
				cursor := next.Query()
				for key := range cursor {
					if !slices.Contains(chartKeys, key) {
						cursor.Del(key)
					}
				}
				text := cursor.Encode()
				entry.Cursor = &text
			}
			if len(entry.Items) > 0 {
				out = append(out, entry)
			}
		}
	}
	return out, nil
}

func (c *catalog) genres(ctx context.Context, in place) (any, error) {
	var doc ampapi.Document
	if _, err := c.get(ctx, in, "/genres", url.Values{"limit": {"200"}}, &doc); err != nil {
		return nil, err
	}
	if doc.Data == nil {
		return nil, failure(codeUnreadable)
	}
	out := []credit{}
	for _, genre := range doc.All(doc.Data) {
		if name := genre.Attrs().Name; name != "" {
			out = append(out, credit{ID: genre.ID, Name: name})
		}
	}
	return out, nil
}

// candidates 依次按目录 ID、ISRC 或 UPC、关键词找歌曲或专辑，前一种找到就不再往下。
// 只找不判断：同一个 ISRC 常有多次发行，关键词的结果更可能不是同一首，由调用方核对
func (c *catalog) candidates(ctx context.Context, in candidatesInput) (*candidates, error) {
	filter := map[string]string{kindSongs: "filter[isrc]", kindAlbums: "filter[upc]"}[in.Kind]
	if filter == "" {
		return nil, failure(codeInvalid)
	}
	lookup := func(query url.Values) ([]item, error) {
		var doc ampapi.Document
		if _, err := c.get(ctx, in.place, "/"+in.Kind, query, &doc); err != nil {
			return nil, err
		}
		if doc.Data == nil {
			return nil, failure(codeUnreadable)
		}
		return itemsOf(&doc, doc.Data), nil
	}
	for _, step := range []struct{ by, value, key string }{{"id", in.ID, "ids"}, {"code", in.Code, filter}} {
		if step.value == "" {
			continue
		}
		items, err := lookup(url.Values{step.key: {step.value}})
		if err != nil && !ampapi.IsNotFound(err) {
			return nil, err
		}
		if len(items) > 0 {
			return &candidates{By: step.by, Items: items}, nil
		}
	}
	if in.Query != "" {
		page, err := c.search(ctx, searchInput{place: in.place, Kind: in.Kind, Term: in.Query})
		if err != nil {
			return nil, err
		}
		if len(page.Items) > 0 {
			return &candidates{By: "query", Items: page.Items}, nil
		}
	}
	return &candidates{Items: []item{}}, nil
}

// artistAlbums 一次取几位艺人的专辑，用来分辨同名艺人。这里的专辑含单曲、现场与合辑，每位最多先给 100 张
func (c *catalog) artistAlbums(ctx context.Context, in artistsInput) (any, error) {
	var doc ampapi.Document
	query := url.Values{"ids": {strings.Join(in.IDs, ",")}, "include": {kindAlbums}, "limit[albums]": {"100"}}
	if _, err := c.get(ctx, in.place, "/artists", query, &doc); err != nil {
		return nil, err
	}
	if doc.Data == nil {
		return nil, failure(codeUnreadable)
	}
	out := []artistAlbums{}
	for _, found := range doc.All(doc.Data) {
		if found.Attrs().Name != "" {
			out = append(out, artistAlbums{item: itemOf(&doc, found), Albums: shelfOf(&doc, found.Related(kindAlbums))})
		}
	}
	return out, nil
}

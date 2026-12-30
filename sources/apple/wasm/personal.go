package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"

	"github.com/SyngUp/amcore-hiro-go/ampapi"
)

type lyricsInput struct {
	// 目录里的歌曲 ID
	ID string `json:"id"`
	// 译文的语言，省略时用账号地区的默认语言
	Language string `json:"language"`
}

// lyrics 答歌词原文，格式是 TTML，有译文与音译时一并带上。这首歌没有歌词或不在账号的地区时答 null
func (c *catalog) lyrics(ctx context.Context, who user, in lyricsInput) (any, error) {
	language, err := c.language(ctx, place{Storefront: who.storefront, Language: in.Language})
	if err != nil {
		return nil, err
	}
	// Apple 只看要不要拉丁字母，写 en-Latn 对各种语言的歌都有效
	text, err := c.api.SongLyrics(ctx, who.token, who.storefront, in.ID, ampapi.LyricsOptions{Language: language, Script: "en-Latn"})
	if ampapi.IsNotFound(err) || errors.Is(err, ampapi.ErrNoLyrics) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return text, nil
}

// libraryKind 说明媒体库里的一种对象怎样读
type libraryKind struct {
	// 列表里一并带上的关联对象
	include string
	// 下一级的名字，没有下一级时为空串
	children string
	// 能按加入时间排序；只看收藏的条件也只对这些种类有效
	dated, favorites bool
}

const kindFolders = "playlist-folders"

var libraryKinds = map[string]libraryKind{
	kindSongs:      {include: "catalog", dated: true, favorites: true},
	kindAlbums:     {include: "catalog", children: "tracks", dated: true, favorites: true},
	kindArtists:    {include: "catalog", children: "albums", favorites: true},
	"playlists":    {include: "catalog", children: "tracks", dated: true, favorites: true},
	"music-videos": {include: "catalog", dated: true},
	// 根文件夹的 ID 是 p.playlistsroot，下一级里既有歌单也有文件夹
	kindFolders: {children: "children"},
}

type libraryInput struct {
	Kind     string `json:"kind"`
	ID       string `json:"id"`
	Language string `json:"language"`
	Offset   int    `json:"offset"`
	// name 或 dateAdded，前面加 - 是倒序；省略时按名称
	Sort string `json:"sort"`
	// 只要收藏了的
	Favorites bool   `json:"favorites"`
	Term      string `json:"term"`
}

type libraryDetails struct {
	item
	// 下一级的第一页：专辑与歌单的曲目，艺人的专辑
	Items shelf `json:"children"`
}

const libraryPath = "/v1/me/library/"

// own 读一个个人地址并解析进 out
func (c *catalog) own(ctx context.Context, who user, language, path string, query url.Values, out any) error {
	_, err := c.read(ctx, place{Storefront: who.storefront, Language: language}, who.token, path, query, out)
	return err
}

// ownPage 读一页个人内容。每一项都要读得出：少一项时位置会错开，也会被误当作已从媒体库移除
func (c *catalog) ownPage(ctx context.Context, who user, language, path string, query url.Values) (*shelf, error) {
	var doc ampapi.Document
	if err := c.own(ctx, who, language, path, query, &doc); err != nil {
		return nil, err
	}
	return ownShelf(&doc, &ampapi.Relationship{Data: doc.Data, Next: doc.Next}, doc.Total())
}

func ownShelf(doc *ampapi.Document, list *ampapi.Relationship, total int) (*shelf, error) {
	if list.Data == nil {
		return nil, failure(codeUnreadable)
	}
	out := &shelf{Items: make([]item, 0, len(list.Data)), NextOffset: nextOffset(list.Next), Total: total}
	for _, ref := range list.Data {
		found := doc.Resolve(ref)
		if found == nil || found.ID == "" {
			return nil, failure(codeUnreadable)
		}
		out.Items = append(out.Items, itemOf(doc, found))
	}
	return out, nil
}

func (c *catalog) library(ctx context.Context, who user, in libraryInput) (any, error) {
	about, known := libraryKinds[in.Kind]
	if !known || in.Kind == kindFolders || in.Favorites && !about.favorites {
		return nil, failure(codeInvalid)
	}
	sort := in.Sort
	switch {
	case sort == "":
		sort = "name"
	case !slices.Contains([]string{"name", "-name", "dateAdded", "-dateAdded"}, sort),
		!about.dated && sort != "name":
		return nil, failure(codeInvalid)
	}
	query := pageQuery(in.Offset, 100)
	query.Set("sort", sort)
	query.Set("include", about.include)
	if in.Favorites {
		query.Set("filter[inFavorites]", "true")
	}
	return c.ownPage(ctx, who, in.Language, libraryPath+in.Kind, query)
}

func (c *catalog) libraryDetails(ctx context.Context, who user, in libraryInput) (any, error) {
	about := libraryKinds[in.Kind]
	if about.children == "" || in.Kind == kindFolders {
		return nil, failure(codeInvalid)
	}
	var doc ampapi.Document
	query := url.Values{"include": {about.children + ",catalog"}, "include[library-albums]": {"catalog"}, "include[library-songs]": {"catalog"}}
	if err := c.own(ctx, who, in.Language, libraryPath+in.Kind+"/"+url.PathEscape(in.ID), query, &doc); err != nil {
		return nil, err
	}
	if len(doc.Data) == 0 {
		return nil, failure(codeNotFound)
	}
	found := doc.Resolve(doc.Data[0])
	if found == nil || found.ID != in.ID {
		return nil, failure(codeUnreadable)
	}
	page, err := ownShelf(&doc, found.Related(about.children), 0)
	if err != nil {
		return nil, err
	}
	return &libraryDetails{item: itemOf(&doc, found), Items: *page}, nil
}

// libraryShelf 答下一级的一页。艺人名下没有专辑时 Apple 也答 404，要与艺人不存在区分时用 libraryDetails
func (c *catalog) libraryShelf(ctx context.Context, who user, in libraryInput) (any, error) {
	about := libraryKinds[in.Kind]
	if about.children == "" {
		return nil, failure(codeInvalid)
	}
	path := libraryPath + in.Kind + "/" + url.PathEscape(in.ID) + "/" + about.children
	query := pageQuery(in.Offset, 100)
	query.Set("include[library-albums]", "catalog")
	query.Set("include[library-songs]", "catalog")
	page, err := c.ownPage(ctx, who, in.Language, path, query)
	if ampapi.IsNotFound(err) && in.Offset > 0 {
		// 偏移超出末尾时 Apple 答 404
		return &shelf{Items: []item{}}, nil
	}
	if err != nil {
		return nil, err
	}
	return page, nil
}

func (c *catalog) librarySearch(ctx context.Context, who user, in libraryInput) (any, error) {
	if _, known := libraryKinds[in.Kind]; !known || in.Kind == kindFolders {
		return nil, failure(codeInvalid)
	}
	kind := libraryPrefix + in.Kind
	query := pageQuery(in.Offset, 25)
	query.Set("term", in.Term)
	query.Set("types", kind)
	var found struct {
		ampapi.Document
		Results map[string]*ampapi.Relationship `json:"results"`
	}
	if err := c.own(ctx, who, in.Language, libraryPath+"search", query, &found); err != nil {
		return nil, err
	}
	if found.Results == nil {
		return nil, failure(codeUnreadable)
	}
	if found.Results[kind] == nil {
		return &shelf{Items: []item{}}, nil
	}
	return ownShelf(&found.Document, found.Results[kind], 0)
}

func pageQuery(offset, limit int) url.Values {
	query := url.Values{"limit": {strconv.Itoa(limit)}}
	if offset > 0 {
		query.Set("offset", strconv.Itoa(offset))
	}
	return query
}

type personalInput struct {
	// recent、recently-added、recently-played、recent-stations 或 stations
	Kind     string `json:"kind"`
	Language string `json:"language"`
	Offset   int    `json:"offset"`
}

// personal 答个人内容的一页：最近播放的专辑与歌单、最近加入媒体库的、最近播放的曲目、最近听过的电台，
// 以及 Apple 为这个账号生成的电台。最近播放的几种都是新的在前，Apple 不给播放时刻
func (c *catalog) personal(ctx context.Context, who user, in personalInput) (any, error) {
	switch in.Kind {
	case "recent":
		query := pageQuery(in.Offset, 20)
		query.Set("types", "albums,library-albums,playlists,library-playlists")
		query.Set("include[library-albums]", "catalog")
		query.Set("include[library-playlists]", "catalog")
		// 按表答资料时这个接口只给引用，不带名称与封面
		query.Set("format[resources]", "")
		return c.ownPage(ctx, who, in.Language, "/v1/me/recent/played", query)
	case "recently-added":
		query := pageQuery(in.Offset, 25)
		query.Set("include", "catalog")
		return c.ownPage(ctx, who, in.Language, libraryPath+"recently-added", query)
	case "recently-played":
		query := pageQuery(in.Offset, 10)
		query.Set("types", "songs,library-songs")
		return c.ownPage(ctx, who, in.Language, "/v1/me/recent/played/tracks", query)
	case "recent-stations":
		return c.ownPage(ctx, who, in.Language, "/v1/me/recent/radio-stations", pageQuery(in.Offset, 10))
	case "stations":
		return c.ownPage(ctx, who, in.Language, "/v1/catalog/"+who.storefront+"/stations", url.Values{"filter[identity]": {"personal"}})
	}
	return nil, failure(codeInvalid)
}

type recommendationsInput struct {
	Language string `json:"language"`
	// 用户所在时区，如 +08:00；推荐按当地时间编排
	Timezone string `json:"timezone"`
	// 某一组的 ID，给出时答这一组的完整列表
	ID string `json:"id"`
}

type recommendation struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	Items []item `json:"items"`
	// 还能用 ID 取到更完整的列表
	More bool `json:"more"`
	// 按一张专辑推荐时有：那张专辑，与不含专辑名的标题，如「更多相似作品」
	About *item  `json:"about,omitempty"`
	Label string `json:"label,omitempty"`
}

// recommendations 答 Apple 为这个账号编排的主页推荐，每组一个标题。没有可用条目的组不列出
func (c *catalog) recommendations(ctx context.Context, who user, in recommendationsInput) (any, error) {
	path := "/v1/me/recommendations"
	query := url.Values{"name": {"listen-now"}, "timezone": {in.Timezone}, "include[library-playlists]": {"catalog"}, "include[personal-recommendation]": {"primary-content"}}
	if in.ID != "" {
		path += "/" + url.PathEscape(in.ID) + "/view/see-all"
		query.Set("include[personal-recommendation]", "contents")
		query.Set("limit[contents]", "100")
	}
	query = withMotions(query)
	query.Set("extend[albums]", "editorialArtwork,editorialVideo,plainEditorialCard")
	query.Set("extend[playlists]", query.Get("extend[playlists]")+",artistNames")
	query.Set("extend[stations]", "editorialArtwork,editorialVideo")
	var raw json.RawMessage
	if err := c.own(ctx, who, in.Language, path, query, &raw); err != nil {
		return nil, err
	}
	var doc ampapi.Document
	// 上游库的类型里没有每一项的来由。只有一张大图的组不带组名，来由写在那张专辑的编辑卡片里
	var about struct {
		Resources struct {
			Groups map[string]struct {
				Attributes struct {
					Label struct {
						Text string `json:"stringForDisplay"`
					} `json:"titleWithoutName"`
				} `json:"attributes"`
				Relationships struct {
					Contents struct {
						Data []struct {
							ID   string `json:"id"`
							Type string `json:"type"`
							Meta struct {
								Reason struct {
									Text string `json:"stringForDisplay"`
								} `json:"reason"`
								Card string `json:"editorialCard"`
							} `json:"meta"`
						} `json:"data"`
					} `json:"contents"`
				} `json:"relationships"`
			} `json:"personal-recommendation"`
			Albums map[string]struct {
				Attributes struct {
					Cards map[string]struct {
						Notes struct {
							Tagline string `json:"tagline"`
						} `json:"plainEditorialNotes"`
					} `json:"plainEditorialCard"`
				} `json:"attributes"`
			} `json:"albums"`
			Playlists map[string]struct {
				Attributes struct {
					ArtistNames string `json:"artistNames"`
				} `json:"attributes"`
			} `json:"playlists"`
		} `json:"resources"`
	}
	if json.Unmarshal(raw, &doc) != nil || doc.Data == nil {
		return nil, failure(codeUnreadable)
	}
	// 来由读不出时照样答各组
	_ = json.Unmarshal(raw, &about)
	out := []recommendation{}
	for _, group := range doc.All(doc.Data) {
		a := group.Attrs()
		if items := itemsOf(&doc, group.Related("contents").Data); len(items) > 0 {
			for _, entry := range about.Resources.Groups[group.ID].Relationships.Contents.Data {
				for i := range items {
					if items[i].Kind == entry.Type && items[i].ID == entry.ID {
						items[i].Reason = entry.Meta.Reason.Text
						if items[i].Reason == "" && entry.Type == kindAlbums {
							items[i].Reason = about.Resources.Albums[entry.ID].Attributes.Cards[entry.Meta.Card].Notes.Tagline
						}
					}
				}
			}
			for i := range items {
				if items[i].Kind == "playlists" {
					items[i].ArtistNames = about.Resources.Playlists[items[i].ID].Attributes.ArtistNames
				}
			}
			entry := recommendation{ID: group.ID, Title: string(a.Title), Items: items, More: a.HasSeeAll && in.ID == ""}
			seed := itemsOf(&doc, group.Related("primary-content").Data)
			if label := about.Resources.Groups[group.ID].Attributes.Label.Text; label != "" && len(seed) == 1 && seed[0].Kind == kindAlbums {
				entry.About, entry.Label = &seed[0], label
			}
			out = append(out, entry)
		}
	}
	return out, nil
}

type similarInput struct {
	// 目录里的歌曲 ID
	ID       string `json:"id"`
	Language string `json:"language"`
}

// stationPath 以给出的歌曲开一个接着放的电台。资料接口里只有它与 nextTracksPath 要发 POST
const stationPath = "/v1/me/stations/continuous"

// nextTracksPath 后面接电台 ID，取这个电台接下来的曲目
const nextTracksPath = "/v1/me/stations/next-tracks/"

// stationID 匹配电台 ID，如 ra.978194965
var stationID = regexp.MustCompile(`^ra\.[A-Za-z0-9_-]{1,120}$`)

type stationInput struct {
	ID       string `json:"id"`
	Language string `json:"language"`
}

// station 答一个电台接下来的一批曲目，每次取到的不同
func (c *catalog) station(ctx context.Context, who user, in stationInput) (any, error) {
	if !stationID.MatchString(in.ID) {
		return nil, failure(codeInvalid)
	}
	var found ampapi.Document
	_, err := c.send(ctx, place{Storefront: who.storefront, Language: in.Language}, ampapi.RequestOptions{
		Method:    http.MethodPost,
		PathOrURL: nextTracksPath + in.ID,
		// 一批最多 10 首，要得更多时整个请求被拒
		Query:          url.Values{"limit": {"10"}, "include[songs]": {"albums,artists"}},
		MediaUserToken: who.token,
	}, &found)
	if err != nil {
		return nil, err
	}
	if found.Data == nil {
		return nil, failure(codeUnreadable)
	}
	return itemsOf(&found, found.Data), nil
}

// similar 答与一首歌相似的歌曲：以它开电台，取电台的第一批。同一首歌每次取到的不同
func (c *catalog) similar(ctx context.Context, who user, in similarInput) (any, error) {
	if !numericID(in.ID) {
		return nil, failure(codeInvalid)
	}
	var found struct {
		ampapi.Document
		Results *struct {
			Tracks []*ampapi.Resource `json:"tracks"`
		} `json:"results"`
	}
	_, err := c.send(ctx, place{Storefront: who.storefront, Language: in.Language}, ampapi.RequestOptions{
		Method:    http.MethodPost,
		PathOrURL: stationPath,
		// 一批最多 10 首，要得更多时整个请求答 400
		Query:          url.Values{"with": {"tracks"}, "limit[results:tracks]": {"10"}},
		Body:           map[string]any{"data": []map[string]string{{"id": in.ID, "type": kindSongs}}},
		MediaUserToken: who.token,
	}, &found)
	if err != nil {
		return nil, err
	}
	if found.Results == nil {
		return nil, failure(codeUnreadable)
	}
	return itemsOf(&found.Document, found.Results.Tracks), nil
}

// replay 是一年的收听回顾
type replay struct {
	Year int `json:"year"`
	// 全年收听的分钟数
	Minutes int      `json:"minutes"`
	Songs   []played `json:"songs"`
	Artists []played `json:"artists"`
	Albums  []played `json:"albums"`
}

// played 是回顾里的一项，次序由 Apple 给出，艺人与专辑按收听时长从多到少排
type played struct {
	item
	Plays int `json:"plays"`
	// 收听的分钟数，歌曲没有
	Minutes int `json:"minutes,omitempty"`
}

type replayInput struct {
	Language string `json:"language"`
}

// replay 答最近一年的收听回顾，Apple 还没有生成时答 null
func (c *catalog) replay(ctx context.Context, who user, in replayInput) (any, error) {
	var raw json.RawMessage
	query := url.Values{
		"filter[year]": {"latest"}, "views": {"top-songs,top-artists,top-albums"},
		// 艺人与专辑缺省就带资料，歌曲不带
		"include[song-period-summaries]": {"song"},
	}
	if err := c.own(ctx, who, in.Language, "/v1/me/music-summaries", query, &raw); err != nil {
		return nil, err
	}
	var doc ampapi.Document
	// 上游库的类型里没有收听次数与时长
	var counts struct {
		Resources map[string]map[string]struct {
			Attributes struct {
				Period  string      `json:"period"`
				Year    json.Number `json:"year"`
				Plays   int         `json:"playCount"`
				Minutes int         `json:"listenTimeInMinutes"`
			} `json:"attributes"`
		} `json:"resources"`
	}
	if json.Unmarshal(raw, &doc) != nil || json.Unmarshal(raw, &counts) != nil || doc.Data == nil {
		return nil, failure(codeUnreadable)
	}
	for _, summary := range doc.All(doc.Data) {
		about := counts.Resources[summary.Type][summary.ID].Attributes
		year, err := about.Year.Int64()
		if about.Period != "year" || err != nil {
			continue
		}
		top := func(view, relation string) []played {
			out := []played{}
			if list := summary.View(view); list != nil {
				for _, entry := range doc.All(list.Data) {
					count := counts.Resources[entry.Type][entry.ID].Attributes
					for _, found := range itemsOf(&doc, entry.Related(relation).Data) {
						out = append(out, played{item: found, Plays: count.Plays, Minutes: count.Minutes})
					}
				}
			}
			return out
		}
		return &replay{
			Year: int(year), Minutes: about.Minutes,
			Songs: top("top-songs", "song"), Artists: top("top-artists", "artist"), Albums: top("top-albums", "album"),
		}, nil
	}
	return nil, nil
}

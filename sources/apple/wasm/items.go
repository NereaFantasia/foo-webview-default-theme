package main

import (
	"net/url"
	"regexp"
	"strconv"
	"strings"

	"github.com/SyngUp/amcore-hiro-go/ampapi"
	"github.com/SyngUp/amcore-hiro-go/ampapi/library"
)

// image 的地址是模板，末段统一为 {w}x{h}{c}.{f}，由取图方替换成宽、高、裁切方式与格式
type image struct {
	URL    string `json:"url"`
	Width  int    `json:"width"`
	Height int    `json:"height"`
	// 上游为这张图指定的裁切方式，如 cc、SC.DN02；整图不裁的 bb 不输出
	Crop string `json:"crop,omitempty"`
	// 图床把标题印到图上时用的语言，如 zh-Hans；没有指定时不输出
	CropLanguage string `json:"cropLanguage,omitempty"`
	// 图床拼图用的参数，如艺人电台封面里几张头像的地址；大多数图没有
	Overlay string `json:"overlay,omitempty"`
}

// motion 是一段循环播放的动态图，Video 为 HLS 地址
type motion struct {
	Video  string `json:"video"`
	Poster *image `json:"poster"`
}

type credit struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// item 是列表里的一个目录对象。各种类共用，上游没有给出的字段不输出，读的一方按未知处理
type item struct {
	Kind  string `json:"kind"`
	ID    string `json:"id"`
	Name  string `json:"name"`
	URL   string `json:"url,omitempty"`
	Image *image `json:"image,omitempty"`
	// 歌单与专辑的 3:4 竖版海报。上游只在点名要 editorialArtwork 时才给
	Poster *image `json:"poster,omitempty"`
	// 动态图，键同 details.Motions。上游只在点名要 editorialVideo 时才给
	Motions     map[string]motion `json:"motions,omitempty"`
	ArtistName  string            `json:"artistName,omitempty"`
	Artists     []credit          `json:"artists,omitempty"`
	AlbumName   string            `json:"albumName,omitempty"`
	AlbumID     string            `json:"albumId,omitempty"`
	MVID        string            `json:"mvId,omitempty"`
	Genres      []string          `json:"genres,omitempty"`
	ReleaseDate string            `json:"releaseDate,omitempty"`
	DurationMS  int64             `json:"durationMs,omitempty"`
	DiscNumber  int               `json:"discNumber,omitempty"`
	TrackNumber int               `json:"trackNumber,omitempty"`
	TrackCount  int               `json:"trackCount,omitempty"`
	ISRC        string            `json:"isrc,omitempty"`
	UPC         string            `json:"upc,omitempty"`
	Composer    string            `json:"composer,omitempty"`
	Label       string            `json:"label,omitempty"`
	Copyright   string            `json:"copyright,omitempty"`
	// explicit 或 clean
	Rating string `json:"rating,omitempty"`
	// Apple 标注的音质，如 lossless、hi-res-lossless、atmos；不代表能取到
	Traits []string `json:"traits,omitempty"`
	// 只有歌曲有：none 没有歌词，plain 没有时间轴，synced 有时间轴
	Lyrics string `json:"lyrics,omitempty"`
	// 只有歌曲有：没有歌词内容的纯音乐。缺歌词的人声曲目不算
	Instrumental bool   `json:"instrumental,omitempty"`
	Single       bool   `json:"single,omitempty"`
	Compilation  bool   `json:"compilation,omitempty"`
	Curator      string `json:"curator,omitempty"`
	Live         bool   `json:"live,omitempty"`
	// 这个地区能否播放；只有能播放的种类有
	Playable *bool `json:"playable,omitempty"`
	// 只有个人推荐里有：Apple 推荐它的来由，如「再听一次」
	Reason string `json:"reason,omitempty"`
	// 只有个人推荐里的歌单有：主要艺人，由 Apple 拼成一行
	ArtistNames string `json:"artistNames,omitempty"`
	*owned
}

// owned 是只有媒体库里的对象才有的字段
type owned struct {
	// 对应的目录对象，自己上传的或已下架的没有
	CatalogID string `json:"catalogId,omitempty"`
	// 自己上传、Apple 目录里没有的歌曲
	Uploaded bool `json:"uploaded,omitempty"`
	// 加入媒体库的时间。部分歌单上游给的是 1970 年，按未知处理，不输出
	Added string `json:"added,omitempty"`
	// 自己建的歌单
	Editable bool `json:"editable,omitempty"`
}

// libraryPrefix 是媒体库对象的种类名的前缀，去掉后就是对应的目录种类
const libraryPrefix = "library-"

// shelf 是一组对象的一页
type shelf struct {
	// 上游按请求语言给的标题，关联对象没有标题
	Title string `json:"title,omitempty"`
	Items []item `json:"items"`
	// 没有下一页时为 null
	NextOffset *int `json:"nextOffset"`
	// 总数，上游没有给出时不输出
	Total int `json:"total,omitempty"`
}

// kind 说明一种目录对象怎样搜索、详情里带哪些版块。版块名就是 Apple 的名字：
// full-albums 这类是完整列表，featured-albums、top-songs 这类是 Apple 挑选的
type kind struct {
	// 分组搜索里的组名
	group string
	// 关联对象，翻页地址是 /{名字}
	relations []string
	// 版块，翻页地址是 /view/{名字}
	views []string
	// 详情另外要的属性
	extend string
}

const kindSongs, kindAlbums, kindArtists = "songs", "albums", "artists"

var kinds = map[string]kind{
	kindArtists: {
		group: "artist",
		views: []string{
			"top-songs", "latest-release", "full-albums", "singles", "live-albums", "compilation-albums",
			"appears-on-albums", "featured-albums", "playlists", "top-music-videos", "similar-artists",
		},
		extend: "artistBio,bornOrFormed,isGroup,origin",
	},
	kindAlbums: {
		group:     "album",
		relations: []string{"tracks", "artists", "record-labels"},
		views:     []string{"other-versions", "appears-on", "related-videos", "more-by-artist", "you-might-also-like"},
	},
	kindSongs: {
		group:     "song",
		relations: []string{"albums", "artists", "music-videos", "station"},
	},
	"playlists": {
		group:     "playlist",
		relations: []string{"tracks"},
		views:     []string{"featured-artists", "more-by-curator"},
	},
	"music-videos": {
		group:     "music_video",
		relations: []string{"artists", "albums", "songs"},
		views:     []string{"more-by-artist", "more-in-genre"},
	},
	"record-labels": {group: "record_label", views: []string{"top-releases", "latest-releases"}},
	"stations":      {group: "station"},
}

// playableKinds 的对象带播放参数，缺少时表示这个地区不能播放
var playableKinds = map[string]bool{
	kindSongs: true, kindAlbums: true, "playlists": true, "music-videos": true, "stations": true,
}

func itemOf(doc *ampapi.Document, found *ampapi.Resource) item {
	a := found.Attrs()
	out := item{
		Kind: found.Type, ID: found.ID, Name: a.Name, URL: a.URL, Image: imageOf(a.Artwork),
		ArtistName: a.ArtistName, AlbumName: a.AlbumName, Genres: a.GenreNames,
		ReleaseDate: a.ReleaseDate, DurationMS: a.DurationInMillis,
		DiscNumber: a.DiscNumber, TrackNumber: a.TrackNumber, TrackCount: a.TrackCount,
		ISRC: a.ISRC, UPC: a.UPC, Composer: a.ComposerName, Label: a.RecordLabel, Copyright: a.Copyright,
		Rating: a.ContentRating, Traits: a.AudioTraits, Single: a.IsSingle, Compilation: a.IsCompilation,
		Curator: a.CuratorName, Live: a.IsLive,
	}
	// 媒体库对象自己的资料不全：艺人没有头像，歌曲与专辑没有艺人 ID，歌单没有曲目数。缺的从对应的目录对象取
	source := found
	if linked := doc.All(found.Related("catalog").Data); strings.HasPrefix(found.Type, libraryPrefix) && len(linked) > 0 {
		source = linked[0]
		about := source.Attrs()
		out.Traits = about.AudioTraits
		if out.AlbumName == "" {
			out.AlbumName = about.AlbumName
		}
		if out.ReleaseDate == "" {
			out.ReleaseDate = about.ReleaseDate
		}
		if out.DurationMS == 0 {
			out.DurationMS = about.DurationInMillis
		}
		if out.DiscNumber == 0 {
			out.DiscNumber = about.DiscNumber
		}
		if out.TrackNumber == 0 {
			out.TrackNumber = about.TrackNumber
		}
		if out.TrackCount == 0 {
			out.TrackCount = about.TrackCount
		}
		// 自己建的歌单可以换封面，以媒体库里的为准
		if art := imageOf(about.Artwork); art != nil && (out.Image == nil || !a.CanEdit) {
			out.Image = art
		}
	}
	out.Motions = motionsOf(source.Attrs().EditorialVideo)
	out.Poster = imageOf(source.Attrs().EditorialArtwork["superHeroTall"])
	for _, artist := range doc.All(source.Related("artists").Data) {
		if name := artist.Attrs().Name; name != "" {
			out.Artists = append(out.Artists, credit{ID: artist.ID, Name: name})
		}
	}
	kind := strings.TrimPrefix(found.Type, libraryPrefix)
	if playableKinds[kind] {
		playable := a.PlayParams != nil
		out.Playable = &playable
	}
	if strings.HasPrefix(found.Type, libraryPrefix) {
		entry := library.ItemFromResource(doc, found)
		out.owned = &owned{CatalogID: entry.CatalogID, Uploaded: entry.Uploaded, Editable: a.CanEdit}
		if !strings.HasPrefix(a.DateAdded, "1970-") {
			out.Added = a.DateAdded
		}
	}
	if kind == kindSongs {
		_, out.Instrumental = silentSongs.Load(source.ID)
		// 关联里只有引用，不带专辑或 MV 资料
		if albums := source.Related(kindAlbums).Data; len(albums) > 0 && albums[0] != nil {
			out.AlbumID = albums[0].ID
		}
		if mvs := source.Related("music-videos").Data; len(mvs) > 0 && mvs[0] != nil && numericID(mvs[0].ID) {
			out.MVID = mvs[0].ID
		}
		switch {
		case !a.HasLyrics:
			out.Lyrics = "none"
		case a.HasTimeSyncedLyrics != nil && !*a.HasTimeSyncedLyrics:
			out.Lyrics = "plain"
		case a.HasTimeSyncedLyrics != nil:
			out.Lyrics = "synced"
		}
	}
	return out
}

// itemsOf 略过解析不到、没有名称或不认识的种类
func itemsOf(doc *ampapi.Document, refs []*ampapi.Resource) []item {
	out := []item{}
	for _, found := range doc.All(refs) {
		if _, known := kinds[strings.TrimPrefix(found.Type, libraryPrefix)]; known && found.ID != "" && found.Attrs().Name != "" {
			out = append(out, itemOf(doc, found))
		}
	}
	return out
}

func shelfOf(doc *ampapi.Document, list *ampapi.Relationship) shelf {
	return shelf{Title: list.Title(), Items: itemsOf(doc, list.Data), NextOffset: nextOffset(list.Next)}
}

// nextOffset 从上游的下一页地址里取偏移，没有下一页时答 nil
func nextOffset(next string) *int {
	address, err := url.Parse(next)
	if err != nil {
		return nil
	}
	offset, err := strconv.Atoi(address.Query().Get("offset"))
	if err != nil || offset <= 0 {
		return nil
	}
	return &offset
}

var (
	// imageSize 匹配地址末段的尺寸。上游有时把裁切方式或格式写成固定值，如 {w}x{h}bb.jpg
	imageSize = regexp.MustCompile(`\{w\}x\{h\}[^/]*$`)
	// imageCrop 取末段里写成固定值的裁切方式，如 {w}x{h}SC.DN02.jpg?l=zh-Hans 里的 SC.DN02
	imageCrop = regexp.MustCompile(`\{w\}x\{h\}([A-Za-z]{2,3}(?:\.\w+)?)\.[\w{}]+(?:\?|$)`)
)

func imageOf(art *ampapi.Artwork) *image {
	if art == nil || !strings.HasPrefix(art.URL, "https://") {
		return nil
	}
	out := &image{URL: imageSize.ReplaceAllString(art.URL, "{w}x{h}{c}.{f}"), Width: art.Width, Height: art.Height}
	if crop := imageCrop.FindStringSubmatch(art.URL); crop != nil && crop[1] != "bb" {
		out.Crop = crop[1]
		if _, query, found := strings.Cut(art.URL, "?"); found {
			if values, err := url.ParseQuery(query); err == nil {
				out.CropLanguage = values.Get("l")
				for name := range values {
					if !strings.HasPrefix(name, "img") {
						values.Del(name)
					}
				}
				out.Overlay = values.Encode()
			}
		}
	}
	return out
}

func artworksOf(all map[string]*ampapi.Artwork) map[string]image {
	out := make(map[string]image, len(all))
	for key, art := range all {
		if found := imageOf(art); found != nil {
			out[key] = *found
		}
	}
	return out
}

func motionsOf(all map[string]*ampapi.EditorialVideoClip) map[string]motion {
	out := make(map[string]motion, len(all))
	for key, clip := range all {
		if clip != nil && strings.HasPrefix(clip.Video, "https://") {
			out[key] = motion{Video: clip.Video, Poster: imageOf(clip.PreviewFrame)}
		}
	}
	return out
}

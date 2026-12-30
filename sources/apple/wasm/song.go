package main

import (
	"context"
	"encoding/json"
	"net/url"
	"slices"

	"github.com/SyngUp/amcore-hiro-go/ampapi"
	"github.com/SyngUp/amcore-hiro-go/hls"
)

// song 是单曲页要的资料，不含歌词
type song struct {
	item
	// 歌词的语言，BCP 47；没有歌词内容的是 zxx
	Locale string `json:"locale,omitempty"`
	// Apple Digital Master
	Master bool `json:"master,omitempty"`
	// 所在的专辑，厂牌、UPC 与版权行在这里
	Album     *item         `json:"album,omitempty"`
	Composers []credit      `json:"composers,omitempty"`
	Credits   []creditGroup `json:"credits,omitempty"`
	// Apple 的音频分析，原样转交
	Analysis map[string]json.RawMessage `json:"analysis,omitempty"`
	// 各档音质的清单地址，交给 variants 操作；没有增强版音频时不输出
	Manifest string `json:"manifest,omitempty"`
}

// creditGroup 是制作名单里的一组，Kind 如 performer、composer-and-lyrics
type creditGroup struct {
	Kind   string         `json:"kind"`
	Title  string         `json:"title"`
	People []contribution `json:"people"`
}

type contribution struct {
	Name  string   `json:"name"`
	Roles []string `json:"roles"`
	Image *image   `json:"image,omitempty"`
}

// variant 是一档无损音质的规格
type variant struct {
	SampleRate int `json:"sampleRate"`
	BitDepth   int `json:"bitDepth"`
	// 平均码率，比特每秒
	BitRate int `json:"bitRate"`
}

type variantsInput struct {
	ID       string `json:"id"`
	Manifest string `json:"manifest"`
	// Apple 把这一首标为 Hi-Res
	HiRes bool `json:"hiRes"`
}

// songExtras 是上游库的类型里没有的内容
type songExtras struct {
	Resources struct {
		Songs map[string]struct {
			Attributes struct {
				AudioLocale string `json:"audioLocale"`
				Master      bool   `json:"isAppleDigitalMaster"`
			} `json:"attributes"`
		} `json:"songs"`
		Analyses map[string]struct {
			Attributes map[string]json.RawMessage `json:"attributes"`
		} `json:"audio-analysis"`
		Groups map[string]creditResource `json:"role-categories"`
		People map[string]creditResource `json:"credit-artists"`
	} `json:"resources"`
}

type creditResource struct {
	Attributes struct {
		Kind      string          `json:"kind"`
		Title     string          `json:"title"`
		Name      string          `json:"name"`
		RoleNames []string        `json:"roleNames"`
		Artwork   *ampapi.Artwork `json:"artwork"`
	} `json:"attributes"`
	Relationships struct {
		People struct {
			Data []ampapi.Ref `json:"data"`
		} `json:"credit-artists"`
	} `json:"relationships"`
}

func (c *catalog) song(ctx context.Context, in detailsInput) (*song, error) {
	var raw json.RawMessage
	if _, err := c.get(ctx, in.place, "/songs/"+url.PathEscape(in.ID), url.Values{
		// 只对歌曲与所属专辑展开，避免连带展开艺人的全部专辑超出上限被拒
		"include[songs]":  {"albums,artists,composers,credits,audio-analysis"},
		"include[albums]": {"artists"},
		"extend":          {"audioLocale,extendedAssetUrls"},
	}, &raw); err != nil {
		return nil, err
	}
	var doc ampapi.Document
	var extras songExtras
	if json.Unmarshal(raw, &doc) != nil || doc.Data == nil || json.Unmarshal(raw, &extras) != nil {
		return nil, failure(codeUnreadable)
	}
	if len(doc.Data) == 0 {
		return nil, failure(codeNotFound)
	}
	found := doc.Resolve(doc.Data[0])
	if found == nil || found.ID != in.ID || found.Attrs().Name == "" {
		return nil, failure(codeUnreadable)
	}
	about := extras.Resources.Songs[found.ID].Attributes
	out := &song{
		item: itemOf(&doc, found), Locale: about.AudioLocale, Master: about.Master,
		Credits: creditsOf(&extras, found.Related("credits").Data),
	}
	if albums := itemsOf(&doc, found.Related(kindAlbums).Data); len(albums) > 0 {
		out.Album = &albums[0]
	}
	for _, person := range doc.All(found.Related("composers").Data) {
		out.Composers = append(out.Composers, credit{ID: person.ID, Name: person.Attrs().Name})
	}
	if refs := found.Related("audio-analysis").Data; len(refs) > 0 && refs[0] != nil {
		out.Analysis = extras.Resources.Analyses[refs[0].ID].Attributes
	}
	if urls := found.Attrs().ExtendedAssetURLs; urls != nil {
		out.Manifest = urls.EnhancedHLS
	}
	return out, nil
}

func creditsOf(extras *songExtras, groups []*ampapi.Resource) []creditGroup {
	var out []creditGroup
	for _, ref := range groups {
		if ref == nil {
			continue
		}
		group := extras.Resources.Groups[ref.ID]
		entry := creditGroup{Kind: group.Attributes.Kind, Title: group.Attributes.Title}
		for _, person := range group.Relationships.People.Data {
			if a := extras.Resources.People[person.ID].Attributes; a.Name != "" {
				entry.People = append(entry.People, contribution{
					Name: a.Name, Roles: append([]string{}, a.RoleNames...), Image: imageOf(a.Artwork),
				})
			}
		}
		if len(entry.People) > 0 {
			out = append(out, entry)
		}
	}
	return out
}

// variants 列出一首歌的各档无损音质。Hi-Res 曲目的公开清单缺高采样率档时，改读播放选流用的设备清单
func (c *catalog) variants(ctx context.Context, in variantsInput) ([]variant, error) {
	public, err := c.lossless(ctx, in.Manifest)
	if err != nil || !in.HiRes || !c.hasNativeAccount() {
		return public, err
	}
	mgr, err := c.ensureManager()
	if err != nil {
		return public, nil
	}
	return preferDevice(public, func() ([]variant, error) {
		address, err := mgr.M3U8(ctx, in.ID)
		if err != nil {
			return nil, err
		}
		return c.lossless(ctx, address)
	}), nil
}

// preferDevice 只在公开清单没有高于 48 kHz 的档时读设备清单；读不到或没有无损档时仍用公开清单
func preferDevice(public []variant, device func() ([]variant, error)) []variant {
	if slices.ContainsFunc(public, func(v variant) bool { return v.SampleRate > 48000 }) {
		return public
	}
	if found, err := device(); err == nil && len(found) > 0 {
		return found
	}
	return public
}

// lossless 读一份主清单里的无损档
func (c *catalog) lossless(ctx context.Context, address string) ([]variant, error) {
	text, err := c.fetchAudioText(ctx, address)
	if err != nil {
		return nil, err
	}
	if !hls.IsMasterPlaylist(text) {
		return nil, failure(codeUnreadable)
	}
	out := []variant{}
	for _, found := range hls.ParseAudioMaster(text, address) {
		if hls.NormalizeAudioCodec(found.Codecs) == hls.CodecALAC && found.SampleRate > 0 && found.BitDepth > 0 {
			out = append(out, variant{SampleRate: found.SampleRate, BitDepth: found.BitDepth, BitRate: found.Bandwidth})
		}
	}
	return out, nil
}

// popularFloor 是 Apple Music 标出热门曲目的门槛，热度大于它才标
const popularFloor = 0.7

// popularTracks 答专辑里热门曲目的 ID。热度是专辑内的相对值，不能跨专辑比较
func popularTracks(tracks []*ampapi.Resource) []string {
	var out []string
	for _, track := range tracks {
		if track != nil && track.Meta != nil && track.Meta.Popularity > popularFloor {
			out = append(out, track.ID)
		}
	}
	return out
}

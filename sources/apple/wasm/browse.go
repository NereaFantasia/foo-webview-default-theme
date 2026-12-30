package main

import (
	"context"
	"encoding/json"
	"net/url"

	"github.com/SyngUp/amcore-hiro-go/ampapi"
)

// Apple 给编辑页各版块的编号
const (
	browseHeroes = "316"
	browseHero   = "317"
	browseShelf  = "326"
	browseTracks = "327"
)

// heroArt 是横幅图，按先后取第一张有的
var heroArt = []string{"subscriptionHero", "superHeroWide", "storeFlowcase", "subscriptionCover"}

type banner struct {
	// Apple 写在图上方的小标题，如「歌单已更新」
	Label string `json:"label"`
	Image *image `json:"image"`
	Item  item   `json:"item"`
}

type browseGroup struct {
	Title string `json:"title"`
	// 编辑给这一组定的对象种类，如 songs、albums；有几种时是混排的一组
	Kinds []string `json:"kinds"`
	Items []item   `json:"items"`
}

// browsePage 是一张编辑页（「新发现」或一个类别的页面），横幅与各组都照 Apple 的次序
type browsePage struct {
	Banners []banner      `json:"banners"`
	Groups  []browseGroup `json:"groups"`
}

// category 是搜索页「类别浏览」里的一项，如「国语流行」「减压」
type category struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Image *image `json:"image"`
}

type categoryInput struct {
	place
	ID string `json:"id"`
}

// browse 答一个地区的「新发现」页，不用登录
func (c *catalog) browse(ctx context.Context, in place) (any, error) {
	query := withMotions(url.Values{"name": {"music"}, "tabs": {"subscriber"}, "extend": {"editorialArtwork"}})
	var doc ampapi.Document
	if _, err := c.read(ctx, in, "", "/v1/editorial/"+in.Storefront+"/groupings", query, &doc); err != nil {
		return nil, err
	}
	roots := doc.All(doc.Data)
	if len(roots) == 0 {
		return nil, failure(codeUnreadable)
	}
	return pageOf(&doc, roots[0]), nil
}

// categories 答一个地区的搜索页列出的类别，不用登录。只指向网页的几项（如「排行榜」）不列出
func (c *catalog) categories(ctx context.Context, in place) (any, error) {
	query := url.Values{
		"name": {"search-landing"}, "types": {"apple-curators,editorial-items"}, "extend": {"editorialArtwork"},
	}
	var raw json.RawMessage
	if _, err := c.read(ctx, in, "", "/v1/recommendations/"+in.Storefront, query, &raw); err != nil {
		return nil, err
	}
	var doc ampapi.Document
	// 上游库的类型里没有短名；全名带「Apple Music」前缀
	var names struct {
		Resources struct {
			Curators map[string]struct {
				Attributes struct {
					Short string `json:"shortName"`
				} `json:"attributes"`
			} `json:"apple-curators"`
		} `json:"resources"`
	}
	if json.Unmarshal(raw, &doc) != nil || json.Unmarshal(raw, &names) != nil || doc.Data == nil {
		return nil, failure(codeUnreadable)
	}
	out := []category{}
	for _, group := range doc.All(doc.Data) {
		for _, found := range doc.All(group.Related("contents").Data) {
			name := names.Resources.Curators[found.ID].Attributes.Short
			if found.Type == "apple-curators" && name != "" {
				out = append(out, category{ID: found.ID, Name: name, Image: imageOf(found.Attrs().EditorialArtwork["subscriptionCover"])})
			}
		}
	}
	return out, nil
}

// category 答一个类别的页面，不用登录
func (c *catalog) category(ctx context.Context, in categoryInput) (any, error) {
	query := withMotions(url.Values{"include": {"grouping"}, "tabs": {"subscriber"}, "extend": {"editorialArtwork"}})
	var doc ampapi.Document
	if _, err := c.get(ctx, in.place, "/apple-curators/"+url.PathEscape(in.ID), query, &doc); err != nil {
		return nil, err
	}
	roots := doc.All(doc.Data)
	if len(roots) == 0 {
		return nil, failure(codeUnreadable)
	}
	pages := doc.All(roots[0].Related("grouping").Data)
	if len(pages) == 0 {
		return nil, failure(codeNotFound)
	}
	return pageOf(&doc, pages[0]), nil
}

// pageOf 读一张编辑页。只指向网页的横幅、没有可用条目的组不列出
func pageOf(doc *ampapi.Document, root *ampapi.Resource) *browsePage {
	out := &browsePage{Banners: []banner{}, Groups: []browseGroup{}}
	for _, tab := range doc.All(root.Related("tabs").Data) {
		for _, element := range doc.All(tab.Related("children").Data) {
			about := element.Attrs()
			switch about.EditorialElementKind {
			case browseHeroes:
				for _, hero := range doc.All(element.Related("children").Data) {
					if found := bannerOf(doc, hero); found != nil {
						out.Banners = append(out.Banners, *found)
					}
				}
			case browseShelf, browseTracks:
				if items := itemsOf(doc, element.Related("contents").Data); len(items) > 0 {
					out.Groups = append(out.Groups, browseGroup{Title: about.Name, Kinds: about.ResourceTypes, Items: items})
				}
			}
		}
	}
	return out
}

func bannerOf(doc *ampapi.Document, hero *ampapi.Resource) *banner {
	contents := doc.All(hero.Related("contents").Data)
	if hero.Attrs().EditorialElementKind != browseHero || len(contents) == 0 {
		return nil
	}
	items := itemsOf(doc, hero.Related("contents").Data)
	arts := contents[0].Attrs().EditorialArtwork
	for _, key := range heroArt {
		if art := imageOf(arts[key]); art != nil && len(items) > 0 {
			return &banner{Label: hero.Attrs().DesignBadge, Image: art, Item: items[0]}
		}
	}
	return nil
}

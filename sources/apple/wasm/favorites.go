package main

import (
	"context"
	"net/http"
	"net/url"
	"slices"
	"strings"

	"github.com/SyngUp/amcore-hiro-go/ampapi"
)

const favoritesPath = "/v1/me/favorites"

type favoritesInput struct {
	Kind     string `json:"kind"`
	Language string `json:"language"`
	Offset   int    `json:"offset"`
}

// favorites 答账号里收藏了的一类对象。收藏的歌曲不一定在媒体库里，按收藏筛选媒体库会漏掉，
// 所以取自系统歌单「喜爱的歌曲」，新收藏的在前；其余几类 Apple 只能筛选媒体库，不在媒体库里的读不到，
// 专辑与歌单按加入媒体库的时间新到旧，艺人按名称
func (c *catalog) favorites(ctx context.Context, who user, in favoritesInput) (any, error) {
	list := ""
	if in.Kind == kindSongs || in.Kind == "playlists" {
		var err error
		if list, err = c.favoriteSongs(ctx, who); err != nil {
			return nil, err
		}
	}
	if in.Kind == kindSongs && list != "" {
		return c.libraryShelf(ctx, who, libraryInput{Kind: "playlists", ID: list, Language: in.Language, Offset: in.Offset})
	}
	sort := "-dateAdded"
	if in.Kind == kindArtists {
		sort = "name"
	}
	found, err := c.library(ctx, who, libraryInput{Kind: in.Kind, Language: in.Language, Offset: in.Offset, Sort: sort, Favorites: true})
	if err != nil {
		return nil, err
	}
	if page, ok := found.(*shelf); ok {
		// 它的曲目已算在收藏的歌曲里
		page.Items = slices.DeleteFunc(page.Items, func(entry item) bool { return entry.ID == list })
	}
	return found, nil
}

// favoriteSongs 答系统歌单「喜爱的歌曲」的 ID，还没有收藏过歌曲时为空串。
// 名称随语言变，只有它在媒体库里既不能编辑和删除、也没有对应的目录歌单
func (c *catalog) favoriteSongs(ctx context.Context, who user) (string, error) {
	var doc ampapi.Document
	query := pageQuery(0, 100)
	query.Set("filter[inFavorites]", "true")
	if err := c.own(ctx, who, "", libraryPath+"playlists", query, &doc); err != nil {
		return "", err
	}
	for _, list := range doc.All(doc.Data) {
		if a := list.Attrs(); !a.CanEdit && !a.HasCatalog && a.CanDelete != nil && !*a.CanDelete {
			return list.ID, nil
		}
	}
	return "", nil
}

type favoriteInput struct {
	Kind string `json:"kind"`
	// 目录对象的 ID；自己建的歌单没有目录对象，用媒体库里的 ID
	ID string `json:"id"`
	On bool   `json:"on"`
}

// favorite 收藏或取消收藏一个对象
func (c *catalog) favorite(ctx context.Context, who user, in favoriteInput) (any, error) {
	own := strings.HasPrefix(in.ID, "p.")
	switch in.Kind {
	case kindSongs, kindAlbums, kindArtists:
		if !numericID(in.ID) {
			return nil, failure(codeInvalid)
		}
	case "playlists":
		if !own && !strings.HasPrefix(in.ID, "pl.") {
			return nil, failure(codeInvalid)
		}
		if own {
			in.Kind = libraryPrefix + in.Kind
		}
	default:
		return nil, failure(codeInvalid)
	}
	method := http.MethodPost
	if !in.On {
		method = http.MethodDelete
	}
	return nil, c.api.DoJSON(ctx, ampapi.RequestOptions{
		Method: method, PathOrURL: favoritesPath, Query: url.Values{"ids[" + in.Kind + "]": {in.ID}}, MediaUserToken: who.token,
	}, nil)
}

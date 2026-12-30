package main

import (
	"context"
	"net/http"
	"net/url"
	"regexp"
	"strings"

	"github.com/SyngUp/amcore-hiro-go/ampapi"
	"github.com/SyngUp/amcore-hiro-go/ampapi/library"
)

const libraryAddPath = "/v1/me/library"

// 从媒体库移除时用到的地址
var libraryEntry = regexp.MustCompile(`^/v1/me/library/(songs|albums|playlists)/[A-Za-z0-9._-]+$`)

type libraryStateInput struct {
	Kind string   `json:"kind"`
	IDs  []string `json:"ids"`
}

// libraryState 答这批目录对象里哪几个在账号的媒体库里
func (c *catalog) libraryState(ctx context.Context, who user, in libraryStateInput) (any, error) {
	if len(in.IDs) > 100 || in.Kind != kindSongs && in.Kind != kindAlbums && in.Kind != "playlists" {
		return nil, failure(codeInvalid)
	}
	found, err := library.New(c.api).InLibraryBatch(ctx, who.storefront, who.token, in.Kind, in.IDs)
	if err != nil {
		return nil, err
	}
	added := []string{}
	for _, id := range in.IDs {
		if found[id] {
			added = append(added, id)
		}
	}
	return map[string][]string{"added": added}, nil
}

type librarySetInput struct {
	Kind string `json:"kind"`
	ID   string `json:"id"`
	On   bool   `json:"on"`
}

// librarySet 把目录对象加进媒体库或移出。只收目录 ID：上传的歌曲与自己建的歌单删掉后找不回来
func (c *catalog) librarySet(ctx context.Context, who user, in librarySetInput) (any, error) {
	valid := false
	switch in.Kind {
	case kindSongs, kindAlbums:
		valid = numericID(in.ID)
	case "playlists":
		valid = strings.HasPrefix(in.ID, "pl.")
	}
	if !valid {
		return nil, failure(codeInvalid)
	}
	lib := library.New(c.api)
	if in.On {
		_, err := lib.AddToLibrary(ctx, who.token, in.Kind, in.ID)
		return nil, err
	}
	state, err := lib.ResourcePersonalState(ctx, who.storefront, who.token, in.Kind, in.ID)
	if err != nil || state.LibraryID == "" {
		return nil, err
	}
	switch in.Kind {
	case kindAlbums:
		// 专辑里有上传的歌曲时拒绝移除
		return nil, lib.RemoveLibraryAlbum(ctx, who.token, state.LibraryID)
	case "playlists":
		return nil, lib.RemoveLibraryPlaylist(ctx, who.token, state.LibraryID)
	}
	return nil, c.api.DoJSON(ctx, ampapi.RequestOptions{
		Method: http.MethodDelete, PathOrURL: libraryAddPath + "/songs/" + url.PathEscape(state.LibraryID), MediaUserToken: who.token,
	}, nil)
}

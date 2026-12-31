package main

import (
	"context"
	"errors"
	"regexp"
	"slices"
	"strings"

	"github.com/SyngUp/amcore-hiro-go/ampapi"
	"github.com/SyngUp/amcore-hiro-go/ampapi/library"
)

// 往自建歌单加歌与移除歌曲用到的地址，两者方法不同
var playlistTracks = regexp.MustCompile(`^/v1/me/library/playlists/p\.[A-Za-z0-9]+/tracks$`)

type playlistWriteInput struct {
	// add、remove、create 或 delete
	Op string `json:"op"`
	// 媒体库里的歌单 ID，以 p. 开头；新建时为空
	ID   string `json:"id"`
	Name string `json:"name"`
	// 目录歌曲的 ID
	Tracks []string `json:"tracks"`
}

type playlistWritten struct {
	// 实际加入或移除了的歌曲，按请求的次序
	Changed []string `json:"changed"`
	Created string   `json:"created,omitempty"`
}

// playlistWrite 新建或删除自己建的歌单，往里加歌或从中移除。Apple 允许同一首重复加入，加入前先读整张歌单，
// 已有的不再加；移除时同一首的各份一起移除
func (c *catalog) playlistWrite(ctx context.Context, who user, in playlistWriteInput) (any, error) {
	lib := library.New(c.api)
	out := playlistWritten{Changed: []string{}}
	if in.Op == "create" {
		created, err := lib.CreatePlaylist(ctx, who.token, in.Name, "")
		if err != nil {
			return nil, err
		}
		out.Created = created.ID
		return out, nil
	}
	if !strings.HasPrefix(in.ID, "p.") {
		return nil, failure(codeInvalid)
	}
	if in.Op == "delete" {
		return out, lib.DeletePlaylist(ctx, who.token, in.ID)
	}
	adding := in.Op == "add"
	if !adding && in.Op != "remove" || len(in.Tracks) == 0 || len(in.Tracks) > 100 || slices.ContainsFunc(in.Tracks, func(id string) bool { return !numericID(id) }) {
		return nil, failure(codeInvalid)
	}
	tracks, err := lib.AllPlaylistTracks(ctx, who.token, in.ID)
	// 空歌单读曲目时 Apple 答 404
	if err != nil && !ampapi.IsNotFound(err) {
		return nil, err
	}
	held := map[string]bool{}
	for _, track := range tracks {
		held[ampapi.ResolveSongID(track)] = true
	}
	for _, id := range in.Tracks {
		if held[id] != adding {
			out.Changed = append(out.Changed, id)
		}
	}
	if len(out.Changed) == 0 {
		return out, nil
	}
	if adding {
		return out, lib.AddPlaylistTracks(ctx, who.token, in.ID, out.Changed)
	}
	if err := lib.RemovePlaylistTracks(ctx, who.token, in.ID, out.Changed); err != nil && !errors.Is(err, library.ErrTrackNotFound) {
		return nil, err
	}
	return out, nil
}

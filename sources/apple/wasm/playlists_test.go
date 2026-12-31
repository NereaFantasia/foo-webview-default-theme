package main

import (
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"testing"
)

const ownList = "/v1/me/library/playlists/p.own1"

// 歌单里已有目录歌曲 1 与 2，媒体库里的 ID 是 i.one 与 i.two
func ownPlaylist(t *testing.T, writes *[]string) *apple {
	return signedIn(t, map[string]func(*http.Request) (int, string){
		"/v1/me/library/playlists": func(req *http.Request) (int, string) {
			body, _ := io.ReadAll(req.Body)
			*writes = append(*writes, req.Method+" "+string(body))
			return 201, `{"data":[{"id":"p.new1","type":"library-playlists","attributes":{"name":"夜航","canEdit":true}}]}`
		},
		ownList: func(req *http.Request) (int, string) {
			*writes = append(*writes, req.Method+" "+req.URL.Path)
			return 204, ``
		},
		ownList + "/tracks": func(req *http.Request) (int, string) {
			if req.Method == http.MethodGet {
				song := func(id, catalog string) string {
					return fmt.Sprintf(`{"id":%q,"type":"library-songs","attributes":{"playParams":{"id":%q,"kind":"song","isLibrary":true,"catalogId":%q}}}`, id, id, catalog)
				}
				return 200, `{"data":[` + song("i.one", "1") + `,` + song("i.two", "2") + `],"meta":{"total":2}}`
			}
			line := req.Method + " " + req.URL.Query().Get("ids[library-songs]")
			if req.Method == http.MethodPost {
				body, _ := io.ReadAll(req.Body)
				line += string(body)
			}
			*writes = append(*writes, line)
			return 204, ``
		},
	})
}

func TestPlaylistWriteSkipsWhatIsAlreadyThere(t *testing.T) {
	var writes []string
	upstream := ownPlaylist(t, &writes)
	for input, want := range map[string]string{
		`"op":"add","id":"p.own1","tracks":["3","1"]`:    "[3]",
		`"op":"remove","id":"p.own1","tracks":["2","4"]`: "[2]",
		`"op":"add","id":"p.own1","tracks":["1","2"]`:    "[]",
	} {
		got, code := ask(t, upstream, "playlist-write", withToken(input))
		if code != "" || fmt.Sprint(got["changed"]) != want {
			t.Errorf("%s: got %v, code %q", input, got, code)
		}
	}
	sent := strings.Join(writes, "|")
	if len(writes) != 2 || !strings.Contains(sent, `{"data":[{"id":"3","type":"songs"}]}`) || !strings.Contains(sent, "DELETE i.two") {
		t.Errorf("writes %q", sent)
	}
}

func TestPlaylistCreateAndDelete(t *testing.T) {
	var writes []string
	upstream := ownPlaylist(t, &writes)
	got, code := ask(t, upstream, "playlist-write", withToken(`"op":"create","name":"夜航"`))
	if code != "" || got["created"] != "p.new1" {
		t.Fatalf("got %v, code %q", got, code)
	}
	if _, code := ask(t, upstream, "playlist-write", withToken(`"op":"delete","id":"p.own1"`)); code != "" {
		t.Fatalf("code %q", code)
	}
	if want := `POST {"attributes":{"name":"夜航"}}|DELETE ` + ownList; strings.Join(writes, "|") != want {
		t.Errorf("writes %q", writes)
	}
}

// 空歌单读曲目时 Apple 答 404，照常能加歌
func TestPlaylistWriteToEmptyList(t *testing.T) {
	added := 0
	upstream := signedIn(t, map[string]func(*http.Request) (int, string){
		ownList + "/tracks": func(req *http.Request) (int, string) {
			if req.Method == http.MethodGet {
				return 404, `{"errors":[{"status":"404"}]}`
			}
			added++
			return 204, ``
		},
	})
	got, code := ask(t, upstream, "playlist-write", withToken(`"op":"add","id":"p.own1","tracks":["3"]`))
	if code != "" || fmt.Sprint(got["changed"]) != "[3]" || added != 1 {
		t.Errorf("got %v, code %q, added %d", got, code, added)
	}
}

func TestPlaylistWriteRejectsOtherObjects(t *testing.T) {
	upstream := signedIn(t, nil)
	for _, input := range []string{
		`"op":"add","id":"pl.abc","tracks":["3"]`,
		`"op":"delete","id":"l.abc"`,
		`"op":"add","id":"p.own1","tracks":["i.abc"]`,
		`"op":"add","id":"p.own1","tracks":[]`,
		`"op":"rename","id":"p.own1","tracks":["3"]`,
	} {
		if _, code := text(t, upstream, "playlist-write", withToken(input)); code != codeInvalid {
			t.Errorf("%s: code %q", input, code)
		}
	}
	for path, want := range map[string]bool{
		ownList + "/tracks":                       true,
		"/v1/me/library/playlists":                true,
		"/v1/me/library/playlists/pl.abc/tracks":  false,
		"/v1/me/library/playlists/p.own1/folders": false,
	} {
		if got := allowed(http.MethodPost, &url.URL{Scheme: "https", Host: "amp-api.music.apple.com", Path: path}); got != want {
			t.Errorf("allowed POST %s = %t", path, got)
		}
	}
}

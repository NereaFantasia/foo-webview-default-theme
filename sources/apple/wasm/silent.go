package main

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"sync"
)

// silentSongs 是应答里见过的纯音乐的目录歌曲 ID。上游库的类型里没有 audioLocale，解码后就丢了，
// 搜索又只能经上游库发出，所以在读到应答正文时记下
var silentSongs sync.Map

// rememberSilent 记下应答里 audioLocale 为 zxx 的歌曲，应答正文照原样留给调用方
func rememberSilent(resp *http.Response) error {
	body, err := io.ReadAll(resp.Body)
	resp.Body.Close()
	if err != nil {
		return err
	}
	resp.Body = io.NopCloser(bytes.NewReader(body))
	if !bytes.Contains(body, []byte(`"zxx"`)) {
		return nil
	}
	var doc struct {
		Resources struct {
			Songs map[string]struct {
				Attributes struct {
					AudioLocale string `json:"audioLocale"`
				} `json:"attributes"`
			} `json:"songs"`
		} `json:"resources"`
	}
	// 读不出时只是少了这个标记
	if json.Unmarshal(body, &doc) == nil {
		for id, song := range doc.Resources.Songs {
			if song.Attributes.AudioLocale == "zxx" {
				silentSongs.Store(id, struct{}{})
			}
		}
	}
	return nil
}

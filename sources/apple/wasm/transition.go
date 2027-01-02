package main

import (
	"context"
	"encoding/json"
	"net/url"
	"sync"

	"github.com/SyngUp/amcore-hiro-go/ampapi"
)

// transitionAnalysis 是安排歌曲过渡要的分析，各项都是上游的原文
type transitionAnalysis struct {
	Audio json.RawMessage `json:"audio"`
	// 进出点与曲风缺了也能安排，没取到时省略
	Flex json.RawMessage `json:"flex,omitempty"`
	Song json.RawMessage `json:"song,omitempty"`
}

// transition 取一首歌的拍点与响度、进出点和曲风。查询参数不经 read 补齐：资源表格式会改变这几个接口答复的形状
func (c *catalog) transition(ctx context.Context, in detailsInput) (*transitionAnalysis, error) {
	path := "/v1/catalog/" + in.Storefront + "/songs/" + url.PathEscape(in.ID)
	read := func(suffix string, query url.Values, out any) error {
		return c.api.DoJSON(ctx, ampapi.RequestOptions{PathOrURL: path + suffix, Query: query}, out)
	}
	var out transitionAnalysis
	var failed error
	var jobs sync.WaitGroup
	jobs.Go(func() {
		failed = read("/audio-analysis", url.Values{"extend": {"loudnessCurve,fades"}}, &out.Audio)
	})
	jobs.Go(func() {
		if read("/flexml-analysis", url.Values{}, &out.Flex) != nil {
			out.Flex = nil
		}
	})
	jobs.Go(func() {
		var page struct {
			Data []json.RawMessage `json:"data"`
		}
		if read("", url.Values{"include": {"raw-genres"}}, &page) == nil && len(page.Data) > 0 {
			out.Song = page.Data[0]
		}
	})
	jobs.Wait()
	if failed != nil {
		return nil, failed
	}
	return &out, nil
}
